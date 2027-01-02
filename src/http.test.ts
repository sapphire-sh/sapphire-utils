import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOpenResponse } from '../test/helpers';
import { HttpError, fetchJson, fetchWithRetry } from './http';

const url = 'https://example.test/resource';
const fastOptions = { baseDelayMs: 1, jitterMs: 0 };

const mockFetch = () => vi.spyOn(globalThis, 'fetch');

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('fetchWithRetry', () => {
	it('returns the response without retrying when it is ok', async () => {
		const fetchMock = mockFetch().mockResolvedValue(new Response('body', { status: 200 }));

		const response = await fetchWithRetry(url, undefined, fastOptions);

		expect(response.status).toBe(200);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('retries on 429 and returns the eventual response', async () => {
		const fetchMock = mockFetch()
			.mockResolvedValueOnce(new Response(null, { status: 429, statusText: 'Too Many Requests' }))
			.mockResolvedValue(new Response('body', { status: 200 }));

		const response = await fetchWithRetry(url, undefined, fastOptions);

		expect(response.status).toBe(200);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('retries on 500 and returns the eventual response', async () => {
		const fetchMock = mockFetch()
			.mockResolvedValueOnce(new Response(null, { status: 500, statusText: 'Internal Server Error' }))
			.mockResolvedValue(new Response('body', { status: 200 }));

		const response = await fetchWithRetry(url, undefined, fastOptions);

		expect(response.status).toBe(200);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('throws an HttpError without retrying on 404', async () => {
		const fetchMock = mockFetch().mockResolvedValue(new Response(null, { status: 404, statusText: 'Not Found' }));

		await expect(fetchWithRetry(url, undefined, fastOptions)).rejects.toThrow(HttpError);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('throws the HttpError once the retries are exhausted', async () => {
		const fetchMock = mockFetch().mockResolvedValue(
			new Response(null, { status: 503, statusText: 'Service Unavailable' }),
		);

		await expect(fetchWithRetry(url, undefined, { ...fastOptions, maxRetries: 2 })).rejects.toThrow('HTTP 503');
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});

	it('waits the Retry-After header instead of the exponential backoff', async () => {
		const fetchMock = mockFetch()
			.mockResolvedValueOnce(
				new Response(null, {
					status: 429,
					statusText: 'Too Many Requests',
					headers: { 'retry-after': '2' },
				}),
			)
			.mockResolvedValue(new Response('body', { status: 200 }));
		vi.useFakeTimers();

		const promise = fetchWithRetry(url, undefined, { baseDelayMs: 60000, jitterMs: 0 });

		await vi.advanceTimersByTimeAsync(1999);
		expect(fetchMock).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(1);
		await expect(promise).resolves.toMatchObject({ status: 200 });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('cancels the body of every failed response and leaves the returned one readable', async () => {
		const onCancel = vi.fn();
		mockFetch()
			.mockResolvedValueOnce(createOpenResponse(onCancel, { status: 500 }))
			.mockResolvedValueOnce(createOpenResponse(onCancel, { status: 429 }))
			.mockResolvedValue(new Response('body', { status: 200 }));

		const response = await fetchWithRetry(url, undefined, fastOptions);

		expect(onCancel).toHaveBeenCalledTimes(2);
		await expect(response.text()).resolves.toBe('body');
	});

	it('throws the HttpError when cancelling the body fails', async () => {
		const onCancel = vi.fn(() => {
			throw new Error('cancel failed');
		});
		mockFetch().mockResolvedValue(createOpenResponse(onCancel, { status: 404, statusText: 'Not Found' }));

		await expect(fetchWithRetry(url, undefined, fastOptions)).rejects.toThrow(new HttpError(404, 'Not Found'));
		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	it('waits the default delay and jitter of retry when no delay option is given', async () => {
		const fetchMock = mockFetch()
			.mockResolvedValueOnce(new Response(null, { status: 500 }))
			.mockResolvedValue(new Response('body', { status: 200 }));
		vi.spyOn(Math, 'random').mockReturnValue(0.5);
		vi.useFakeTimers();

		const promise = fetchWithRetry(url);

		await vi.advanceTimersByTimeAsync(1024 + 256 - 1);
		expect(fetchMock).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(1);
		await expect(promise).resolves.toMatchObject({ status: 200 });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it.each([
		['is a date', 'Wed, 21 Oct 2026 07:28:00 GMT'],
		['is empty', ''],
	])('waits the exponential backoff when the Retry-After header %s', async (_description, retryAfter) => {
		const fetchMock = mockFetch()
			.mockResolvedValueOnce(
				new Response(null, {
					status: 429,
					statusText: 'Too Many Requests',
					headers: { 'retry-after': retryAfter },
				}),
			)
			.mockResolvedValue(new Response('body', { status: 200 }));
		vi.useFakeTimers();

		const promise = fetchWithRetry(url, undefined, { baseDelayMs: 1000, jitterMs: 0 });

		await vi.advanceTimersByTimeAsync(999);
		expect(fetchMock).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(1);
		await expect(promise).resolves.toMatchObject({ status: 200 });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});

describe('fetchJson', () => {
	it('parses the response body', async () => {
		mockFetch().mockResolvedValue(Response.json({ name: 'sapphire', count: 2 }));

		await expect(fetchJson(url, undefined, fastOptions)).resolves.toEqual({ name: 'sapphire', count: 2 });
	});

	it('throws an HttpError when the response is not ok', async () => {
		mockFetch().mockResolvedValue(new Response(null, { status: 404, statusText: 'Not Found' }));

		await expect(fetchJson(url, undefined, fastOptions)).rejects.toThrow(HttpError);
	});

	it('throws when the body is not JSON', async () => {
		mockFetch().mockResolvedValue(new Response('not json', { status: 200 }));

		await expect(fetchJson(url, undefined, fastOptions)).rejects.toThrow(SyntaxError);
	});
});
