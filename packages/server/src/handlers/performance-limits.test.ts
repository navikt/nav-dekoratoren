import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { register } from 'prom-client';
import type { PerformanceReport } from 'decorator-shared/performance';
import { logger } from '../lib/logger';

/**
 * The limits are per pod, so they live in module state. Each test gets a fresh module and an empty
 * registry, which is why these aren't in performance-handler.test.ts.
 */
const PAGE_LOADS = 'nav_dekoratoren_performance_page_loads_total';
const RATINGS = 'nav_dekoratoren_performance_timing_ratings_total';

const MAX_APPS = 500;
const MAX_PAGE_LOAD_SERIES = 3000;

const report = (overrides: Partial<PerformanceReport> = {}): PerformanceReport => ({
	v: 'some-version',
	entry: 'ssr',
	faro: 'none',
	...overrides,
});

const seriesOf = async (name: string) => (await register.getSingleMetric(name)!.get()).values;

const countFor = async (name: string, app: string) =>
	(await seriesOf(name))
		.filter((series) => series.labels.consumer_app === app)
		.reduce((sum, series) => sum + series.value, 0);

let recordPerformanceReport: typeof import('./performance-handler').recordPerformanceReport;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
	vi.resetModules();
	register.clear();
	warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
	({ recordPerformanceReport } = await import('./performance-handler'));
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('the limit on apps', () => {
	test('counts apps past the limit as "other", and keeps counting the ones it knows', async () => {
		for (let i = 0; i < MAX_APPS; i++) {
			recordPerformanceReport(report({ teamName: `app-${i}.team` }));
		}
		expect(warn).not.toHaveBeenCalled();

		recordPerformanceReport(report({ teamName: 'one-too-many.team', ttfb: 100 }));
		recordPerformanceReport(report({ teamName: 'two-too-many.team', ttfb: 100 }));
		recordPerformanceReport(report({ teamName: 'app-0.team', ttfb: 100 }));

		expect(await countFor(PAGE_LOADS, 'one-too-many')).toBe(0);
		expect(await countFor(PAGE_LOADS, 'other')).toBe(2);
		expect(await countFor(PAGE_LOADS, 'app-0')).toBe(2);
		expect(await countFor(RATINGS, 'other')).toBe(2);
		expect(await countFor(RATINGS, 'app-0')).toBe(1);
		expect((await seriesOf(PAGE_LOADS)).filter((series) => series.labels.consumer_app === 'other')).toEqual([
			{
				value: 2,
				labels: expect.objectContaining({ consumer_team: 'other', consumer_app: 'other', source: 'teamname' }),
			},
		]);
	});

	test('warns once', () => {
		for (let i = 0; i < MAX_APPS + 10; i++) {
			recordPerformanceReport(report({ teamName: `app-${i}.team` }));
		}

		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining(`limit of ${MAX_APPS} apps`));
	});
});

describe('the limit on page load series', () => {
	// One app that claims a new moduler version on every page load
	const version = (i: number) => `${Math.floor(i / 1000)}.${i % 1000}.0`;

	test('stops making new series, and counts the rest together', async () => {
		for (let i = 0; i < MAX_PAGE_LOAD_SERIES + 25; i++) {
			recordPerformanceReport(report({ teamName: 'app.team', moduler: version(i) }));
		}

		const series = await seriesOf(PAGE_LOADS);

		expect(series).toHaveLength(MAX_PAGE_LOAD_SERIES + 1);
		expect(series.filter((it) => it.labels.consumer_app === 'other')).toEqual([
			{
				value: 25,
				labels: {
					consumer_team: 'other',
					consumer_app: 'other',
					source: 'teamname',
					entry: 'ssr',
					moduler: 'other',
					faro: 'none',
					client: 'other',
				},
			},
		]);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining(`limit of ${MAX_PAGE_LOAD_SERIES} page load series`));
	});

	test('a series it already has keeps counting', async () => {
		for (let i = 0; i < MAX_PAGE_LOAD_SERIES + 1; i++) {
			recordPerformanceReport(report({ teamName: 'app.team', moduler: version(i) }));
		}

		recordPerformanceReport(report({ teamName: 'app.team', moduler: version(0) }));

		const first = (await seriesOf(PAGE_LOADS)).find((it) => it.labels.moduler === version(0));
		expect(first?.value).toBe(2);
	});
});
