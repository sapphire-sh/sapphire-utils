import { parseRetryAfterMs } from './http.js';
import { retry } from './retry.js';

const MAX_ATTEMPTS = 3;
const FALLBACK_RETRY_DELAY_MS = 2048;
const TIMEOUT_MS = 4096;

export interface SlackWebhookObserver {
	onResponse: (status: number) => void;
	onRetry: (attempt: number, delayMs: number) => void;
}

class SlackWebhookError extends Error {
	public constructor(
		public readonly status: number,
		public readonly retryAfterMs?: number,
	) {
		super(`Slack webhook failed: HTTP ${status}`);
	}
}

// Writes no log of its own: a logger sink that forwards to Slack would turn each line into another message.
export const postSlackWebhook = async (url: string, text: string, observer?: SlackWebhookObserver): Promise<void> =>
	retry(
		async () => {
			const resp = await fetch(url, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({ text }),
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});
			observer?.onResponse(resp.status);
			if (!resp.ok) {
				throw new SlackWebhookError(resp.status, parseRetryAfterMs(resp));
			}
		},
		{
			maxAttempts: MAX_ATTEMPTS,
			jitterMs: 0,
			isRetryable: (error) => error instanceof SlackWebhookError && error.status === 429,
			delayMs: (error) =>
				(error instanceof SlackWebhookError ? error.retryAfterMs : undefined) ?? FALLBACK_RETRY_DELAY_MS,
			onRetry: (_error, attempt, delayMs) => observer?.onRetry(attempt, delayMs),
		},
	);
