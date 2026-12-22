import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logInnblikkEvent } from './innblikk';

describe('logInnblikkEvent', () => {
	beforeEach(() => {
		window.__DECORATOR_DATA__ = {
			params: {
				analyticsQueryParams: [],
				analyticsRedactFilter: [],
			},
			features: {
				'dekoratoren.umami': true,
			},
		} as unknown as typeof window.__DECORATOR_DATA__;
		window.webStorageController = {
			getAnalyticsId: () => 'analytics-id',
		} as typeof window.webStorageController;
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('adds moduler metadata to the Innblikk payload', async () => {
		const track = vi.fn((createEvent) =>
			createEvent({
				referrer: 'https://www.nav.no/referrer?fnr=12345678910',
			})
		);
		vi.stubGlobal('umami', { track });

		const event = await logInnblikkEvent('besøk', { målgruppe: 'privatperson' }, 'nav-dekoratoren', {
			decoratorModulerVersion: '4.1.1',
			decoratorModulerEntryPoint: 'ssr',
		});

		expect(track).toHaveBeenCalledOnce();
		expect(event).toMatchObject({
			id: 'analytics-id',
			data: {
				målgruppe: 'privatperson',
				origin: 'nav-dekoratoren',
				viaDekoratoren: true,
				decoratorModulerVersion: '4.1.1',
				decoratorModulerEntryPoint: 'ssr',
			},
		});
	});

	it.each(['typed', 'custom', 'legacy'] as const)(
		'adds analytics entry point %s to the Innblikk payload',
		async (analyticsEntryPoint) => {
			const track = vi.fn((createEvent) =>
				createEvent({
					referrer: 'https://www.nav.no/referrer',
				})
			);
			vi.stubGlobal('umami', { track });

			const event = await logInnblikkEvent('test-event', { kategori: 'test' }, 'test-app', {
				decoratorModulerAnalyticsEntryPoint: analyticsEntryPoint,
			});

			expect(track).toHaveBeenCalledOnce();
			expect(event).toMatchObject({
				name: 'test-event',
				data: {
					kategori: 'test',
					origin: 'test-app',
					viaDekoratoren: true,
					decoratorModulerAnalyticsEntryPoint: analyticsEntryPoint,
				},
			});
		}
	);

	it('uses the decorator origin when an event does not provide one', async () => {
		window.__DECORATOR_DATA__.params.origin = 'configured-app';
		const track = vi.fn((createEvent) =>
			createEvent({
				referrer: 'https://www.nav.no/referrer',
			})
		);
		vi.stubGlobal('umami', { track });

		const event = await logInnblikkEvent('test-event');

		expect(event).toMatchObject({
			data: {
				origin: 'nav-dekoratoren',
			},
		});
	});
});
