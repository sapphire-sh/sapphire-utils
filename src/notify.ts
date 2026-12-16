import { logger } from './logger.js';
import { postSlackWebhook } from './slackWebhook.js';

const MATTERMOST_TIMEOUT_MS = 4096;

export const notifySlack = async (url: string, text: string): Promise<void> => {
	logger.debug('[notifySlack] posting to webhook', { textLength: text.length });
	await postSlackWebhook(url, text, {
		onResponse: (status) => logger.debug('[notifySlack] response received', { status }),
		onRetry: (attempt, delayMs) => logger.debug('[notifySlack] rate limited, retrying', { attempt, delayMs }),
	});
};

export const pingHealthchecks = async (url: string, timeoutMs = 4096): Promise<void> => {
	try {
		const resp = await fetch(url, {
			method: 'GET',
			signal: AbortSignal.timeout(timeoutMs),
		});
		if (!resp.ok) {
			logger.warn('[pingHealthchecks] ping failed', { status: resp.status });
		}
	} catch (error) {
		logger.warn('[pingHealthchecks] ping threw', error instanceof Error ? error : { error: String(error) });
	}
};

export const notifyMattermost = async (
	baseUrl: string,
	token: string,
	channelId: string,
	message: string,
): Promise<void> => {
	logger.debug('[notifyMattermost] posting to channel', { channelId, messageLength: message.length });
	const resp = await fetch(`${baseUrl}/api/v4/posts`, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${token}`,
			'Content-Type': 'application/json',
		},
		body: JSON.stringify({ channel_id: channelId, message }),
		signal: AbortSignal.timeout(MATTERMOST_TIMEOUT_MS),
	});
	logger.debug('[notifyMattermost] response received', { status: resp.status });
	if (!resp.ok) {
		throw new Error(`Mattermost post failed: HTTP ${resp.status}`);
	}
};
