import type { Handler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { Counter, Histogram } from 'prom-client';
import z from 'zod';
import {
	PERFORMANCE_FEATURE,
	type PerformanceReport,
	type PerformanceTiming,
	SAFE_PATH_SEGMENT,
} from 'decorator-shared/performance';
import { teamNameSchema } from 'decorator-shared/params';
import { getLogSafeHost } from 'decorator-shared/urls';
import { env } from '../env/server';
import { logger } from '../lib/logger';
import { getFeatures } from '../unleash';
import { isAllowedOrigin } from './headers';

/**
 * Turns the client's performance reports (see decorator-shared/performance) into Prometheus metrics:
 * who uses the decorator, how, and how its client fares on their pages.
 *
 * Every value here was sent by a browser, so anyone can send anything. Three things keep that from
 * reaching Prometheus as it is: each field is checked and anything unexpected is dropped, names
 * have to look like nais names, and the number of label combinations is capped per pod. Past the
 * cap, new apps are counted as "other". Without it, one script posting made-up names could grow the
 * registry until the pod runs out of memory.
 */

// A report is about 300 bytes. The ingress allows 256 MB, so the limit has to be set here.
const MAX_BODY_BYTES = 2048;
const MAX_TIMING_MS = 10 * 60 * 1000;
// Per pod. About 150 repositories use the decorator through moduler, so both leave plenty of room.
const MAX_APPS = 500;
const MAX_PAGE_LOAD_SERIES = 3000;

const UNKNOWN = 'unknown';
const OTHER = 'other';

// The labels are consumer_team and consumer_app, not team and app: Prometheus puts labels of its own
// on everything it scrapes from a pod, `app` among them, and would rename ours to exported_app.

// A field that is wrong is dropped, so one odd value doesn't cost the whole report
const text = z.string().max(100).optional().catch(undefined);
const milliseconds = z.number().int().min(0).max(MAX_TIMING_MS).optional().catch(undefined);

const performanceReportSchema = z.object({
	v: z.string().min(1).max(64),
	entry: z.enum(['ssr', 'csr']),
	faro: z.enum(['none', 'faro', 'nais-apm']),
	nav: z.enum(['navigate', 'reload', 'back_forward', 'prerender']).optional().catch(undefined),
	teamName: text,
	origin: text,
	naisApp: text,
	naisTeam: text,
	faroApp: text,
	faroTeam: text,
	moduler: text,
	path: text,
	ttfb: milliseconds,
	init: milliseconds,
	auth: milliseconds,
	js: milliseconds,
});

// The schema and the type the client builds its report from have to agree, both ways: this stops
// compiling if a field or a value is in one and not in the other. The fields need a check of their
// own, as an optional field more or less still leaves two object types assignable to each other.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
type ParsedPerformanceReport = z.infer<typeof performanceReportSchema>;
true satisfies Same<ParsedPerformanceReport, PerformanceReport>;
true satisfies Same<keyof ParsedPerformanceReport, keyof PerformanceReport>;

const pageLoads = new Counter({
	name: 'nav_dekoratoren_performance_page_loads_total',
	help: "Page loads with the decorator, as its client reports them: by the team and app that own the page, where those names came from, how the decorator got onto the page, the app's moduler version, whether the app has Faro, and whether the client was this server's version",
	labelNames: ['consumer_team', 'consumer_app', 'source', 'entry', 'moduler', 'faro', 'client'] as const,
});

const navigations = new Counter({
	name: 'nav_dekoratoren_performance_navigations_total',
	help: 'Page loads with the decorator by navigation type',
	labelNames: ['nav', 'entry'] as const,
});

const timings = new Histogram({
	name: 'nav_dekoratoren_performance_timing_seconds',
	help: "What the decorator's client measured on the page. ttfb: until the first byte of the page. init: until the client had initialised. auth: its first /auth call. js: fetching its script. Prerendered pages are left out",
	labelNames: ['metric', 'entry', 'nav'] as const,
	buckets: [0.025, 0.05, 0.1, 0.2, 0.4, 0.8, 1.6, 3.2, 6.4],
});

// Per app, the timings are counted as good, needs-improvement or poor. That is 3 series for each
// app and metric, where a histogram would be 12.
const timingRatings = new Counter({
	name: 'nav_dekoratoren_performance_timing_ratings_total',
	help: 'The timings in nav_dekoratoren_performance_timing_seconds rated good, needs-improvement or poor, by the team and app that own the page',
	labelNames: ['consumer_team', 'consumer_app', 'metric', 'rating'] as const,
});

// Good up to and including the first, poor above the second, in milliseconds. ttfb's are the ones
// web.dev uses. The others are a first guess, to be set from what the histogram shows.
const RATING_LIMITS: Record<PerformanceTiming, readonly [good: number, poor: number]> = {
	ttfb: [800, 1800],
	init: [1800, 3000],
	auth: [500, 1500],
	js: [300, 1000],
};

const TIMINGS = Object.keys(RATING_LIMITS) as PerformanceTiming[];

const rate = (metric: PerformanceTiming, ms: number) => {
	const [good, poor] = RATING_LIMITS[metric];
	if (ms <= good) {
		return 'good';
	}
	return ms <= poor ? 'needs-improvement' : 'poor';
};

// A nais app or team name, or what an app calls itself in the same style
const NAME = /^[a-z0-9][a-z0-9._-]{0,62}$/;
// What @nais/apm fills in when it couldn't find out
const PLACEHOLDER_NAMES = new Set(['unknown-app', 'unknown-team']);

const asName = (value?: string) => {
	const name = value?.trim().toLowerCase();
	return name && NAME.test(name) && !PLACEHOLDER_NAMES.has(name) ? name : undefined;
};

export type PageIdentity = {
	team: string;
	app: string;
	source: 'teamname' | 'meta' | 'faro' | 'origin' | 'host' | 'none';
};

/**
 * Who owns the page, from the best name the report has. In order:
 *
 * 1. `teamName`, which moduler builds from the app's own NAIS_APP_NAME and NAIS_NAMESPACE
 * 2. the nais meta tags the app's server rendered
 * 3. the app Faro was set up with, which @nais/apm takes from the same place as those tags
 * 4. `origin`, the name the app gave itself in the decorator's params. It says nothing about the team
 * 5. the host the page is on, with its first path segment: where the app is mounted
 */
export const resolveIdentity = (report: PerformanceReport, host?: string): PageIdentity => {
	// Only parse a present value: a failing safeParse builds a ZodError
	const teamName = report.teamName === undefined ? undefined : teamNameSchema.safeParse(report.teamName).data;
	if (teamName) {
		// <app>.<namespace>. Neither can contain a dot on nais, so anything before the last one is the app
		const dot = teamName.lastIndexOf('.');
		const app = asName(teamName.slice(0, dot));
		const team = asName(teamName.slice(dot + 1));
		if (app && team) {
			return { team, app, source: 'teamname' };
		}
	}

	const naisApp = asName(report.naisApp);
	if (naisApp) {
		return { team: asName(report.naisTeam) ?? UNKNOWN, app: naisApp, source: 'meta' };
	}

	const faroApp = asName(report.faroApp);
	if (faroApp) {
		return { team: asName(report.faroTeam) ?? UNKNOWN, app: faroApp, source: 'faro' };
	}

	const origin = asName(report.origin);
	if (origin) {
		return { team: UNKNOWN, app: origin, source: 'origin' };
	}

	if (host) {
		const path = report.path !== undefined && SAFE_PATH_SEGMENT.test(report.path) ? `/${report.path}` : '';
		return { team: UNKNOWN, app: `${host.toLowerCase()}${path}`, source: 'host' };
	}

	return { team: UNKNOWN, app: UNKNOWN, source: 'none' };
};

// major.minor.patch only, so prereleases and build metadata don't each become a series
const modulerVersion = (value?: string) => value?.match(/^\d{1,3}\.\d{1,3}\.\d{1,3}/)?.[0] ?? 'none';

/** Lets the first `max` distinct keys through, and after that only those. */
const createLimit = (max: number, what: string) => {
	const admitted = new Set<string>();
	let warned = false;

	return (key: string) => {
		if (admitted.has(key)) {
			return true;
		}
		if (admitted.size < max) {
			admitted.add(key);
			return true;
		}
		if (!warned) {
			warned = true;
			logger.warn(
				`Performance report: this pod has reached its limit of ${max} ${what}. New ones are counted as "${OTHER}" until it restarts.`
			);
		}
		return false;
	};
};

const admitApp = createLimit(MAX_APPS, 'apps');
const admitPageLoadSeries = createLimit(MAX_PAGE_LOAD_SERIES, 'page load series');

export const recordPerformanceReport = (report: PerformanceReport, host?: string) => {
	const resolved = resolveIdentity(report, host);
	// Names have no spaces, so the key can't be read two ways
	const { team, app, source } = admitApp(`${resolved.team} ${resolved.app}`)
		? resolved
		: { ...resolved, team: OTHER, app: OTHER };
	const { entry, faro } = report;
	const nav = report.nav ?? UNKNOWN;

	const labels = {
		consumer_team: team,
		consumer_app: app,
		source,
		entry,
		moduler: modulerVersion(report.moduler),
		faro,
		client: report.v === env.VERSION_ID ? 'current' : 'other',
	};
	pageLoads.inc(
		admitPageLoadSeries(Object.values(labels).join(' '))
			? labels
			: { ...labels, consumer_team: OTHER, consumer_app: OTHER, moduler: OTHER }
	);
	navigations.inc({ nav, entry });

	for (const metric of TIMINGS) {
		const ms = report[metric];
		if (ms !== undefined) {
			timings.observe({ metric, entry, nav }, ms / 1000);
			timingRatings.inc({ consumer_team: team, consumer_app: app, metric, rating: rate(metric, ms) });
		}
	}
};

const parseJson = (body: string): unknown => {
	try {
		return JSON.parse(body);
	} catch {
		return undefined;
	}
};

export const performanceBodyLimit = bodyLimit({
	maxSize: MAX_BODY_BYTES,
	onError: (c) => c.body(null, 413),
});

export const performanceHandler: Handler = async (c) => {
	// Browsers send Origin with every POST, to their own origin too. A report without one, or from a
	// site the decorator isn't served to, didn't come from a page with the decorator on it.
	const origin = c.req.header('origin');
	if (!isAllowedOrigin(origin)) {
		return c.body(null, 403);
	}

	// Pages keep the toggle they were rendered with for as long as the app caches the decorator, and
	// statically built pages keep it until their next build. This check is what turns the report off at once.
	if (!getFeatures()[PERFORMANCE_FEATURE]) {
		return c.body(null, 204);
	}

	const report = performanceReportSchema.safeParse(parseJson(await c.req.text()));
	if (!report.success) {
		return c.body(null, 400);
	}

	recordPerformanceReport(report.data, getLogSafeHost(origin));

	return c.body(null, 204);
};
