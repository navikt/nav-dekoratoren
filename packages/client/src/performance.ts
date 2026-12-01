import {
	PERFORMANCE_FEATURE,
	PERFORMANCE_PATH,
	type PerformanceReport,
	SAFE_PATH_SEGMENT,
} from 'decorator-shared/performance';
import { env, param } from './params';

/**
 * How long after the page has loaded the report is sent, if the page hasn't been left before then.
 * By then the app has had time to start Faro and the first /auth call has answered, and the startup
 * requests are long done, so the report isn't in their way.
 */
const SEND_AFTER_LOAD_MS = 10_000;

// Neither is in TypeScript's DOM types yet
type PrerenderDocument = Document & { prerendering?: boolean };
type NavigationEntry = PerformanceNavigationTiming & { activationStart?: number };

const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content || undefined;

const wholeMs = (ms?: number) => (ms !== undefined && ms >= 0 ? Math.round(ms) : undefined);

const faroSetup = (faro: Window['faro']): PerformanceReport['faro'] => {
	if (!faro) {
		return 'none';
	}
	// @nais/apm sets Faro up with instrumentations of its own, named after the package
	const hasApm = faro.instrumentations?.instrumentations?.some(({ name }) => name?.startsWith('@nais/apm'));
	return hasApm ? 'nais-apm' : 'faro';
};

const firstPathSegment = () => {
	const segment = window.location.pathname.split('/')[1]?.toLowerCase();
	return segment && SAFE_PATH_SEGMENT.test(segment) ? segment : undefined;
};

/**
 * Read as late as possible: the app decides when Faro starts, and the timings aren't there until
 * the requests they measure are done. See decorator-shared/performance for what may go in here.
 */
export const buildPerformanceReport = (initAt: number): PerformanceReport => {
	const faro = window.faro;
	const faroApp = faro?.config?.app;

	const navigation = performance.getEntriesByType?.('navigation')[0] as NavigationEntry | undefined;
	// A prerendered page was fetched before anyone asked for it, so its timings say nothing about a wait
	const prerendered = (navigation?.activationStart ?? 0) > 0;
	const resources = prerendered ? [] : (performance.getEntriesByType?.('resource') ?? []);
	const fetchTime = (url: string) => wholeMs(resources.find(({ name }) => name.startsWith(url))?.duration);

	return {
		v: env('VERSION_ID'),
		// Only the server-rendered decorator comes with its data in the document. The CSR script fetches it.
		entry: document.getElementById('__DECORATOR_DATA__') ? 'ssr' : 'csr',
		faro: faroSetup(faro),
		nav: prerendered ? 'prerender' : navigation?.type,
		teamName: param('teamName'),
		origin: param('origin'),
		naisApp: meta('nais-app'),
		naisTeam: meta('nais-team') ?? meta('nais-namespace'),
		faroApp: faroApp?.name,
		faroTeam: faroApp?.namespace,
		moduler: param('decoratorModulerVersion'),
		path: firstPathSegment(),
		...(!prerendered && {
			// 0 is what the browser gives when it doesn't know
			ttfb: wholeMs(navigation?.responseStart) || undefined,
			init: wholeMs(initAt),
			auth: fetchTime(`${env('APP_URL')}/auth?`),
			js: fetchTime(import.meta.url),
		}),
	};
};

const send = (report: PerformanceReport) =>
	fetch(`${env('APP_URL')}${PERFORMANCE_PATH}`, {
		method: 'POST',
		// A string is sent as text/plain, which needs no CORS preflight
		body: JSON.stringify(report),
		// Lets the request outlive the page, as it's often sent when the page is left
		keepalive: true,
		// No cookies, and only the origin of the page's URL: the server can't tell who this is or which page it was
		credentials: 'omit',
		referrerPolicy: 'origin',
		priority: 'low',
		// Deliberately no version id in the URL, unlike decoratorApi's calls: the report must not be proxied
	}).catch(() => {
		// Nothing depends on the report arriving
	});

/**
 * Sends one report per page load: when the page is hidden or left, or a while after it has loaded,
 * whichever comes first. Route changes in a single page app are not page loads, and aren't reported.
 */
export const initPerformanceReport = () => {
	if (!window.__DECORATOR_DATA__.features?.[PERFORMANCE_FEATURE]) {
		return;
	}

	const initAt = performance.now();
	const listeners = new AbortController();
	const { signal } = listeners;

	const report = () => {
		// A page being prerendered may never be shown. If it is, prerenderingchange starts the wait again.
		if (signal.aborted || (document as PrerenderDocument).prerendering) {
			return;
		}
		listeners.abort();

		try {
			void send(buildPerformanceReport(initAt));
		} catch {
			// The report must never break the page it reports on
		}
	};

	const reportAfterAWhile = () => setTimeout(report, SEND_AFTER_LOAD_MS);

	document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && report(), { signal });
	window.addEventListener('pagehide', report, { signal });
	document.addEventListener('prerenderingchange', reportAfterAWhile, { signal });

	if (document.readyState === 'complete') {
		reportAfterAWhile();
	} else {
		window.addEventListener('load', reportAfterAWhile, { signal });
	}
};
