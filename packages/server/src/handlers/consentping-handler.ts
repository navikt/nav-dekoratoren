import { logger } from '../lib/logger';
import { Consent } from 'decorator-shared/types';
import { Handler } from 'hono';

export const consentpingHandler: Handler = async ({ req, json }) => {
	const body = await req.json();

	if (!body?.consentObject) {
		return json({
			result: 'error',
			message: 'Missing consentObject in request body',
		});
	}

	const { consentObject } = body as { consentObject: Consent };

	const innblikkEvent = {
		type: 'event',
		payload: {
			name: 'cookiebanner',
			hostname: 'www.nav.no',
			url: '/',
			referrer: 'https://www.nav.no',
			website: process.env.INNBLIKK_WEBSITE_ID,
			data: {
				consentObject,
			},
		},
	};

	const innblikkEndpoint = `${process.env.INNBLIKK_PROXY_HOST}/api/send`;

	try {
		const innblikkResponse = await fetch(innblikkEndpoint, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'User-Agent':
					'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
			},
			body: JSON.stringify(innblikkEvent),
		});
		if (!innblikkResponse.ok) {
			logger.error('consentping: Failed to send consentping:', {
				status: innblikkResponse.status,
				statusText: innblikkResponse.statusText,
			});
		} else {
			const innblikkResponseData = await innblikkResponse.text();
			logger.info(`consentping: Successfully sent consentping to Innblikk: ${innblikkResponseData}`);
		}
	} catch (error) {
		logger.error('consentping: Failed to send consentping:', error);
		return json({});
	}

	return json({});
};
