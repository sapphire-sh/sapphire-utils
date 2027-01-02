import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from '../test/helpers';
import { logger } from './logger';
import { chunkLines, createSlackLogBatcher } from './slackLogBatcher';
import { postSlackWebhook } from './slackWebhook';

vi.mock('./slackWebhook.js', () => ({
	postSlackWebhook: vi.fn().mockResolvedValue(undefined),
}));

const webhookUrl = 'https://example.com/webhook';

describe('chunkLines', () => {
	it('returns no chunks for an empty input', () => {
		expect(chunkLines([], 16)).toEqual([]);
	});

	it('joins lines that fit into a single chunk', () => {
		expect(chunkLines(['ab', 'cd'], 16)).toEqual(['ab\ncd']);
	});

	it('keeps a line that exceeds the limit on its own as one chunk', () => {
		expect(chunkLines(['abcdefgh', 'ij'], 4)).toEqual(['abcdefgh', 'ij']);
	});

	it('fills a chunk up to exactly the limit', () => {
		expect(chunkLines(['ab', 'cd'], 5)).toEqual(['ab\ncd']);
	});

	it('starts a new chunk when one more line would exceed the limit', () => {
		expect(chunkLines(['ab', 'cd'], 4)).toEqual(['ab', 'cd']);
	});

	it('keeps empty lines', () => {
		expect(chunkLines(['', 'ab'], 16)).toEqual(['\nab']);
	});
});

