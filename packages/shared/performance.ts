/**
 * The performance report: one small, anonymous POST per page load that tells the decorator's server
 * which app it runs on and how its client fared there. The server turns it into Prometheus metrics
 * (packages/server/src/handlers/performance-handler.ts). Nothing is logged or stored per page view.
 *
 * It holds technical facts about the page only. Nothing about the user belongs here: no ids, no
 * login state, nothing from cookies or storage, and no part of the URL beyond the first path segment.
 *
 * The client imports from this file. Keep it to what both sides need at runtime, and free of
 * dependencies: the checks on what the server accepts are in its handler.
 */
export const PERFORMANCE_PATH = '/api/perf';

/** The Unleash toggle that turns the report on. Off, the client sends nothing and the server counts nothing. */
export const PERFORMANCE_FEATURE = 'dekoratoren.performance';

/**
 * The one part of the path that leaves the browser is its first segment: on nav.no that is where
 * the app is mounted, not a page. It still has to look like a name. Lowercase letters, digits and
 * hyphens only, and never five digits in a row, which national identity, organisation, phone and
 * case numbers all have. The server checks it again.
 */
export const SAFE_PATH_SEGMENT = /^(?!.*\d{5})[a-z0-9-]{1,40}$/;

export type PerformanceReport = {
	/** The client's version id. The server compares it with its own to see how many clients are behind. */
	v: string;
	/** How the decorator got onto the page: rendered into the app's HTML, or injected by the CSR script. */
	entry: 'ssr' | 'csr';
	/** Whether the app has Grafana Faro on the page, set up directly or through @nais/apm. */
	faro: 'none' | 'faro' | 'nais-apm';
	/** As the browser names it. A page that was prerendered before it was shown is `prerender`. */
	nav?: 'navigate' | 'reload' | 'back_forward' | 'prerender';

	// Who owns the page. The client sends every name it can find and the server picks one, so the
	// order of preference can change without waiting for old clients to age out.
	/** `<app>.<namespace>`, from the decorator's params */
	teamName?: string;
	/** The app's own name for itself, from the decorator's params */
	origin?: string;
	/** `<meta name="nais-app">` */
	naisApp?: string;
	/** `<meta name="nais-team">` or `nais-namespace` */
	naisTeam?: string;
	/** The app name Faro was set up with */
	faroApp?: string;
	/** The namespace Faro was set up with. @nais/apm sets it to the team. */
	faroTeam?: string;
	/** The version of @navikt/nav-dekoratoren-moduler that fetched the decorator, if any */
	moduler?: string;
	/** The first path segment, if it passes SAFE_PATH_SEGMENT */
	path?: string;

	// Whole milliseconds. The first two count from the start of the navigation, the last two are durations.
	// Left out for a prerendered page.
	/** Until the first byte of the page arrived */
	ttfb?: number;
	/** Until the decorator's client had initialised */
	init?: number;
	/** The first /auth call, as the browser saw it */
	auth?: number;
	/** Fetching the decorator's script */
	js?: number;
};

export type PerformanceTiming = 'ttfb' | 'init' | 'auth' | 'js';
