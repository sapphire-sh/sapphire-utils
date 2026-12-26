import { sleep } from './sleep.js';

export type SerialLimiter = <T>(task: () => Promise<T>, key?: string) => Promise<T>;

interface KeyRecord {
	// Tasks that are running or waiting.
	pendingCount: number;
	startedAt?: number;
	tail?: Promise<void>;
}

// A task must not await a call to the same limiter with the same key. Unless the key has no record
// when the task is passed in (it is the first for its key, or the record was removed after the
// interval) and the task makes the call before its own first await, the inner call waits for the
// task and the task waits for the inner call, so neither finishes.
export const createSerialLimiter = (minIntervalMs: number): SerialLimiter => {
	const records = new Map<string, KeyRecord>();

	const getRemainingMs = (startedAt: number) => minIntervalMs - (Temporal.Now.instant().epochMilliseconds - startedAt);

	const removeAfterInterval = (key: string, record: KeyRecord) => {
		const { startedAt } = record;
		const remainingMs = startedAt === undefined ? 0 : getRemainingMs(startedAt);
		if (remainingMs <= 0) {
			records.delete(key);
			return;
		}

		const timer = globalThis.setTimeout(() => {
			if (record.pendingCount === 0 && record.startedAt === startedAt) {
				records.delete(key);
			}
		}, remainingMs);
		// A browser returns a number, which has no unref.
		if (typeof timer === 'object') {
			timer.unref();
		}
	};

	const settle = async (key: string, record: KeyRecord, run: Promise<unknown>): Promise<void> => {
		await Promise.allSettled([run]);
		record.pendingCount -= 1;
		if (record.pendingCount === 0) {
			removeAfterInterval(key, record);
		}
	};

	return async <T>(task: () => Promise<T>, key = ''): Promise<T> => {
		const record: KeyRecord = records.get(key) ?? { pendingCount: 0 };
		records.set(key, record);
		record.pendingCount += 1;
		const { tail: previous } = record;

		const run = (async (): Promise<T> => {
			if (previous !== undefined) {
				await previous;
			}

			if (record.startedAt !== undefined) {
				const remainingMs = getRemainingMs(record.startedAt);
				if (remainingMs > 0) {
					await sleep(remainingMs);
				}
			}

			record.startedAt = Temporal.Now.instant().epochMilliseconds;
			return task();
		})();

		record.tail = settle(key, record, run);
		return run;
	};
};
