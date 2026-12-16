import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LogLevel, logger } from './logger';
import { postSlackWebhook } from './slackWebhook';

vi.mock('./sleep.js', () => ({
	sleep: vi.fn().mockResolvedValue(undefined),
}));

const webhookUrl = 'https://example.com/webhook';

describe('postSlackWebhook', () => {
	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn());
		logger.setLevel(LogLevel.DEBUG);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		logger.setLevel(LogLevel.INFO);
	});

	it('passes no entry to a logger sink while retrying at the debug level', async () => {
		vi.mocked(fetch)
			.mockResolvedValueOnce(new Response(null, { status: 429 }))
			.mockResolvedValueOnce(new Response(null, { status: 200 }));
		const sink = vi.fn();
		const removeSink = logger.addSink(sink);

		await postSlackWebhook(webhookUrl, 'hello');
		removeSink();

		expect(fetch).toHaveBeenCalledTimes(2);
		expect(sink).not.toHaveBeenCalled();
	});
});
