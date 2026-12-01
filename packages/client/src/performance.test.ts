import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { networkError } from '@itsy/corgi/testing';
import type { Features } from 'decorator-shared/types';
import type { ClientParams } from 'decorator-shared/params';
import { buildPerformanceReport, initPerformanceReport } from './performance';
import { apiPath, http, setDecoratorData, TEST_APP_URL } from './test-setup';

const REPORT_PATH = apiPath('/api/perf');
const TEN_SECONDS = 10_000;

const features = (on: boolean) => ({ 'dekoratoren.performance': on }) as Features;

const setPage = ({ on = true, params = {} }: { on?: boolean; params?: Partial<ClientParams> } = {}) =>
	setDecoratorData({ features: features(on), params: params as ClientParams });

// jsdom has none of these, so each test says what the browser would have answered
type DocumentState = { visibilityState?: DocumentVisibilityState; readyState?: DocumentReadyState };
const documentState: DocumentState & { prerendering?: boolean } = {};

const setDocument = (state: DocumentState & { prerendering?: boolean }) => Object.assign(documentState, state);

const setTimeline = ({ navigation, resources = [] }: { navigation?: object; resources?: object[] } = {}) => {
	performance.getEntriesByType = ((type: string) =>
		type === 'navigation' ? (navigation ? [navigation] : []) : resources) as typeof performance.getEntriesByType;
};

const hide = () => {
	setDocument({ visibilityState: 'hidden' });
	document.dispatchEvent(new Event('visibilitychange'));
};

// The fake fetch notes a call a few microtasks after it was made. Microtasks rather than a timer,
// so this also works while the timers are faked.
const sentReports = async () => {
	for (let hop = 0; hop < 10; hop++) {
		await Promise.resolve();
	}
	return http.calls.filter((call) => call.pathname === REPORT_PATH);
};
const lastReport = async () => (await sentReports()).at(-1)!.json<Record<string, unknown>>();

const originalGetEntriesByType = performance.getEntriesByType;

beforeEach(() => {
	setPage();
	setDocument({ visibilityState: 'visible', readyState: 'complete', prerendering: undefined });
	setTimeline();
	(['visibilityState', 'readyState', 'prerendering'] as const).forEach((key) =>
		Object.defineProperty(document, key, { configurable: true, get: () => documentState[key] })
	);
	http.post(REPORT_PATH, { status: 204 });
});

afterEach(async () => {
	// A report that is still waiting would otherwise be sent in a later test
	setDocument({ prerendering: undefined });
	window.dispatchEvent(new Event('pagehide'));
	await sentReports();

	vi.useRealTimers();
	(['visibilityState', 'readyState', 'prerendering'] as const).forEach(
		(key) => delete (document as unknown as Record<string, unknown>)[key]
	);
	performance.getEntriesByType = originalGetEntriesByType;
	document.head.innerHTML = '';
	document.body.innerHTML = '';
	window.history.replaceState({}, '', '/');
	delete window.faro;
});

