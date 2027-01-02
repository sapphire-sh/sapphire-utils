import { retry } from './retry.js';

export class ResponseError extends Error {
	public constructor(
		message: string,
		public readonly status: number,
		public readonly retryAfterMs?: number,
	) {
		super(message);
	}
}

export class HttpError extends ResponseError {
	public constructor(status: number, statusText: string, retryAfterMs?: number) {
		super(`HTTP ${status} ${statusText}`, status, retryAfterMs);
	}
}

export interface FetchRetryOptions {
	maxRetries?: number;
	baseDelayMs?: number;
	jitterMs?: number;
	timeoutMs?: number;
}

export const parseRetryAfterMs = (response: Response): number | undefined => {
	const header = response.headers.get('retry-after');
	if (header === null) {
		return undefined;
	}
	const seconds = Number.parseInt(header, 10);
	return Number.isNaN(seconds) ? undefined : seconds * 1000;
};

// An unread body can hold its connection until it is garbage collected.
export const cancelBody = async (response: Response): Promise<void> => {
	try {
		await response.body?.cancel();
	} catch {
		// The caller reports the response itself, which a failed cancel does not change.
	}
};

export const fetchWithRetry = async (
	url: string,
	init?: RequestInit,
	retryOptions?: FetchRetryOptions,
): Promise<Response> => {
	const { maxRetries = 3, baseDelayMs, jitterMs, timeoutMs = 30000 } = retryOptions ?? {};

	return retry(
		async () => {
			const resp = await fetch(url, {
				signal: AbortSignal.timeout(timeoutMs),
				...init,
			});

			if (resp.ok) {
				return resp;
			}

			await cancelBody(resp);
			throw new HttpError(resp.status, resp.statusText, parseRetryAfterMs(resp));
		},
		{
			maxAttempts: maxRetries + 1,
			baseDelayMs,
			jitterMs,
			isRetryable: (error) => error instanceof HttpError && (error.status === 429 || error.status >= 500),
			delayMs: (error) => (error instanceof HttpError ? error.retryAfterMs : undefined),
		},
	);
};

export const fetchJson = async <T>(url: string, init?: RequestInit, retryOptions?: FetchRetryOptions): Promise<T> => {
	const resp = await fetchWithRetry(url, init, retryOptions);
	const parsed: T = await resp.json();
	return parsed;
};
