import { ResponseError, cancelBody, parseRetryAfterMs } from './http.js';
import { retry } from './retry.js';

const MAX_ATTEMPTS = 3;
const FALLBACK_RETRY_DELAY_MS = 2048;
export const NOTIFY_TIMEOUT_MS = 4096;

export interface SlackWebhookObserver {
	onResponse: (status: number) => void;
	onRetry: (attempt: number, delayMs: number) => void;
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
				signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
			});
			await cancelBody(resp);
			observer?.onResponse(resp.status);
			if (!resp.ok) {
				throw new ResponseError(`Slack webhook failed: HTTP ${resp.status}`, resp.status, parseRetryAfterMs(resp));
			}
		},
		{
			maxAttempts: MAX_ATTEMPTS,
			jitterMs: 0,
			isRetryable: (error) => error instanceof ResponseError && error.status === 429,
			delayMs: (error) => (error instanceof ResponseError ? error.retryAfterMs : undefined) ?? FALLBACK_RETRY_DELAY_MS,
			onRetry: (_error, attempt, delayMs) => observer?.onRetry(attempt, delayMs),
		},
	);
