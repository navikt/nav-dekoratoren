import { afterEach, describe, expect, test, vi } from 'vitest';
import { register } from 'prom-client';
import type { PerformanceReport } from 'decorator-shared/performance';
import { env } from '../env/server';
import { app, INGRESS_PATH_PREFIXES } from '../routes';
import { resolveIdentity } from './performance-handler';

const toggle = vi.hoisted(() => ({ on: true }));

vi.mock('../unleash', () => ({
	getFeatures: () => ({
		'dekoratoren.skjermdeling': true,
		'dekoratoren.chatbotscript': true,
		'dekoratoren.umami': true,
		'dekoratoren.performance': toggle.on,
	}),
}));

const PAGE_LOADS = 'nav_dekoratoren_performance_page_loads_total';
const NAVIGATIONS = 'nav_dekoratoren_performance_navigations_total';
const TIMINGS = 'nav_dekoratoren_performance_timing_seconds';
const RATINGS = 'nav_dekoratoren_performance_timing_ratings_total';

type Labels = Record<string, string>;

/** The series of a metric that carry all the given labels. */
const seriesOf = async (name: string, labels: Labels = {}, sample = name) => {
	const metric = await register.getSingleMetric(name)!.get();

	return metric.values.filter(
		(series) =>
			((series as { metricName?: string }).metricName ?? name) === sample &&
			Object.entries(labels).every(([label, value]) => series.labels[label] === value)
	);
};

/** Their sum: 0 when nothing with those labels has been counted. */
const total = async (name: string, labels: Labels = {}) =>
	(await seriesOf(name, labels)).reduce((sum, series) => sum + series.value, 0);

/** How many values a histogram has seen. */
const observations = async (labels: Labels) =>
	(await seriesOf(TIMINGS, labels, `${TIMINGS}_count`)).reduce((sum, series) => sum + series.value, 0);

const report = (overrides: Partial<PerformanceReport> = {}): PerformanceReport => ({
	v: env.VERSION_ID,
	entry: 'ssr',
	faro: 'none',
	nav: 'navigate',
	...overrides,
});

const post = (body: unknown, { origin = 'https://www.nav.no', path = '/dekoratoren/api/perf' } = {}) =>
	app.request(path, {
		method: 'POST',
		headers: origin ? { origin } : {},
		body: typeof body === 'string' ? body : JSON.stringify(body),
	});

afterEach(() => {
	toggle.on = true;
});

