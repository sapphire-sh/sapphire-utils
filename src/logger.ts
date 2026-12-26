import { readEnv } from './env.js';
import { mapErrorChain } from './error.js';

export enum LogLevel {
	DEBUG = 1,
	INFO,
	WARN,
	ERROR,
}

export interface LogEntry {
	level: LogLevel;
	message: string;
	payload?: unknown;
	timestamp: Temporal.Instant;
}

export type LogSink = (entry: LogEntry) => void;

interface Registration {
	sink: LogSink;
}

// Replaced on every change rather than mutated, so a log keeps iterating the list it started with
// while a sink adds or removes a registration.
let registrations: readonly Registration[] = [];

// JSON.stringify is typed as returning string, but returns undefined for values it cannot
// serialize, such as functions and symbols, and throws on circular structures and BigInt values.
const stringify = (value: unknown): string | undefined => JSON.stringify(value);

interface SerializedError {
	[key: string]: unknown;
	error: string;
	name: string;
	stack?: string;
	cause?: unknown;
}

const SERIALIZED_ERROR_KEYS = new Set(['error', 'name', 'stack', 'cause']);

const toLogFields = (error: Error, cause: unknown): SerializedError => ({
	error: error.message,
	name: error.name,
	stack: error.stack,
	cause,
	...Object.fromEntries(Object.entries(error).filter(([key]) => !SERIALIZED_ERROR_KEYS.has(key))),
});

const serializePayload = (payload: unknown): string => {
	let serialized: string | undefined;
	try {
		serialized = stringify(payload instanceof Error ? mapErrorChain(payload, toLogFields) : payload);
	} catch {
		serialized = '"[unserializable]"';
	}
	const json = serialized ?? `"[${typeof payload}]"`;
	return ` ${json}`;
};

const levelMap: Record<string, LogLevel | undefined> = {
	DEBUG: LogLevel.DEBUG,
	INFO: LogLevel.INFO,
	WARN: LogLevel.WARN,
	ERROR: LogLevel.ERROR,
};

const parseLevel = (level: string): LogLevel | undefined => levelMap[level.toUpperCase()];

let currentLevel: LogLevel = parseLevel(readEnv('LOG_LEVEL') ?? '') ?? LogLevel.INFO;

const log = (level: LogLevel, message: string, payload?: unknown) => {
	if (level < currentLevel) {
		return;
	}

	const timestamp = Temporal.Now.instant();
	const prefix = `[${timestamp.toString({ smallestUnit: 'millisecond' })}] [${LogLevel[level]}]`;
	const payloadStr = payload === undefined ? '' : serializePayload(payload);
	const output = `${prefix} ${message}${payloadStr}`;

	if (level === LogLevel.ERROR) {
		console.error(output);
	} else if (level === LogLevel.WARN) {
		console.warn(output);
	} else if (level === LogLevel.DEBUG) {
		console.debug(output);
	} else {
		console.log(output);
	}

	for (const { sink } of registrations) {
		try {
			sink({ level, message, payload, timestamp });
		} catch (error) {
			console.error('[logger] sink failed', error);
		}
	}
};

export const logger = {
	debug: (message: string, payload?: unknown) => log(LogLevel.DEBUG, message, payload),
	info: (message: string, payload?: unknown) => log(LogLevel.INFO, message, payload),
	warn: (message: string, payload?: unknown) => log(LogLevel.WARN, message, payload),
	error: (message: string, payload?: unknown) => log(LogLevel.ERROR, message, payload),
	addSink: (sink: LogSink): (() => void) => {
		const registration: Registration = { sink };
		registrations = [...registrations, registration];
		return () => {
			registrations = registrations.filter((registered) => registered !== registration);
		};
	},
	setLevel: (level: LogLevel | string) => {
		if (typeof level === 'string') {
			const resolved = parseLevel(level);
			if (resolved === undefined) {
				console.warn(`[logger] Invalid log level: "${level}", keeping current level`);
				return;
			}
			currentLevel = resolved;
		} else {
			currentLevel = level;
		}
	},
};