describe('createSlackLogBatcher', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		silenceConsole();
		vi.mocked(postSlackWebhook).mockResolvedValue(undefined);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('sends the queued lines once the flush interval elapses', async () => {
		const batcher = createSlackLogBatcher({ webhookUrl, flushIntervalMs: 1000 });

		batcher.enqueue('first');
		batcher.enqueue('second');
		expect(postSlackWebhook).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(1000);

		expect(postSlackWebhook).toHaveBeenCalledTimes(1);
		expect(postSlackWebhook).toHaveBeenCalledWith(webhookUrl, 'first\nsecond');
	});

	it('sends one message per chunk in order', async () => {
		const batcher = createSlackLogBatcher({ webhookUrl, flushIntervalMs: 1000, maxChunkLength: 4 });

		batcher.enqueue('ab');
		batcher.enqueue('cd');
		await vi.advanceTimersByTimeAsync(1000);

		expect(vi.mocked(postSlackWebhook).mock.calls).toEqual([
			[webhookUrl, 'ab'],
			[webhookUrl, 'cd'],
		]);
	});

	it('does not send again when the interval elapses with an empty queue', async () => {
		const batcher = createSlackLogBatcher({ webhookUrl, flushIntervalMs: 1000 });

		batcher.enqueue('first');
		await vi.advanceTimersByTimeAsync(1000);
		await vi.advanceTimersByTimeAsync(1000);

		expect(postSlackWebhook).toHaveBeenCalledTimes(1);
	});

	it('cancels the scheduled timer when flush is called', async () => {
		const batcher = createSlackLogBatcher({ webhookUrl, flushIntervalMs: 1000 });

		batcher.enqueue('first');
		await batcher.flush();
		expect(postSlackWebhook).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(500);
		batcher.enqueue('second');

		// The cancelled timer would have fired here had flush left it scheduled
		await vi.advanceTimersByTimeAsync(500);
		expect(postSlackWebhook).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(500);
		expect(postSlackWebhook).toHaveBeenCalledTimes(2);
		expect(postSlackWebhook).toHaveBeenLastCalledWith(webhookUrl, 'second');
	});

	it('sends nothing when flush runs with an empty queue', async () => {
		const batcher = createSlackLogBatcher({ webhookUrl });

		await batcher.flush();

		expect(postSlackWebhook).not.toHaveBeenCalled();
	});

	it('does not queue its own failure when a logger sink feeds it', async () => {
		vi.mocked(postSlackWebhook).mockRejectedValueOnce(new Error('webhook down'));
		const batcher = createSlackLogBatcher({ webhookUrl, flushIntervalMs: 1000 });
		const removeSink = logger.addSink((entry) => batcher.enqueue(entry.message));

		batcher.enqueue('first');
		await vi.advanceTimersByTimeAsync(5000);
		removeSink();

		expect(vi.mocked(postSlackWebhook).mock.calls).toEqual([[webhookUrl, 'first']]);
	});

	it('keeps flush pending until a send already in progress finishes', async () => {
		const { promise, resolve } = Promise.withResolvers<undefined>();
		vi.mocked(postSlackWebhook).mockReturnValueOnce(promise);
		const batcher = createSlackLogBatcher({ webhookUrl, flushIntervalMs: 1000 });
		const onFlushed = vi.fn();

		batcher.enqueue('first');
		await vi.advanceTimersByTimeAsync(1000);
		const flushing = (async () => {
			await batcher.flush();
			onFlushed();
		})();
		await vi.advanceTimersByTimeAsync(0);
		expect(onFlushed).not.toHaveBeenCalled();

		resolve(undefined);
		await flushing;
		expect(onFlushed).toHaveBeenCalledTimes(1);
	});

	it('sends lines queued during a send only after that send finishes', async () => {
		const { promise, resolve } = Promise.withResolvers<undefined>();
		vi.mocked(postSlackWebhook).mockReturnValueOnce(promise);
		const batcher = createSlackLogBatcher({ webhookUrl, flushIntervalMs: 1000 });

		batcher.enqueue('first');
		await vi.advanceTimersByTimeAsync(1000);
		batcher.enqueue('second');
		await vi.advanceTimersByTimeAsync(1000);
		expect(vi.mocked(postSlackWebhook).mock.calls).toEqual([[webhookUrl, 'first']]);

		resolve(undefined);
		await vi.advanceTimersByTimeAsync(0);
		expect(vi.mocked(postSlackWebhook).mock.calls).toEqual([
			[webhookUrl, 'first'],
			[webhookUrl, 'second'],
		]);
	});

	it('sends lines from several flushes during a send as one message', async () => {
		const { promise, resolve } = Promise.withResolvers<undefined>();
		vi.mocked(postSlackWebhook).mockReturnValueOnce(promise);
		const batcher = createSlackLogBatcher({ webhookUrl, flushIntervalMs: 1000 });

		batcher.enqueue('first');
		await vi.advanceTimersByTimeAsync(1000);
		for (const line of ['second', 'third', 'fourth']) {
			batcher.enqueue(line);
			await vi.advanceTimersByTimeAsync(1000);
		}
		expect(vi.mocked(postSlackWebhook).mock.calls).toEqual([[webhookUrl, 'first']]);

		resolve(undefined);
		await vi.advanceTimersByTimeAsync(5000);
		expect(vi.mocked(postSlackWebhook).mock.calls).toEqual([
			[webhookUrl, 'first'],
			[webhookUrl, 'second\nthird\nfourth'],
		]);
	});

	it('splits lines from several flushes during a send by the chunk limit', async () => {
		const { promise, resolve } = Promise.withResolvers<undefined>();
		vi.mocked(postSlackWebhook).mockReturnValueOnce(promise);
		const batcher = createSlackLogBatcher({ webhookUrl, flushIntervalMs: 1000, maxChunkLength: 5 });

		batcher.enqueue('first');
		await vi.advanceTimersByTimeAsync(1000);
		for (const line of ['ab', 'cd', 'ef']) {
			batcher.enqueue(line);
			await vi.advanceTimersByTimeAsync(1000);
		}

		resolve(undefined);
		await vi.advanceTimersByTimeAsync(5000);
		expect(vi.mocked(postSlackWebhook).mock.calls).toEqual([
			[webhookUrl, 'first'],
			[webhookUrl, 'ab\ncd'],
			[webhookUrl, 'ef'],
		]);
	});

	it('keeps every waiting flush pending until the message with its lines is sent', async () => {
		const first = Promise.withResolvers<undefined>();
		const second = Promise.withResolvers<undefined>();
		vi.mocked(postSlackWebhook).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
		const batcher = createSlackLogBatcher({ webhookUrl, flushIntervalMs: 1000 });
		const onFlushed = vi.fn();
		const flushLine = async (line: string) => {
			batcher.enqueue(line);
			await batcher.flush();
			onFlushed(line);
		};

		const flushing = Promise.all(['first', 'second', 'third'].map(flushLine));
		await vi.advanceTimersByTimeAsync(0);
		expect(vi.mocked(postSlackWebhook).mock.calls).toEqual([[webhookUrl, 'first\nsecond\nthird']]);
		expect(onFlushed).not.toHaveBeenCalled();

		const waiting = Promise.all(['fourth', 'fifth'].map(flushLine));
		first.resolve(undefined);
		await flushing;
		await vi.advanceTimersByTimeAsync(0);
		expect(vi.mocked(postSlackWebhook)).toHaveBeenLastCalledWith(webhookUrl, 'fourth\nfifth');
		expect(onFlushed.mock.calls).toEqual([['first'], ['second'], ['third']]);

		second.resolve(undefined);
		await waiting;
		expect(onFlushed.mock.calls).toEqual([['first'], ['second'], ['third'], ['fourth'], ['fifth']]);
		expect(postSlackWebhook).toHaveBeenCalledTimes(2);
	});

	it('waits a full interval for a line queued after a waiting flush took the earlier lines', async () => {
		const { promise, resolve } = Promise.withResolvers<undefined>();
		vi.mocked(postSlackWebhook).mockReturnValueOnce(promise);
		const batcher = createSlackLogBatcher({ webhookUrl, flushIntervalMs: 1000 });

		batcher.enqueue('first');
		await vi.advanceTimersByTimeAsync(1000);
		const flushing = batcher.flush();
		batcher.enqueue('second');
		await vi.advanceTimersByTimeAsync(500);
		resolve(undefined);
		await flushing;
		expect(postSlackWebhook).toHaveBeenLastCalledWith(webhookUrl, 'second');

		batcher.enqueue('third');
		await vi.advanceTimersByTimeAsync(999);
		expect(postSlackWebhook).toHaveBeenCalledTimes(2);

		await vi.advanceTimersByTimeAsync(1);
		expect(postSlackWebhook).toHaveBeenLastCalledWith(webhookUrl, 'third');
	});

	it('writes the failure to the console instead of throwing when a send fails', async () => {
		const error = new Error('webhook down');
		vi.mocked(postSlackWebhook).mockRejectedValueOnce(error);
		const batcher = createSlackLogBatcher({ webhookUrl, flushIntervalMs: 1000, maxChunkLength: 4 });

		batcher.enqueue('ab');
		batcher.enqueue('cd');

		await expect(batcher.flush()).resolves.toBeUndefined();

		expect(console.error).toHaveBeenCalledTimes(1);
		expect(console.error).toHaveBeenCalledWith(expect.any(String), error);
		// the remaining chunk is still sent after the failure
		expect(postSlackWebhook).toHaveBeenCalledTimes(2);
	});
});
