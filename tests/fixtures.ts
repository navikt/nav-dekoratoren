import { Page, test as base } from '@playwright/test';

export const setupInnblikkMock = async (page: Page) => {
	await page.addInitScript(() => {
		const captured: any[] = [];
		(window as any).__innblikk_captured__ = captured;

		// Prevent the real Innblikk script from overwriting the mock
		Object.defineProperty(window, 'umami', {
			get: () => ({
				track: (fn: (props: any) => any) => {
					const event = fn({
						hostname: window.location.hostname,
						title: document.title,
						url: window.location.pathname,
						referrer: document.referrer,
						language: navigator.language,
						screen: `${screen.width}x${screen.height}`,
						website: 'test',
					});
					captured.push(event);
					return Promise.resolve(event);
				},
			}),
			set: () => {},
			configurable: true,
		});
	});
};

const decoratorReady = () =>
	new Promise<void>((resolve) => {
		window.addEventListener('message', (e) => {
			if (e.data.source === 'decorator' && e.data.event === 'ready') {
				if (interval) {
					clearInterval(interval);
				}
				resolve();
			}
		});

		const interval = setInterval(
			() =>
				window.postMessage({
					source: 'decoratorClient',
					event: 'ready',
				}),
			100
		);
	});

const ssr = base.extend({
	page: async ({ page }, use) => {
		await page.goto('http://localhost:8089');
		await page.evaluate(decoratorReady);
		await use(page);
	},
});

const nextPagesRouter = base.extend({
	page: async ({ page }, use) => {
		await page.goto('http://localhost:3000');
		await page.evaluate(decoratorReady);
		await use(page);
	},
});

const csr = base.extend({
	page: async ({ page }, use) => {
		await page.goto('http://localhost:8080/csr.html');
		await page.evaluate(decoratorReady);
		await use(page);
	},
});

export const test = (name: string, fn: (args: { page: Page }) => Promise<void>) => {
	[
		{ test: csr, name: 'csr' },
		{ test: ssr, name: 'ssr' },
		{ test: nextPagesRouter, name: 'next pages router' },
	].forEach(({ test, name: fixtureName }) => test(`${fixtureName}: ${name}`, fn));
};

const ssrWithInnblikkMock = base.extend({
	page: async ({ page }, use) => {
		await setupInnblikkMock(page);
		await page.goto('http://localhost:8089');
		await page.evaluate(decoratorReady);
		await use(page);
	},
});

const csrWithInnblikkMock = base.extend({
	page: async ({ page }, use) => {
		await setupInnblikkMock(page);
		await page.goto('http://localhost:8080/csr.html');
		await page.evaluate(decoratorReady);
		await use(page);
	},
});

const nextPagesRouterWithInnblikkMock = base.extend({
	page: async ({ page }, use) => {
		await setupInnblikkMock(page);
		await page.goto('http://localhost:3000');
		await page.evaluate(decoratorReady);
		await use(page);
	},
});

export const testWithInnblikkMock = (name: string, fn: (args: { page: Page }) => Promise<void>) => {
	[
		{ test: csrWithInnblikkMock, name: 'csr' },
		{ test: ssrWithInnblikkMock, name: 'ssr' },
		{ test: nextPagesRouterWithInnblikkMock, name: 'next pages router' },
	].forEach(({ test, name: fixtureName }) => test(`${fixtureName}: ${name}`, fn));
};

export const waitForDecoratorReady = (page: Page) => page.evaluate(decoratorReady);

export const nextPagesRouterUrl = 'http://localhost:3000';

export const testNextPagesRouter = nextPagesRouter;