describe('initPerformanceReport', () => {
	it('sends nothing while the page is open and less than ten seconds have passed', async () => {
		vi.useFakeTimers();
		initPerformanceReport();

		vi.advanceTimersByTime(TEN_SECONDS - 1);

		expect(await sentReports()).toHaveLength(0);
	});

	it('sends the report ten seconds after the page has loaded', async () => {
		vi.useFakeTimers();
		initPerformanceReport();

		vi.advanceTimersByTime(TEN_SECONDS);

		expect(await sentReports()).toHaveLength(1);
	});

	it('waits for the page to load first', async () => {
		vi.useFakeTimers();
		setDocument({ readyState: 'interactive' });
		initPerformanceReport();

		vi.advanceTimersByTime(TEN_SECONDS);
		expect(await sentReports()).toHaveLength(0);

		window.dispatchEvent(new Event('load'));
		vi.advanceTimersByTime(TEN_SECONDS);
		expect(await sentReports()).toHaveLength(1);
	});

	it('sends the report when the page is hidden before that', async () => {
		initPerformanceReport();

		hide();

		expect(await sentReports()).toHaveLength(1);
	});

	it('does not send when the page becomes visible', async () => {
		initPerformanceReport();

		document.dispatchEvent(new Event('visibilitychange'));

		expect(await sentReports()).toHaveLength(0);
	});

	it('sends the report when the page is left', async () => {
		initPerformanceReport();

		window.dispatchEvent(new Event('pagehide'));

		expect(await sentReports()).toHaveLength(1);
	});

	it('sends one report per page load', async () => {
		vi.useFakeTimers();
		initPerformanceReport();

		hide();
		window.dispatchEvent(new Event('pagehide'));
		vi.advanceTimersByTime(TEN_SECONDS);
		hide();

		expect(await sentReports()).toHaveLength(1);
	});

	it('sends nothing when the toggle is off', async () => {
		vi.useFakeTimers();
		setPage({ on: false });
		initPerformanceReport();

		hide();
		window.dispatchEvent(new Event('pagehide'));
		vi.advanceTimersByTime(TEN_SECONDS);

		expect(await sentReports()).toHaveLength(0);
	});

	it('sends nothing when the server that rendered the page does not know the toggle', async () => {
		setDecoratorData({ features: {} as Features });
		initPerformanceReport();
		hide();

		setDecoratorData();
		initPerformanceReport();
		hide();

		expect(await sentReports()).toHaveLength(0);
	});

	it('does not report a page that is only being prerendered', async () => {
		vi.useFakeTimers();
		setDocument({ prerendering: true, visibilityState: 'hidden' });
		initPerformanceReport();

		document.dispatchEvent(new Event('visibilitychange'));
		window.dispatchEvent(new Event('pagehide'));
		vi.advanceTimersByTime(TEN_SECONDS);

		expect(await sentReports()).toHaveLength(0);
	});

	it('reports a prerendered page ten seconds after it is shown', async () => {
		vi.useFakeTimers();
		setDocument({ prerendering: true });
		initPerformanceReport();
		vi.advanceTimersByTime(TEN_SECONDS);

		setDocument({ prerendering: false });
		document.dispatchEvent(new Event('prerenderingchange'));
		vi.advanceTimersByTime(TEN_SECONDS - 1);
		expect(await sentReports()).toHaveLength(0);

		vi.advanceTimersByTime(1);
		expect(await sentReports()).toHaveLength(1);
	});

	it('posts to the decorator without cookies, the page URL or the version id', async () => {
		window.history.replaceState({}, '', '/dagpenger/soknad/123?fnr=12345678901#steg-2');
		initPerformanceReport();

		hide();

		const [call] = await sentReports();
		expect(call.method).toBe('POST');
		expect(call.url).toBe(`${TEST_APP_URL}/api/perf`);
		expect(call.init).toMatchObject({
			keepalive: true,
			credentials: 'omit',
			referrerPolicy: 'origin',
			priority: 'low',
		});
		// A string body goes as text/plain, so the browser sends no preflight
		expect(typeof call.init.body).toBe('string');
		expect(call.init.headers).toBeUndefined();
		expect(call.body).not.toMatch(/soknad|123|fnr|steg/);
	});

	it('does not disturb the page when the request fails', async () => {
		const unhandled = vi.fn();
		process.on('unhandledRejection', unhandled);
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		http.reset();
		http.post(REPORT_PATH, networkError());
		initPerformanceReport();

		expect(hide).not.toThrow();

		expect(await sentReports()).toHaveLength(1);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(unhandled).not.toHaveBeenCalled();
		expect(error).not.toHaveBeenCalled();
		process.off('unhandledRejection', unhandled);
	});

	it('does not disturb the page when the report cannot be built', async () => {
		// An error in an event listener doesn't reach whoever dispatched the event. It ends up here.
		const uncaught = vi.fn((event: Event) => event.preventDefault());
		window.addEventListener('error', uncaught);
		performance.getEntriesByType = () => {
			throw new Error('no timeline here');
		};
		initPerformanceReport();

		hide();

		expect(uncaught).not.toHaveBeenCalled();
		expect(await sentReports()).toHaveLength(0);
		window.removeEventListener('error', uncaught);
	});

	it('notes when the decorator had initialised, not when the report is sent', async () => {
		vi.useFakeTimers();
		const now = vi.spyOn(performance, 'now').mockReturnValue(1234.4);
		initPerformanceReport();

		now.mockReturnValue(99_999);
		vi.advanceTimersByTime(TEN_SECONDS);

		expect((await lastReport()).init).toBe(1234);
	});
});

