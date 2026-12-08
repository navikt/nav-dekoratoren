import type { Auth } from 'decorator-shared/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyticsClickListener, buildLocationString, initAnalytics } from './analytics';
import { createInnblikkEvent, logInnblikkEvent } from './innblikk';

vi.mock('./amplitude', () => ({
	initMockAmplitude: vi.fn(),
}));

vi.mock('./innblikk', () => ({
	createInnblikkEvent: vi.fn(),
	initInnblikk: vi.fn(),
	logInnblikkEvent: vi.fn(),
	stopInnblikk: vi.fn(),
}));

const auth: Auth = {
	authenticated: true,
	name: 'Test Testesen',
	userId: '123',
	securityLevel: '4',
};

const setupDecoratorData = () => {
	window.__DECORATOR_DATA__ = {
		params: {
			simple: false,
			simpleHeader: false,
			simpleFooter: false,
			redirectToApp: false,
			level: 'Level4',
			context: 'privatperson',
			language: 'nb',
			pageType: 'article',
			pageTitle: 'Page title',
			pageTheme: 'theme',
			breadcrumbs: [],
			availableLanguages: [],
			utilsBackground: 'transparent',
			chatbot: true,
			chatbotVisible: false,
			shareScreen: true,
			logoutWarning: true,
			feedback: false,
			redirectOnUserChange: false,
			origin: 'test-app',
			analyticsQueryParams: [],
			analyticsRedactFilter: [],
			decoratorModulerVersion: '4.1.1',
			decoratorModulerEntryPoint: 'ssr',
		},
		features: {
			'dekoratoren.skjermdeling': false,
			'dekoratoren.chatbotscript': false,
			'dekoratoren.umami': false,
			'dekoratoren.performance': false,
		},
		env: {} as any,
		texts: {} as any,
		allowedStorage: [],
	};
	(window.__DECORATOR_DATA__.params as Record<string, unknown>).decoratorModulerAnalyticsEntryPoint = 'typed';
};

