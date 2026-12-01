import { expect, Page, Request } from '@playwright/test';
import { test } from './fixtures';

const DECORATOR_URL = 'http://localhost:8089';
const REPORT_URL = `${DECORATOR_URL}/api/perf`;

const isReport = (request: Request) => request.url() === REPORT_URL && request.method() === 'POST';

// The client sends its report when the page is left. Saying that it is being left is enough: the
// listener doesn't care who dispatched the event, and the page stays around to be asked about it.
const leavePage = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('pagehide')));

const leaveAndGetReport = async (page: Page) => {
	const [request] = await Promise.all([page.waitForRequest(isReport), leavePage(page)]);
	const response = await request.response();

	return {
		status: response?.status(),
		headers: await request.allHeaders(),
		report: JSON.parse(request.postData() ?? '') as Record<string, unknown>,
	};
};

test('sends one performance report when the page is left, with nothing about the user', async ({ page }) => {
	const pageUrl = new URL(page.url());
	// A session cookie the decorator's other calls would carry
	await page.context().addCookies([{ name: 'selvbetjening-idtoken', value: 'secret', url: DECORATOR_URL }]);
	const reports: Request[] = [];
	page.on('request', (request) => {
		if (isReport(request)) {
			reports.push(request);
		}
	});

	const { status, headers, report } = await leaveAndGetReport(page);

	// The server only accepts a report with an Origin header it knows, so 204 also says that this
	// browser sends one on a POST to its own origin
	expect(status).toBe(204);
	expect(headers.cookie).toBeUndefined();
	expect(headers.referer).toBe(`${pageUrl.origin}/`);
	expect(headers['content-type']).toContain('text/plain');
	expect(report).toMatchObject({
		entry: pageUrl.pathname.endsWith('csr.html') ? 'csr' : 'ssr',
		faro: 'none',
		nav: 'navigate',
		v: expect.any(String),
		init: expect.any(Number),
	});

	await leavePage(page);
	await page.evaluate(() => {
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
		document.dispatchEvent(new Event('visibilitychange'));
	});
	// Round trips to the page, so a second report would have been seen by now
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
	expect(reports).toHaveLength(1);
});

test('reports the Faro the app has started by the time the page is left', async ({ page }) => {
	// Apps start Faro when it suits them, often long after the decorator is ready
	await page.evaluate(() => {
		(window as unknown as { faro: unknown }).faro = {
			config: { app: { name: 'e2e-app', namespace: 'e2e-team' } },
			instrumentations: { instrumentations: [{ name: '@nais/apm-console-instrumentation' }] },
		};
	});

	const { status, report } = await leaveAndGetReport(page);

	expect(status).toBe(204);
	expect(report).toMatchObject({ faro: 'nais-apm', faroApp: 'e2e-app', faroTeam: 'e2e-team' });

	const metrics = await (await page.request.get(`${DECORATOR_URL}/metrics`)).text();
	expect(metrics).toMatch(
		/nav_dekoratoren_performance_page_loads_total\{consumer_team="e2e-team",consumer_app="e2e-app",source="faro",[^}]*faro="nais-apm"/
	);
});
