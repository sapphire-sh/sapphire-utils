import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from '../test/helpers';
import type { SqliteDatabase, TimedRequest, TimedStatement, TimingSpan } from './timing';
import { createTimingSpanProcessor, formatSlowRequest, observeSqliteStatements, recordStatement } from './timing';

const EPOCH_SECONDS = 1_800_000_000;

const toInstant = (ms: number) => Temporal.Instant.fromEpochMilliseconds(EPOCH_SECONDS * 1000 + ms);

const toHrTime = (ms: number): [number, number] => [EPOCH_SECONDS + Math.floor(ms / 1000), (ms % 1000) * 1_000_000];

const createSpan = (
	startMs: number,
	endMs: number,
	attributes: Record<string, unknown> = { 'next.span_type': 'AppRender.getBodyResult', 'next.route': '/items/[id]' },
	traceId = 'trace',
): TimingSpan => ({
	name: 'span name',
	startTime: toHrTime(startMs),
	endTime: toHrTime(endMs),
	attributes,
	spanContext: () => ({ traceId }),
});

const createComponentTreeSpan = (traceId?: string) =>
	createSpan(0, 1, { 'next.span_type': 'NextNodeServer.createComponentTree' }, traceId);

const createRscRequestSpan = (endMs: number, attributes: Record<string, unknown> = {}, traceId?: string) =>
	createSpan(
		0,
		endMs,
		{
			'next.span_type': 'BaseServer.handleRequest',
			'next.rsc': true,
			'next.route': '/items/[id]',
			'http.status_code': 200,
			...attributes,
		},
		traceId,
	);

const createRequest = (startMs: number, endMs: number): TimedRequest => ({
	kind: 'page render',
	route: '/items/[id]',
	startedAt: toInstant(startMs),
	endedAt: toInstant(endMs),
});

const createStatement = (sql: string, startMs: number, endMs: number): TimedStatement => ({
	sql,
	startedAt: toInstant(startMs),
	endedAt: toInstant(endMs),
});

// Reads the shared list through a request long enough to overlap every statement a case records.
const readStatements = (): TimedStatement[] => {
	const onSlowRequest = vi.fn<(request: TimedRequest, statements: TimedStatement[]) => void>();
	createTimingSpanProcessor({ onSlowRequest }).onEnd(createSpan(0, 1_000_000));
	const [[, statements]] = onSlowRequest.mock.calls;
	return statements;
};