describe('buildPerformanceReport', () => {
	const addMeta = (name: string, content: string) => {
		const meta = document.createElement('meta');
		meta.name = name;
		meta.content = content;
		document.head.append(meta);
	};

	it('says which client version it is', () => {
		expect(buildPerformanceReport(0).v).toBe('test-version-id');
	});

	it('is a csr page when the decorator data is not in the document', () => {
		expect(buildPerformanceReport(0).entry).toBe('csr');
	});

	it('is an ssr page when the decorator data came with the document', () => {
		document.body.innerHTML = '<script type="application/json" id="__DECORATOR_DATA__">{}</script>';

		expect(buildPerformanceReport(0).entry).toBe('ssr');
	});

	it('passes on the names in the params', () => {
		setPage({ params: { teamName: 'min-app.min-team', origin: 'min-app', decoratorModulerVersion: '4.6.0' } });

		expect(buildPerformanceReport(0)).toMatchObject({
			teamName: 'min-app.min-team',
			origin: 'min-app',
			moduler: '4.6.0',
		});
	});

	it('reads the nais meta tags', () => {
		addMeta('nais-app', 'min-app');
		addMeta('nais-team', 'min-team');

		expect(buildPerformanceReport(0)).toMatchObject({ naisApp: 'min-app', naisTeam: 'min-team' });
	});

	it('takes the team from nais-namespace when there is no nais-team', () => {
		addMeta('nais-namespace', 'min-team');

		expect(buildPerformanceReport(0).naisTeam).toBe('min-team');
	});

	it('leaves out names that are not on the page', () => {
		addMeta('nais-app', '');

		const report = buildPerformanceReport(0);

		expect(report.faro).toBe('none');
		expect(Object.keys(JSON.parse(JSON.stringify(report))).sort()).toEqual(['entry', 'faro', 'init', 'v']);
	});

	it('sees Faro and what it was set up with', () => {
		window.faro = {
			config: { app: { name: 'min-app', namespace: 'min-team' } },
			instrumentations: { instrumentations: [{ name: '@grafana/faro-web-sdk:instrumentation-errors' }] },
		};

		expect(buildPerformanceReport(0)).toMatchObject({ faro: 'faro', faroApp: 'min-app', faroTeam: 'min-team' });
	});

	it('sees @nais/apm by its instrumentations', () => {
		window.faro = {
			config: { app: { name: 'min-app' } },
			instrumentations: {
				instrumentations: [
					{ name: '@grafana/faro-web-sdk:instrumentation-view' },
					{ name: '@nais/apm-console-instrumentation' },
				],
			},
		};

		expect(buildPerformanceReport(0)).toMatchObject({ faro: 'nais-apm', faroApp: 'min-app' });
	});

	it.each([
		['an empty object', {}],
		['no instrumentation list', { instrumentations: {} }],
		['an instrumentation without a name', { instrumentations: { instrumentations: [{}] } }],
	])('copes with a Faro that has %s', (_, faro) => {
		window.faro = faro;

		expect(buildPerformanceReport(0).faro).toBe('faro');
	});

	it.each([
		['/', undefined],
		['/dagpenger', 'dagpenger'],
		['/dagpenger/soknad/12345678901', 'dagpenger'],
		['/Min-Side/', 'min-side'],
		['/k9-sak', 'k9-sak'],
		['/12345678901', undefined],
		['/sak-123456/oversikt', undefined],
		['/s%C3%B8knad', undefined],
		['/ola.nordmann', undefined],
		[`/${'a'.repeat(41)}`, undefined],
	])('of the path %s it sends %s', (pathname, expected) => {
		window.history.replaceState({}, '', pathname);

		expect(buildPerformanceReport(0).path).toBe(expected);
	});

	it('measures from the browser timeline, in whole milliseconds', () => {
		setTimeline({
			navigation: { type: 'reload', responseStart: 120.6, activationStart: 0 },
			resources: [
				{ name: 'https://www.nav.no/dagpenger/api/auth?x=1', duration: 999 },
				{ name: `${TEST_APP_URL}/auth?context=privatperson`, duration: 250.4 },
				{ name: `${TEST_APP_URL}/auth?context=arbeidsgiver`, duration: 700 },
				{ name: import.meta.url.replace('performance.test.ts', 'performance.ts'), duration: 40.5 },
			],
		});

		expect(buildPerformanceReport(900.2)).toMatchObject({ nav: 'reload', ttfb: 121, init: 900, auth: 250, js: 41 });
	});

	it('keeps a fetch that took no time, as from the cache', () => {
		setTimeline({ resources: [{ name: `${TEST_APP_URL}/auth?context=privatperson`, duration: 0 }] });

		expect(buildPerformanceReport(0).auth).toBe(0);
	});

	it('leaves out what the browser does not know', () => {
		setTimeline({ navigation: { type: 'navigate', responseStart: 0 } });

		const report = buildPerformanceReport(500);

		expect(report).toMatchObject({ nav: 'navigate', init: 500 });
		expect(report.ttfb).toBeUndefined();
		expect(report.auth).toBeUndefined();
		expect(report.js).toBeUndefined();
	});

	it('sends no timings for a prerendered page', () => {
		setTimeline({
			navigation: { type: 'navigate', responseStart: 120, activationStart: 3000 },
			resources: [{ name: `${TEST_APP_URL}/auth?context=privatperson`, duration: 250 }],
		});

		const report = buildPerformanceReport(900);

		expect(report.nav).toBe('prerender');
		expect(Object.keys(report)).not.toEqual(expect.arrayContaining(['ttfb', 'init', 'auth', 'js']));
	});

	it('works without a timeline at all', () => {
		performance.getEntriesByType = undefined as never;

		expect(buildPerformanceReport(500)).toMatchObject({ entry: 'csr', init: 500 });
	});
});