describe('POST /api/perf', () => {
	test('counts a page load under the team and app that own the page', async () => {
		const response = await post(
			report({
				teamName: 'app-one.team-one',
				faro: 'nais-apm',
				moduler: '4.6.0',
				ttfb: 120,
				init: 900,
				auth: 250,
				js: 40,
			})
		);

		expect(response.status).toBe(204);
		expect(await seriesOf(PAGE_LOADS, { consumer_app: 'app-one' })).toEqual([
			{
				value: 1,
				labels: {
					consumer_team: 'team-one',
					consumer_app: 'app-one',
					source: 'teamname',
					entry: 'ssr',
					moduler: '4.6.0',
					faro: 'nais-apm',
					client: 'current',
				},
			},
		]);
		expect(await total(RATINGS, { consumer_app: 'app-one', consumer_team: 'team-one' })).toBe(4);
		expect(await total(RATINGS, { consumer_app: 'app-one', metric: 'auth', rating: 'good' })).toBe(1);
	});

	test.each(INGRESS_PATH_PREFIXES.map((prefix) => (prefix === '/' ? '' : prefix)))(
		"is served under the prefix '%s'",
		async (prefix) => {
			const response = await post(report({ origin: 'prefixed' }), { path: `${prefix}/api/perf` });

			expect(response.status).toBe(204);
		}
	);

	test('answers allowed origins so the browser lets the request through', async () => {
		const response = await post(report(), { origin: 'https://min-app.intern.dev.nav.no' });

		expect(response.headers.get('access-control-allow-origin')).toBe('https://min-app.intern.dev.nav.no');
	});

	test('tells clients on another version from its own', async () => {
		await post(report({ teamName: 'app-versions.team', v: env.VERSION_ID }));
		await post(report({ teamName: 'app-versions.team', v: 'an-older-version' }));
		await post(report({ teamName: 'app-versions.team', v: 'another-older-version' }));

		expect(await total(PAGE_LOADS, { consumer_app: 'app-versions', client: 'current' })).toBe(1);
		expect(await total(PAGE_LOADS, { consumer_app: 'app-versions', client: 'other' })).toBe(2);
	});

	test('counts by navigation type and by how the decorator got onto the page', async () => {
		const before = await total(NAVIGATIONS, { nav: 'reload', entry: 'csr' });

		await post(report({ nav: 'reload', entry: 'csr' }));

		expect(await total(NAVIGATIONS, { nav: 'reload', entry: 'csr' })).toBe(before + 1);
	});

	test('observes each timing in seconds', async () => {
		const labels = { metric: 'init', entry: 'csr', nav: 'back_forward' };
		const before = await observations(labels);

		await post(report({ entry: 'csr', nav: 'back_forward', init: 1500 }));

		expect(await observations(labels)).toBe(before + 1);
		const [sum] = await seriesOf(TIMINGS, labels, `${TIMINGS}_sum`);
		expect(sum.value).toBeCloseTo(1.5);
		// Only the timings that were sent
		expect(await observations({ metric: 'auth', entry: 'csr', nav: 'back_forward' })).toBe(0);
	});

	test('a prerendered page counts as a load and has no timings', async () => {
		const before = await total(NAVIGATIONS, { nav: 'prerender' });

		await post(report({ nav: 'prerender', teamName: 'app-prerender.team' }));

		expect(await total(NAVIGATIONS, { nav: 'prerender' })).toBe(before + 1);
		expect(await total(PAGE_LOADS, { consumer_app: 'app-prerender' })).toBe(1);
		expect(await observations({ nav: 'prerender' })).toBe(0);
	});

	test.each([
		['good', 'ttfb', 800],
		['needs-improvement', 'ttfb', 801],
		['needs-improvement', 'ttfb', 1800],
		['poor', 'ttfb', 1801],
		['good', 'init', 1800],
		['poor', 'init', 3001],
		['good', 'auth', 500],
		['poor', 'auth', 1501],
		['good', 'js', 0],
		['poor', 'js', 1001],
	] as const)('rates %s for %s at %i ms', async (rating, metric, ms) => {
		const app = `app-${metric}-${ms}`;

		await post(report({ teamName: `${app}.team`, [metric]: ms }));

		expect(await seriesOf(RATINGS, { consumer_app: app })).toEqual([
			{ value: 1, labels: { consumer_team: 'team', consumer_app: app, metric, rating } },
		]);
	});

	test.each([
		['4.6.0', '4.6.0'],
		['4.7.0-beta.1', '4.7.0'],
		['4.7.0+build.5', '4.7.0'],
		[undefined, 'none'],
		['latest', 'none'],
		['v4.6.0', 'none'],
	])('moduler %s is counted as %s', async (sent, counted) => {
		const app = `app-moduler-${String(sent).replace(/[^a-z0-9]/g, '-')}`;

		await post(report({ teamName: `${app}.team`, moduler: sent }));

		expect((await seriesOf(PAGE_LOADS, { consumer_app: app })).map((series) => series.labels.moduler)).toEqual([
			counted,
		]);
	});

	test('falls back to the page host and first path segment, read from the Origin header', async () => {
		await post(report({ path: 'dagpenger' }), { origin: 'https://Unidentified.nav.no' });

		expect(await seriesOf(PAGE_LOADS, { consumer_app: 'unidentified.nav.no/dagpenger' })).toEqual([
			{
				value: 1,
				labels: expect.objectContaining({ consumer_team: 'unknown', source: 'host' }),
			},
		]);
	});

	test('keeps a report with odd optional fields, without those fields', async () => {
		const before = await total(NAVIGATIONS, { nav: 'unknown', entry: 'ssr' });

		const response = await post({
			...report({ teamName: 'app-odd.team' }),
			nav: 'teleport',
			ttfb: 'fast',
			init: 1.5,
			auth: -5,
			js: 10 * 60 * 1000 + 1,
			naisApp: 42,
			somethingNew: true,
		});

		expect(response.status).toBe(204);
		expect(await total(PAGE_LOADS, { consumer_app: 'app-odd' })).toBe(1);
		expect(await total(NAVIGATIONS, { nav: 'unknown', entry: 'ssr' })).toBe(before + 1);
		expect(await total(RATINGS, { consumer_app: 'app-odd' })).toBe(0);
	});

	describe('rejects', () => {
		const counted = () => total(PAGE_LOADS);

		test.each([
			['no Origin header', ''],
			['an origin the decorator is not served to', 'https://example.com'],
			['a lookalike origin', 'https://nav.no.example.com'],
		])('%s', async (_, origin) => {
			const before = await counted();

			const response = await post(report(), { origin });

			expect(response.status).toBe(403);
			expect(await counted()).toBe(before);
		});

		test.each([
			['a body that is not JSON', 'entry=ssr'],
			['an empty body', ''],
			['JSON that is not an object', '"ssr"'],
			['a report without a version', { entry: 'ssr', faro: 'none' }],
			['an unknown entry', { ...report(), entry: 'ssg' }],
			['an unknown kind of Faro', { ...report(), faro: 'sentry' }],
			['a version that is too long', report({ v: 'a'.repeat(65) })],
		])('%s', async (_, body) => {
			const before = await counted();

			const response = await post(body);

			expect(response.status).toBe(400);
			expect(await counted()).toBe(before);
		});

		test('a body over the size limit', async () => {
			const before = await counted();

			const response = await post({ ...report(), padding: 'a'.repeat(2048) });

			expect(response.status).toBe(413);
			expect(await counted()).toBe(before);
		});
	});

	test('counts nothing while the toggle is off, and does not complain to the client', async () => {
		toggle.on = false;
		const before = await total(PAGE_LOADS);

		const response = await post(report({ teamName: 'app-off.team', ttfb: 100 }));

		expect(response.status).toBe(204);
		expect(await total(PAGE_LOADS)).toBe(before);
		expect(await total(RATINGS, { consumer_app: 'app-off' })).toBe(0);
	});
});