afterEach(() => {
	Reflect.deleteProperty(globalThis, Symbol.for('@sapphire-sh/utils/timing/statements'));
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('createTimingSpanProcessor', () => {
	it.each([
		['AppRender.getBodyResult', 'page render'],
		['AppRouteRouteHandlers.runHandler', 'route handler'],
	])('passes a %s span to onRequest as a %s', (spanType, kind) => {
		const onRequest = vi.fn();
		const onSlowRequest = vi.fn();
		const processor = createTimingSpanProcessor({ onRequest, onSlowRequest });

		processor.onEnd(createSpan(0, 2047, { 'next.span_type': spanType, 'next.route': '/items/[id]' }));

		expect(onRequest.mock.calls).toEqual([
			[{ kind, route: '/items/[id]', startedAt: toInstant(0), endedAt: toInstant(2047) }],
		]);
		expect(onSlowRequest).not.toHaveBeenCalled();
	});

	it.each(['BaseServer.handleRequest', 'ResolveMetadata.generateMetadata', undefined])(
		'ignores a span whose type is %s',
		(spanType) => {
			const onRequest = vi.fn();
			const onSlowRequest = vi.fn();
			const processor = createTimingSpanProcessor({ onRequest, onSlowRequest });

			processor.onEnd(createSpan(0, 5000, { 'next.span_type': spanType, 'next.route': '/ignored' }));
			processor.onEnd(createSpan(0, 5000));

			expect(onRequest.mock.calls).toEqual([[createRequest(0, 5000)]]);
			expect(onSlowRequest.mock.calls).toEqual([[createRequest(0, 5000), []]]);
		},
	);

	it('passes an RSC request that built a component tree once as a page render', () => {
		const onRequest = vi.fn();
		const onSlowRequest = vi.fn();
		const processor = createTimingSpanProcessor({ onRequest, onSlowRequest });

		processor.onEnd(createComponentTreeSpan('fast'));
		processor.onEnd(createComponentTreeSpan('slow'));
		processor.onEnd(createComponentTreeSpan('slow'));
		processor.onEnd(createRscRequestSpan(2047, {}, 'fast'));
		processor.onEnd(createRscRequestSpan(2048, {}, 'slow'));
		processor.onEnd(createRscRequestSpan(5000, {}, 'slow'));

		expect(onRequest.mock.calls).toEqual([[createRequest(0, 2047)], [createRequest(0, 2048)]]);
		expect(onSlowRequest.mock.calls).toEqual([[createRequest(0, 2048), []]]);
	});

	it('ignores an RSC request that built no component tree', () => {
		const onRequest = vi.fn();
		const onSlowRequest = vi.fn();
		const processor = createTimingSpanProcessor({ onRequest, onSlowRequest });

		processor.onEnd(createComponentTreeSpan('built'));
		processor.onEnd(createRscRequestSpan(5000, {}, 'not built'));
		processor.onEnd(createRscRequestSpan(3000, {}, 'built'));

		expect(onRequest.mock.calls).toEqual([[createRequest(0, 3000)]]);
		expect(onSlowRequest.mock.calls).toEqual([[createRequest(0, 3000), []]]);
	});

	it.each([
		['is not an RSC request', { 'next.rsc': false }],
		['ends with a 404', { 'http.status_code': 404 }],
	])('ignores a request that built a component tree and %s', (_reason, attributes) => {
		const onRequest = vi.fn();
		const onSlowRequest = vi.fn();
		const processor = createTimingSpanProcessor({ onRequest, onSlowRequest });

		processor.onEnd(createComponentTreeSpan('ignored'));
		processor.onEnd(createRscRequestSpan(5000, attributes, 'ignored'));
		processor.onEnd(createComponentTreeSpan('passed'));
		processor.onEnd(createRscRequestSpan(3000, {}, 'passed'));

		expect(onRequest.mock.calls).toEqual([[createRequest(0, 3000)]]);
		expect(onSlowRequest.mock.calls).toEqual([[createRequest(0, 3000), []]]);
	});

	it('passes a request with a getBodyResult span once, by that span', () => {
		const onRequest = vi.fn();
		const onSlowRequest = vi.fn();
		const processor = createTimingSpanProcessor({ onRequest, onSlowRequest });

		processor.onEnd(createComponentTreeSpan());
		processor.onEnd(createSpan(0, 3000));
		processor.onEnd(createComponentTreeSpan());
		processor.onEnd(createRscRequestSpan(5000));

		expect(onRequest.mock.calls).toEqual([[createRequest(0, 3000)]]);
		expect(onSlowRequest.mock.calls).toEqual([[createRequest(0, 3000), []]]);
	});

	it('remembers the component trees of the latest 1024 traces', () => {
		const onRequest = vi.fn();
		const processor = createTimingSpanProcessor({ onRequest });

		for (let index = 0; index < 1025; index++) {
			processor.onEnd(createComponentTreeSpan(`trace ${index}`));
		}
		processor.onEnd(createRscRequestSpan(1000, {}, 'trace 0'));
		processor.onEnd(createRscRequestSpan(2000, {}, 'trace 1'));

		expect(onRequest.mock.calls).toEqual([[createRequest(0, 2000)]]);
	});

	it('names the request after the span when the span has no route', () => {
		const onRequest = vi.fn();

		createTimingSpanProcessor({ onRequest }).onEnd(createSpan(0, 1, { 'next.span_type': 'AppRender.getBodyResult' }));

		expect(onRequest.mock.calls).toEqual([[{ ...createRequest(0, 1), route: 'span name' }]]);
	});

	it('passes only the statements that overlap a request of 2048 ms to onSlowRequest', () => {
		const onSlowRequest = vi.fn();
		const before = createStatement('before', 0, 2000);
		const overlappingStart = createStatement('overlapping start', 0, 2001);
		const inside = createStatement('inside', 2500, 3600);
		const overlappingEnd = createStatement('overlapping end', 4047, 6000);
		const after = createStatement('after', 4048, 6000);
		for (const statement of [before, overlappingStart, inside, overlappingEnd, after]) {
			recordStatement(statement);
		}

		createTimingSpanProcessor({ onSlowRequest }).onEnd(createSpan(2000, 4048));

		expect(onSlowRequest.mock.calls).toEqual([[createRequest(2000, 4048), [overlappingStart, inside, overlappingEnd]]]);
	});

	it('takes the slow request threshold from the options', () => {
		const onSlowRequest = vi.fn();
		const processor = createTimingSpanProcessor({ slowRequestMs: 100, onSlowRequest });

		processor.onEnd(createSpan(0, 99));
		processor.onEnd(createSpan(0, 100));

		expect(onSlowRequest.mock.calls).toEqual([[createRequest(0, 100), []]]);
	});

	it('logs a callback that throws or rejects and still calls the next one', async () => {
		silenceConsole();
		const onRequest = vi.fn(() => {
			throw new Error('request callback down');
		});
		const onSlowRequest = vi.fn().mockRejectedValue(new Error('slow request callback down'));
		const processor = createTimingSpanProcessor({ onRequest, onSlowRequest });

		expect(() => processor.onEnd(createSpan(0, 2048))).not.toThrow();
		await vi.waitFor(() => expect(console.error).toHaveBeenCalledTimes(2));

		expect(console.error).toHaveBeenNthCalledWith(
			1,
			expect.stringMatching(/\[timing\] onRequest failed .*"request callback down"/),
		);
		expect(console.error).toHaveBeenNthCalledWith(
			2,
			expect.stringMatching(/\[timing\] onSlowRequest failed .*"slow request callback down"/),
		);
	});

	it('resolves forceFlush and shutdown', async () => {
		const processor = createTimingSpanProcessor({});

		await expect(processor.forceFlush()).resolves.toBeUndefined();
		await expect(processor.shutdown()).resolves.toBeUndefined();
	});
});

describe('recordStatement', () => {
	it('records a statement of 1024 ms and drops a shorter one', () => {
		recordStatement(createStatement('short', 0, 1023));
		recordStatement(createStatement('slow', 0, 1024));

		expect(readStatements()).toEqual([createStatement('slow', 0, 1024)]);
	});

	it('takes the slow statement threshold from the argument', () => {
		recordStatement(createStatement('short', 0, 9), 10);
		recordStatement(createStatement('slow', 0, 10), 10);

		expect(readStatements()).toEqual([createStatement('slow', 0, 10)]);
	});

	it('keeps the latest 32 statements', () => {
		for (let index = 0; index < 33; index++) {
			recordStatement(createStatement(`statement ${index}`, 0, 1024));
		}

		expect(readStatements().map(({ sql }) => sql)).toEqual(
			Array.from({ length: 32 }, (_, index) => `statement ${index + 1}`),
		);
	});

	it('keeps the first 512 characters of the SQL', () => {
		recordStatement(createStatement(`${'a'.repeat(512)}b`, 0, 1024));

		expect(readStatements()).toEqual([createStatement('a'.repeat(512), 0, 1024)]);
	});

	it('shares the statements with another copy of the module', async () => {
		vi.resetModules();
		const copy = await import('./timing');
		expect(copy.recordStatement).not.toBe(recordStatement);

		copy.recordStatement(createStatement('from the copy', 0, 1024));

		expect(readStatements()).toEqual([createStatement('from the copy', 0, 1024)]);
	});
});

describe('observeSqliteStatements', () => {
	beforeEach(() => {
		vi.useFakeTimers({ now: EPOCH_SECONDS * 1000 });
	});

	// Runs each statement for the given time and answers with its receiver and parameters.
	const createDatabase = (durationMs: number, error?: Error) => {
		const execute = function (this: unknown, ...parameters: unknown[]) {
			vi.advanceTimersByTime(durationMs);
			if (error !== undefined) {
				throw error;
			}
			return { receiver: this, parameters };
		};
		const statement = { all: execute, get: execute, run: execute };
		const database = { prepare: vi.fn((_sql: string) => statement) };
		return { database, statement };
	};

	it.each(['all', 'get', 'run'] as const)('returns the result of %s and records a run of 1024 ms', (method) => {
		const { database, statement } = createDatabase(1024);
		observeSqliteStatements(database);

		const result = database.prepare('select 1')[method]('first', 2);

		expect(result.receiver).toBe(statement);
		expect(result.parameters).toEqual(['first', 2]);
		expect(readStatements()).toEqual([createStatement('select 1', 0, 1024)]);
	});

	it('throws the original error and records the run that failed', () => {
		const error = new Error('database is locked');
		const { database } = createDatabase(5000, error);
		observeSqliteStatements(database);

		expect(() => database.prepare('delete from items').run()).toThrow(error);
		expect(readStatements()).toEqual([createStatement('delete from items', 0, 5000)]);
	});

	it('takes the slow statement threshold from the argument', () => {
		const { database } = createDatabase(10);
		observeSqliteStatements(database, 11);
		database.prepare('short').all();
		expect(readStatements()).toEqual([]);

		const { database: slowDatabase } = createDatabase(11);
		observeSqliteStatements(slowDatabase, 11);
		slowDatabase.prepare('slow').all();
		expect(readStatements()).toEqual([createStatement('slow', 10, 21)]);
	});

	it('prepares with the original database as the receiver', () => {
		const statement = { all: vi.fn(), get: vi.fn(), run: vi.fn() };
		const prepare = vi.fn((_sql: string) => statement);
		const database: SqliteDatabase = { prepare };
		observeSqliteStatements(database);

		expect(database.prepare('select 1')).toBe(statement);
		expect(prepare.mock.contexts).toEqual([database]);
		expect(prepare.mock.calls).toEqual([['select 1']]);
	});
});

describe('formatSlowRequest', () => {
	it('lists the request and each statement with its duration in seconds', () => {
		expect(
			formatSlowRequest(createRequest(0, 3670), [
				createStatement('select * from items', 100, 3610),
				createStatement('select 1', 0, 1024),
			]),
		).toBe('Slow page render: /items/[id] (3.67s)\n- 3.51s select * from items\n- 1.02s select 1');
	});

	it('writes a multi-line SQL on one line', () => {
		expect(
			formatSlowRequest(createRequest(0, 3670), [createStatement('\n\tselect *\n\t\tfrom items\n', 100, 3610)]),
		).toBe('Slow page render: /items/[id] (3.67s)\n- 3.51s select * from items');
	});

	it('writes only the request when no statement is given', () => {
		expect(formatSlowRequest(createRequest(0, 2048), [])).toBe('Slow page render: /items/[id] (2.05s)');
	});
});
