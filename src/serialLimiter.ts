import { sleep } from './sleep.js';

export type SerialLimiter = <T>(task: () => Promise<T>, key?: string) => Promise<T>;

const waitUntilSettled = async (run: Promise<unknown>): Promise<void> => {
	await Promise.allSettled([run]);
};

// A task must not await a call to the same limiter with the same key. Unless the task is the first
// for its key and makes the call before its own first await, the inner call waits for the task and
// the task waits for the inner call, so neither finishes.
export const createSerialLimiter = (minIntervalMs: number): SerialLimiter => {
	const tails = new Map<string, Promise<void>>();
	const startedAt = new Map<string, number>();

	return async <T>(task: () => Promise<T>, key = ''): Promise<T> => {
		const previous = tails.get(key);

		const run = (async (): Promise<T> => {
			if (previous !== undefined) {
				await previous;
			}

			const previousStartedAt = startedAt.get(key);
			if (previousStartedAt !== undefined) {
				const remainingMs = minIntervalMs - (Temporal.Now.instant().epochMilliseconds - previousStartedAt);
				if (remainingMs > 0) {
					await sleep(remainingMs);
				}
			}

			startedAt.set(key, Temporal.Now.instant().epochMilliseconds);
			return task();
		})();

		tails.set(key, waitUntilSettled(run));
		return run;
	};
};