describe('resolveIdentity', () => {
	const everything = {
		teamName: 'from-teamname.team-a',
		naisApp: 'from-meta',
		naisTeam: 'team-b',
		faroApp: 'from-faro',
		faroTeam: 'team-c',
		origin: 'from-origin',
		path: 'from-path',
	};
	const host = 'www.nav.no';
	const without = (...keys: (keyof typeof everything)[]) =>
		report(Object.fromEntries(Object.entries(everything).filter(([key]) => !keys.includes(key as never))));

	test.each([
		['teamName first', without(), { team: 'team-a', app: 'from-teamname', source: 'teamname' }],
		['then the nais meta tags', without('teamName'), { team: 'team-b', app: 'from-meta', source: 'meta' }],
		["then Faro's app", without('teamName', 'naisApp'), { team: 'team-c', app: 'from-faro', source: 'faro' }],
		[
			'then the origin param, which names no team',
			without('teamName', 'naisApp', 'faroApp'),
			{ team: 'unknown', app: 'from-origin', source: 'origin' },
		],
		[
			'then the host and first path segment',
			without('teamName', 'naisApp', 'faroApp', 'origin'),
			{ team: 'unknown', app: 'www.nav.no/from-path', source: 'host' },
		],
	])('%s', (_, performanceReport, expected) => {
		expect(resolveIdentity(performanceReport, host)).toEqual(expected);
	});

	test('a team is only taken from the source that named the app', () => {
		expect(resolveIdentity(report({ naisApp: 'app', faroTeam: 'team-from-faro' }), host)).toEqual({
			team: 'unknown',
			app: 'app',
			source: 'meta',
		});
	});

	test('everything before the last dot of teamName is the app', () => {
		expect(resolveIdentity(report({ teamName: 'app.with-dot.team' }))).toEqual({
			team: 'team',
			app: 'app.with-dot',
			source: 'teamname',
		});
	});

	test.each([
		['a teamName in the wrong format', { teamName: 'MinApp' }],
		['a teamName with a part that is too long', { teamName: `${'a'.repeat(64)}.team` }],
		['a name with a space', { naisApp: 'Min side' }],
		['a name with a slash', { faroApp: 'team/app' }],
		['a name that is too long', { origin: 'a'.repeat(64) }],
		["@nais/apm's placeholder", { faroApp: 'unknown-app', faroTeam: 'unknown-team' }],
		['an empty name', { naisApp: '  ' }],
	])('skips %s', (_, names) => {
		expect(resolveIdentity(report(names), host)).toEqual({ team: 'unknown', app: 'www.nav.no', source: 'host' });
	});

	test("skips @nais/apm's placeholder for the team alone", () => {
		expect(resolveIdentity(report({ faroApp: 'app', faroTeam: 'unknown-team' }))).toEqual({
			team: 'unknown',
			app: 'app',
			source: 'faro',
		});
	});

	test('lowercases and trims names', () => {
		expect(resolveIdentity(report({ naisApp: ' Min-App ', naisTeam: 'Min-Team' }))).toEqual({
			team: 'min-team',
			app: 'min-app',
			source: 'meta',
		});
	});

	test.each([
		['a national identity number', '12345678901'],
		['an id among letters', 'sak-123456'],
		['uppercase, as the client lowercases it first', 'Dagpenger'],
		['an encoded character', 's%C3%B8knad'],
		['a segment that is too long', 'a'.repeat(41)],
		['an empty segment', ''],
	])('leaves a path with %s out of the app name', (_, path) => {
		expect(resolveIdentity(report({ path }), host).app).toBe('www.nav.no');
	});

	test('knows nothing without a name or a host', () => {
		expect(resolveIdentity(report())).toEqual({ team: 'unknown', app: 'unknown', source: 'none' });
	});
});
