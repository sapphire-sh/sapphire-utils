import { logger } from './logger.js';

const DEFAULT_SLOW_REQUEST_MS = 2048;
const DEFAULT_SLOW_STATEMENT_MS = 1024;
const MAX_STATEMENTS = 32;
const MAX_SQL_LENGTH = 512;
const MAX_PAGE_TRACES = 1024;

export type RequestKind = 'page render' | 'route handler';

export interface TimedRequest {
	kind: RequestKind;
	route: string;
	startedAt: Temporal.Instant;
	endedAt: Temporal.Instant;
}

export interface TimedStatement {
	sql: string;
	startedAt: Temporal.Instant;
	endedAt: Temporal.Instant;
}

export interface TimingSpanProcessorOptions {
	slowRequestMs?: number;
	onRequest?: (request: TimedRequest) => void | Promise<void>;
	onSlowRequest?: (request: TimedRequest, statements: TimedStatement[]) => void | Promise<void>;
}

// The part of an OpenTelemetry ReadableSpan the processor reads. Times are [seconds, nanoseconds] since the epoch.
export interface TimingSpan {
	readonly name: string;
	readonly startTime: [number, number];
	readonly endTime: [number, number];
	readonly attributes: Readonly<Record<string, unknown>>;
	spanContext: () => { traceId: string };
}

export interface TimingSpanProcessor {
	forceFlush: () => Promise<void>;
	onStart: () => void;
	onEnd: (span: TimingSpan) => void;
	shutdown: () => Promise<void>;
}

export interface SqliteStatement {
	all: (...parameters: never[]) => unknown;
	get: (...parameters: never[]) => unknown;
	run: (...parameters: never[]) => unknown;
}

export interface SqliteDatabase {
	prepare: (sql: string) => SqliteStatement;
}

const requestKinds = new Map<unknown, RequestKind>([
	['AppRender.getBodyResult', 'page render'],
	['AppRouteRouteHandlers.runHandler', 'route handler'],
]);

const STATEMENTS_KEY: unique symbol = Symbol.for('@sapphire-sh/utils/timing/statements');

// Next.js bundles the instrumentation apart from the pages, so each bundle holds its own copy of this module
// and only globalThis is common to them.
const sharedState: typeof globalThis & { [STATEMENTS_KEY]?: TimedStatement[] } = globalThis;

const getStatements = (): TimedStatement[] => (sharedState[STATEMENTS_KEY] ??= []);

const toInstant = ([seconds, nanoseconds]: [number, number]): Temporal.Instant =>
	Temporal.Instant.fromEpochNanoseconds(BigInt(seconds) * 1_000_000_000n + BigInt(nanoseconds));

const getDurationMs = ({ startedAt, endedAt }: TimedRequest | TimedStatement): number =>
	startedAt.until(endedAt).total('milliseconds');

const isOverlapping = (request: TimedRequest, statement: TimedStatement): boolean =>
	Temporal.Instant.compare(statement.startedAt, request.endedAt) < 0 &&
	Temporal.Instant.compare(statement.endedAt, request.startedAt) > 0;

// Next.js ends the span while it hands over the response, so an error thrown from onEnd would fail the request.
const runSafely = async (name: string, run: () => Promise<void>): Promise<void> => {
	try {
		await run();
	} catch (error) {
		logger.error(`[timing] ${name} failed`, error);
	}
};

export const recordStatement = (statement: TimedStatement, slowStatementMs = DEFAULT_SLOW_STATEMENT_MS): void => {
	if (getDurationMs(statement) < slowStatementMs) {
		return;
	}

	const { sql, startedAt, endedAt } = statement;
	const statements = getStatements();
	statements.push({ sql: sql.slice(0, MAX_SQL_LENGTH), startedAt, endedAt });
	if (statements.length > MAX_STATEMENTS) {
		statements.shift();
	}
};

export const observeSqliteStatements = (database: SqliteDatabase, slowStatementMs?: number): void => {
	const prepare = database.prepare.bind(database);

	database.prepare = (sql) => {
		const statement = prepare(sql);

		// The methods are replaced on the statement itself, since raw() and pluck() return that same object.
		for (const method of ['all', 'get', 'run'] as const) {
			const execute = statement[method].bind(statement);
			statement[method] = (...parameters) => {
				const startedAt = Temporal.Now.instant();
				const start = performance.now();
				try {
					return execute(...parameters);
				} finally {
					const nanoseconds = Math.round((performance.now() - start) * 1_000_000);
					recordStatement({ sql, startedAt, endedAt: startedAt.add({ nanoseconds }) }, slowStatementMs);
				}
			};
		}

		return statement;
	};
};

export const createTimingSpanProcessor = (options: TimingSpanProcessorOptions): TimingSpanProcessor => {
	const { slowRequestMs = DEFAULT_SLOW_REQUEST_MS, onRequest, onSlowRequest } = options;

	// How far the page of each trace got: its component tree was built, or its own span was passed on as a request.
	const pageTraces = new Map<string, 'built' | 'passed'>();

	const trackPage = (traceId: string, state: 'built' | 'passed'): void => {
		pageTraces.set(traceId, state);
		// A span that ends after its request adds a trace that no later span removes.
		if (pageTraces.size > MAX_PAGE_TRACES) {
			const [oldestTraceId] = pageTraces.keys();
			pageTraces.delete(oldestTraceId);
		}
	};

	// Next.js answers a client navigation with the RSC payload alone and creates no getBodyResult span for it,
	// so the span of the whole request stands for the page render.
	const classifySpan = (span: TimingSpan): RequestKind | undefined => {
		const { attributes } = span;
		const { traceId } = span.spanContext();
		const spanType = attributes['next.span_type'];

		if (spanType === 'NextNodeServer.createComponentTree' && !pageTraces.has(traceId)) {
			trackPage(traceId, 'built');
		} else if (spanType === 'AppRender.getBodyResult') {
			trackPage(traceId, 'passed');
		} else if (spanType === 'BaseServer.handleRequest') {
			const isBuilt = pageTraces.get(traceId) === 'built';
			pageTraces.delete(traceId);
			if (isBuilt && attributes['next.rsc'] === true && attributes['http.status_code'] !== 404) {
				return 'page render';
			}
		}

		return requestKinds.get(spanType);
	};

	return {
		forceFlush: async () => {},
		onStart: () => {},
		onEnd: (span) => {
			const kind = classifySpan(span);
			if (kind === undefined) {
				return;
			}

			const { name, startTime, endTime, attributes } = span;
			const route = attributes['next.route'];
			const request: TimedRequest = {
				kind,
				route: typeof route === 'string' ? route : name,
				startedAt: toInstant(startTime),
				endedAt: toInstant(endTime),
			};
			void runSafely('onRequest', async () => onRequest?.(request));

			if (getDurationMs(request) >= slowRequestMs) {
				const statements = getStatements().filter((statement) => isOverlapping(request, statement));
				void runSafely('onSlowRequest', async () => onSlowRequest?.(request, statements));
			}
		},
		shutdown: async () => {},
	};
};

const formatSeconds = (timed: TimedRequest | TimedStatement): string => `${(getDurationMs(timed) / 1000).toFixed(2)}s`;

export const formatSlowRequest = (request: TimedRequest, statements: TimedStatement[]): string =>
	[
		`Slow ${request.kind}: ${request.route} (${formatSeconds(request)})`,
		...statements.map((statement) => `- ${formatSeconds(statement)} ${statement.sql.replace(/\s+/g, ' ').trim()}`),
	].join('\n');
