import { afterEach, describe, expect, it, vi } from 'vitest';

const cssLink = {
	tag: 'link',
	attribs: { rel: 'stylesheet', href: 'http://localhost:8089/public/assets/main-hash.css' },
};

async function loadHead(nodeEnv: 'development' | 'production') {
	vi.resetModules();
	vi.doMock('./env/server', () => ({ env: { NODE_ENV: nodeEnv, CDN_URL: 'http://localhost:8089/public' } }));
	vi.doMock('./views/styles', () => ({ cssLink }));
	return import('./head');
}

afterEach(() => {
	vi.doUnmock('./env/server');
	vi.doUnmock('./views/styles');
	vi.resetModules();
});

describe('head assets', () => {
	it('does not link the production stylesheet in development', async () => {
		const { headAssets, HeadAssetsTemplate } = await loadHead('development');

		expect(headAssets).not.toContainEqual(cssLink);
		expect(HeadAssetsTemplate().render()).not.toContain(cssLink.attribs.href);
		expect(HeadAssetsTemplate().render()).toContain('favicon.svg');
	});

	it('links the built stylesheet in production', async () => {
		const { headAssets, HeadAssetsTemplate } = await loadHead('production');

		expect(headAssets).toContainEqual(cssLink);
		expect(HeadAssetsTemplate().render()).toContain(cssLink.attribs.href);
	});
});
