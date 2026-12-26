import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSerialLimiter } from './serialLimiter';
import { sleep } from './sleep';

describe('createSerialLimiter', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('starts the next task only after the previous one settles', async () => {
		const limiter = createSerialLimiter(0);
		const events: string[] = [];
		const gate = Promise.withResolvers<void>();

		const first = limiter(async () => {
			events.push('first:start');
			await gate.promise;
			events.push('first:end');
		});
		const second = limiter(async () => {
			events.push('second:start');
		});

		await vi.advanceTimersByTimeAsync(0);
		expect(events).toEqual(['first:start']);

		gate.resolve();
		await vi.advanceTimersByTimeAsync(0);
		expect(events).toEqual(['first:start', 'first:end', 'second:start']);

		await first;
		await second;
	});

	it('waits out the minimum interval before starting the next task', async () => {
		const limiter = createSerialLimiter(1000);
		const events: string[] = [];

		const first = limiter(async () => {
			events.push('first');
		});
		const second = limiter(async () => {
			events.push('second');
		});

		await vi.advanceTimersByTimeAsync(0);
		expect(events).toEqual(['first']);

		await vi.advanceTimersByTimeAsync(999);
		expect(events).toEqual(['first']);

		await vi.advanceTimersByTimeAsync(1);
		expect(events).toEqual(['first', 'second']);

		await first;
		await second;
	});

	it('does not wait when the minimum interval has already elapsed', async () => {
		const limiter = createSerialLimiter(1000);
		const events: string[] = [];

		const first = limiter(async () => {
			events.push('first');
			await sleep(1000);
		});
		await vi.advanceTimersByTimeAsync(1000);
		await first;

		const second = limiter(async () => {
			events.push('second');
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(events).toEqual(['first', 'second']);

		await second;
	});

	it('starts a task within the call once the interval has passed since the last start of its key', async () => {
		const limiter = createSerialLimiter(1000);
		const events: string[] = [];
		const record = (event: string) => async () => {
			events.push(event);
		};

		await limiter(record('expired:first'), 'expired');
		await vi.advanceTimersByTimeAsync(500);
		await limiter(record('recent:first'), 'recent');
		await vi.advanceTimersByTimeAsync(500);

		const expired = limiter(record('expired:second'), 'expired');
		const recent = limiter(record('recent:second'), 'recent');
		expect(events).toEqual(['expired:first', 'recent:first', 'expired:second']);

		await vi.advanceTimersByTimeAsync(499);
		expect(events).toEqual(['expired:first', 'recent:first', 'expired:second']);

		await vi.advanceTimersByTimeAsync(1);
		expect(events).toEqual(['expired:first', 'recent:first', 'expired:second', 'recent:second']);

		await expired;
		await recent;
	});

	it('starts a task within the call when the previous one outlasted the interval', async () => {
		const limiter = createSerialLimiter(1000);
		const events: string[] = [];

		const first = limiter(async () => {
			events.push('first');
			await sleep(2000);
		});
		await vi.advanceTimersByTimeAsync(2000);
		await first;

		const second = limiter(async () => {
			events.push('second');
		});
		expect(events).toEqual(['first', 'second']);

		await second;
	});

	it('makes a task wait for one that is still running after the interval has passed', async () => {
		const limiter = createSerialLimiter(1000);
		const events: string[] = [];

		await limiter(async () => {
			events.push('first');
		});
		await vi.advanceTimersByTimeAsync(500);
		const second = limiter(async () => {
			events.push('second:start');
			await sleep(5000);
			events.push('second:end');
		});
		await vi.advanceTimersByTimeAsync(3000);

		const third = limiter(async () => {
			events.push('third');
		});
		await vi.advanceTimersByTimeAsync(2499);
		expect(events).toEqual(['first', 'second:start']);

		await vi.advanceTimersByTimeAsync(1);
		expect(events).toEqual(['first', 'second:start', 'second:end', 'third']);

		await second;
		await third;
	});

	it('finishes a call nested before the first await of a task that starts after the interval has passed', async () => {
		const limiter = createSerialLimiter(1000);
		const events: string[] = [];

		await limiter(async () => {
			events.push('first');
		});
		await vi.advanceTimersByTimeAsync(1000);

		void limiter(async () => {
			events.push('outer:start');
			await limiter(async () => {
				events.push('inner');
			});
			events.push('outer:end');
		});
		await vi.advanceTimersByTimeAsync(1000);

		expect(events).toEqual(['first', 'outer:start', 'inner', 'outer:end']);
	});

	it('leaves no timer that keeps the process running after a task ends', async () => {
		vi.useRealTimers();
		const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
		const limiter = createSerialLimiter(1000);

		await limiter(async () => 'value');
		await new Promise((resolve) => setImmediate(resolve));

		const timers = setTimeoutSpy.mock.results.map(({ value }) => value);
		setTimeoutSpy.mockRestore();
		expect(timers.map((timer) => timer.hasRef())).toEqual([false]);
	});

	it('runs the next task after the previous one fails', async () => {
		const limiter = createSerialLimiter(0);
		const events: string[] = [];

		const failing = limiter(async () => {
			events.push('failing');
			throw new Error('boom');
		});
		const next = limiter(async () => {
			events.push('next');
		});

		await expect(failing).rejects.toThrow('boom');
		await vi.advanceTimersByTimeAsync(0);
		await next;

		expect(events).toEqual(['failing', 'next']);
	});

	it('runs tasks with different keys without waiting for each other', async () => {
		const limiter = createSerialLimiter(1000);
		const events: string[] = [];

		const first = limiter(async () => {
			events.push('first');
		}, 'first');
		const second = limiter(async () => {
			events.push('second');
		}, 'second');

		await vi.advanceTimersByTimeAsync(0);
		expect(events).toEqual(['first', 'second']);

		await first;
		await second;
	});

	it('returns the task result', async () => {
		const limiter = createSerialLimiter(0);

		const result = limiter(async () => 'value');
		await vi.advanceTimersByTimeAsync(0);

		await expect(result).resolves.toBe('value');
	});

	it('releases the last task result once the caller drops it', async () => {
		vi.useRealTimers();
		setFlagsFromString('--expose-gc');
		const collectGarbage: () => void = runInNewContext('gc');
		// The limiter drops the promise it stores once the interval has passed, so the interval outlasts the collection.
		const limiter = createSerialLimiter(256);
		const createResultReference = async () => new WeakRef(await limiter(async () => ({ name: 'result' })));

		const reference = await createResultReference();
		// A WeakRef keeps its target alive until the job that created it ends.
		await new Promise((resolve) => setImmediate(resolve));
		collectGarbage();

		expect(reference.deref()).toBeUndefined();
		// Using the limiter here keeps it, and the promise it stores, alive through the collection.
		await expect(limiter(async () => 'next')).resolves.toBe('next');
	});
});