describe('analytics', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.clearAllMocks();
		setupDecoratorData();
	});

	describe('query parameters', () => {
		beforeEach(() => {
			window.history.replaceState({}, '', '/arbeidsgiver');
		});

		afterEach(() => {
			window.history.replaceState({}, '', '/');
		});

		it.each(['infoskjerm', 'plakat', 'ppt'])('includes the allowed campaign source %s', (source) => {
			window.history.replaceState(
				{},
				'',
				`/arbeidsgiver?utm_source=${source}&utm_medium=qr&utm_campaign=infopakke&unapproved=free-text`
			);

			expect(buildLocationString({ includeOrigin: false })).toBe(
				`/arbeidsgiver?utm_source=${source}&utm_medium=qr&utm_campaign=infopakke`
			);
		});

		it.each([
			['utm_source=free-text&utm_medium=qr&utm_campaign=infopakke', '?utm_medium=qr&utm_campaign=infopakke'],
			['utm_source=ppt&utm_medium=free-text&utm_campaign=infopakke', '?utm_source=ppt&utm_campaign=infopakke'],
			['utm_source=ppt&utm_medium=qr&utm_campaign=free-text', '?utm_source=ppt&utm_medium=qr'],
			['utm_source=ppt', '?utm_source=ppt'],
			['utm_source=PPT&utm_medium=QR&utm_campaign=Infopakke', ''],
			['utm_source=ppt%26secret%3Dtext&utm_medium=qr%20&utm_campaign=infopakke%0A', ''],
			['utm_source=&utm_medium=&utm_campaign=', ''],
			['utm_source=ppt&utm_source=free-text', '?utm_source=ppt'],
			['utm_source=free-text&utm_source=ppt', ''],
			['unapproved=free-text', ''],
			['', ''],
		])('filters each parameter independently in %s', (query, expected) => {
			window.history.replaceState({}, '', `/arbeidsgiver?${query}`);

			expect(buildLocationString({ includeOrigin: false })).toBe(`/arbeidsgiver${expected}`);
		});

		it('does not allow the configured whitelist to bypass UTM value checks or duplicate parameters', () => {
			window.__DECORATOR_DATA__.params.analyticsQueryParams = ['utm_source', 'utm_medium', 'utm_campaign', 'approved'];
			window.history.replaceState(
				{},
				'',
				'/arbeidsgiver?utm_source=free-text&utm_medium=qr&utm_campaign=free-text&approved=value&unapproved=value'
			);

			expect(buildLocationString({ includeOrigin: false })).toBe('/arbeidsgiver?utm_medium=qr&approved=value');
		});

		it('omits even approved UTM values when query strings are disabled', () => {
			window.history.replaceState({}, '', '/arbeidsgiver?utm_source=ppt&utm_medium=qr&utm_campaign=infopakke');

			expect(buildLocationString({ includeOrigin: false, includeQueryString: false })).toBe('/arbeidsgiver');
		});
	});

	it('logs pageviews with moduler metadata outside parametre', () => {
		initAnalytics(auth);

		vi.advanceTimersByTime(100);

		expect(logInnblikkEvent).toHaveBeenCalledWith(
			'besøk',
			expect.objectContaining({
				målgruppe: 'privatperson',
				innholdstype: 'article',
				sidetittel: 'Page title',
				tema: 'theme',
				innlogging: '4',
				parametre: expect.not.objectContaining({
					origin: expect.anything(),
					decoratorModulerVersion: expect.anything(),
					decoratorModulerEntryPoint: expect.anything(),
					decoratorModulerAnalyticsEntryPoint: expect.anything(),
				}),
			}),
			'test-app',
			{
				decoratorModulerVersion: '4.1.1',
				decoratorModulerEntryPoint: 'ssr',
			}
		);
	});

	it('uses the decorator origin when the app has not configured one', () => {
		delete (window.__DECORATOR_DATA__.params as Partial<typeof window.__DECORATOR_DATA__.params>).origin;

		initAnalytics(auth);
		vi.advanceTimersByTime(100);

		expect(logInnblikkEvent).toHaveBeenCalledWith('besøk', expect.any(Object), 'nav-dekoratoren', expect.any(Object));
	});

	it.each(['typed', 'custom', 'legacy'] as const)(
		'forwards valid analytics entry point %s from app events',
		async (analyticsEntryPoint) => {
			initAnalytics(auth);

			await window.dekoratorenAnalytics({
				origin: 'test-app',
				eventName: 'test-event',
				decoratorModulerAnalyticsEntryPoint: analyticsEntryPoint,
			});

			expect(logInnblikkEvent).toHaveBeenCalledWith('test-event', {}, 'test-app', {
				decoratorModulerAnalyticsEntryPoint: analyticsEntryPoint,
			});
		}
	);

	it('rejects app events without an explicit origin', async () => {
		initAnalytics(auth);

		await expect(
			window.dekoratorenAnalytics({
				eventName: 'test-event',
			} as any)
		).rejects.toContain('Parameter "origin"');
	});

	it('ignores invalid analytics entry point without dropping the app event', async () => {
		initAnalytics(auth);

		await window.dekoratorenAnalytics({
			origin: 'test-app',
			eventName: 'test-event',
			decoratorModulerAnalyticsEntryPoint: 'invalid',
		} as any);

		expect(logInnblikkEvent).toHaveBeenCalledWith('test-event', {}, 'test-app', undefined);
	});

	it('forwards eventName and extra parameters from click listeners to createInnblikkEvent', () => {
		document.body.innerHTML = '<a href="https://www.nav.no/target">Treff</a>';
		const anchor = document.querySelector('a')!;
		const clickListener = analyticsClickListener(() => ({
			eventName: 'resultat-klikk',
			treffnr: 2,
		}));
		anchor.addEventListener('click', clickListener);
		anchor.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		expect(createInnblikkEvent).toHaveBeenCalledWith(
			expect.objectContaining({
				eventName: 'resultat-klikk',
				treffnr: 2,
				context: 'privatperson',
				pageType: 'article',
				pageTheme: 'theme',
				destinasjon: 'https://www.nav.no/target',
			})
		);
	});
});
