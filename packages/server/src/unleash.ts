import { Unleash, initialize } from 'unleash-client';
import { PERFORMANCE_FEATURE } from 'decorator-shared/performance';
import type { Features } from 'decorator-shared/types';
import { env } from './env/server';
import { logger } from './lib/logger';
import { isLocalhost } from './urls';

// Unleash is only asked in the clusters. Development and local production builds (e2e) use the defaults.
const usesUnleash = env.NODE_ENV === 'production' && !isLocalhost();

let unleash: Unleash;
if (usesUnleash) {
	if (env.UNLEASH_SERVER_API_URL && env.UNLEASH_SERVER_API_TOKEN) {
		unleash = initialize({
			url: `${env.UNLEASH_SERVER_API_URL}/api/`,
			appName: 'nav-dekoratoren',
			customHeaders: { Authorization: env.UNLEASH_SERVER_API_TOKEN },
		});
	} else {
		logger.warn('Unleash is disabled: missing API URL or token. Using default feature flags.');
	}
}

const defaultFeatures = {
	'dekoratoren.skjermdeling': true,
	'dekoratoren.chatbotscript': true,
	'dekoratoren.umami': true,
	// The performance report's toggle is its off switch, so it must not come on by itself: in the
	// clusters it stays off until Unleash has answered that it's on. Locally there is no Unleash, and it's on.
	[PERFORMANCE_FEATURE]: !usesUnleash,
} satisfies Features;

// TODO: Features should be loaded on the client to avoid caching.
export const getFeatures = (): Features => {
	if (unleash?.isSynchronized()) {
		return {
			'dekoratoren.skjermdeling': unleash.isEnabled('dekoratoren.skjermdeling'),
			'dekoratoren.chatbotscript': unleash.isEnabled('dekoratoren.chatbotscript'),
			'dekoratoren.umami': unleash.isEnabled('dekoratoren.umami'),
			[PERFORMANCE_FEATURE]: unleash.isEnabled(PERFORMANCE_FEATURE),
		};
	}

	return defaultFeatures;
};
