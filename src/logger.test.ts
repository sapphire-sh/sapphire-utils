import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runWithoutProcess, silenceConsole } from '../test/helpers';
import type { LogSink } from './logger';
import { LogLevel, logger } from './logger';

beforeEach(() => {
	silenceConsole();
	// Reset to default level before each test
	logger.setLevel(LogLevel.INFO);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('logger', () => {
	it('info logs to console.log', () => {
		logger.info('test message');
		expect(console.log).toHaveBeenCalledOnce();
		expect(vi.mocked(console.log).mock.calls[0][0]).toContain('[INFO] test message');
	});

	it('warn logs to console.warn', () => {
		logger.warn('warn message');
		expect(console.warn).toHaveBeenCalledOnce();
		expect(vi.mocked(console.warn).mock.calls[0][0]).toContain('[WARN] warn message');
	});

	it('error logs to console.error', () => {
		logger.error('error message');
		expect(console.error).toHaveBeenCalledOnce();
		expect(vi.mocked(console.error).mock.calls[0][0]).toContain('[ERROR] error message');
	});

	it('debug is suppressed at INFO level', () => {
		logger.setLevel(LogLevel.INFO);
		logger.debug('debug message');
		expect(console.debug).not.toHaveBeenCalled();
	});

	it('debug logs when level is set to DEBUG', () => {
		logger.setLevel(LogLevel.DEBUG);
		logger.debug('debug message');
		expect(console.debug).toHaveBeenCalledOnce();
	});

	it('setLevel accepts a string', () => {
		logger.setLevel('debug');
		logger.debug('debug message');
		expect(console.debug).toHaveBeenCalledOnce();
	});

	it('setLevel ignores invalid string levels', () => {
		logger.setLevel(LogLevel.INFO);
		logger.setLevel('invalid');
		// level remains INFO, so warn still logs
		logger.warn('still logs');
		expect(console.warn).toHaveBeenCalled();
	});

	it('includes payload in output', () => {
		logger.info('with payload', { key: 'value' });
		const output = String(vi.mocked(console.log).mock.calls[0][0]);
		expect(output).toContain('"key"');
		expect(output).toContain('"value"');
	});

	it('serializes Error payloads', () => {
		const err = new Error('boom');
		logger.error('with error', err);
		expect(String(vi.mocked(console.error).mock.calls[0][0])).toContain(
			JSON.stringify({ error: 'boom', name: 'Error', stack: err.stack }),
		);
	});

	it('serializes an Error cause with the same shape', () => {
		const cause = new Error('connect ECONNREFUSED');
		const error = new TypeError('fetch failed', { cause });
		logger.error('with cause', error);
		expect(String(vi.mocked(console.error).mock.calls[0][0])).toContain(
			JSON.stringify({
				error: 'fetch failed',
				name: 'TypeError',
				stack: error.stack,
				cause: { error: 'connect ECONNREFUSED', name: 'Error', stack: cause.stack },
			}),
		);
	});

	it('serializes a non-Error cause as is', () => {
		const error = new Error('boom', { cause: { code: 'ECONNREFUSED' } });
		logger.error('with cause', error);
		expect(String(vi.mocked(console.error).mock.calls[0][0])).toContain(
			JSON.stringify({ error: 'boom', name: 'Error', stack: error.stack, cause: { code: 'ECONNREFUSED' } }),
		);
	});

	it('renders an Error that is its own cause as [circular]', () => {
		const error = new Error('loop');
		error.cause = error;
		expect(() => {
			logger.error('with circular cause', error);
		}).not.toThrow();
		expect(String(vi.mocked(console.error).mock.calls[0][0])).toContain(
			JSON.stringify({ error: 'loop', name: 'Error', stack: error.stack, cause: '[circular]' }),
		);
	});

	it('renders an ancestor Error cause as [circular]', () => {
		const outer = new Error('outer');
		const inner = new Error('inner', { cause: outer });
		outer.cause = inner;
		expect(() => {
			logger.error('with circular cause', outer);
		}).not.toThrow();
		expect(String(vi.mocked(console.error).mock.calls[0][0])).toContain(
			JSON.stringify({
				error: 'outer',
				name: 'Error',
				stack: outer.stack,
				cause: { error: 'inner', name: 'Error', stack: inner.stack, cause: '[circular]' },
			}),
		);
	});

	it('serializes an own enumerable property of an Error', () => {
		const error = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
		logger.error('with code', error);
		expect(String(vi.mocked(console.error).mock.calls[0][0])).toContain(
			JSON.stringify({ error: 'connect ECONNREFUSED', name: 'Error', stack: error.stack, code: 'ECONNREFUSED' }),
		);
	});

	it('serializes an own enumerable property of an Error cause', () => {
		const cause = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
		const error = new TypeError('fetch failed', { cause });
		logger.error('with code', error);
		expect(String(vi.mocked(console.error).mock.calls[0][0])).toContain(
			JSON.stringify({
				error: 'fetch failed',
				name: 'TypeError',
				stack: error.stack,
				cause: { error: 'connect ECONNREFUSED', name: 'Error', stack: cause.stack, code: 'ECONNREFUSED' },
			}),
		);
	});

	it('serializes a string payload', () => {
		logger.info('with string', 'text');
		expect(String(vi.mocked(console.log).mock.calls[0][0])).toContain('"text"');
	});

	it('serializes a number payload', () => {
		logger.info('with number', 42);
		expect(String(vi.mocked(console.log).mock.calls[0][0])).toContain('42');
	});

	it('serializes an array payload', () => {
		logger.info('with array', [1, 'two']);
		expect(String(vi.mocked(console.log).mock.calls[0][0])).toContain('[1,"two"]');
	});

	it('renders a function payload as its type instead of throwing', () => {
		expect(() => {
			logger.info('with function', () => 'value');
		}).not.toThrow();
		expect(String(vi.mocked(console.log).mock.calls[0][0])).toContain('"[function]"');
	});

	it('renders a symbol payload as its type instead of throwing', () => {
		expect(() => {
			logger.info('with symbol', Symbol('marker'));
		}).not.toThrow();
		expect(String(vi.mocked(console.log).mock.calls[0][0])).toContain('"[symbol]"');
	});

	it('renders a circular payload as [unserializable] instead of throwing', () => {
		const payload: Record<string, unknown> = {};
		payload.self = payload;
		expect(() => {
			logger.info('with circular payload', payload);
		}).not.toThrow();
		expect(String(vi.mocked(console.log).mock.calls[0][0])).toContain('with circular payload "[unserializable]"');
	});

	it('renders a BigInt payload as [unserializable] instead of throwing', () => {
		expect(() => {
			logger.info('with BigInt payload', { count: 1n });
		}).not.toThrow();
		expect(String(vi.mocked(console.log).mock.calls[0][0])).toContain('with BigInt payload "[unserializable]"');
	});
});

describe('logger sinks', () => {
	const removers: (() => void)[] = [];

	const addSink = (sink: LogSink) => {
		const remove = logger.addSink(sink);
		removers.push(remove);
		return remove;
	};

	afterEach(() => {
		while (removers.length > 0) {
			removers.pop()?.();
		}
	});

	it('passes the entry to a registered sink', () => {
		const sink = vi.fn();
		addSink(sink);

		logger.warn('to sink', { key: 'value' });

		expect(sink).toHaveBeenCalledTimes(1);
		expect(sink).toHaveBeenCalledWith({
			level: LogLevel.WARN,
			message: 'to sink',
			payload: { key: 'value' },
			timestamp: expect.any(Temporal.Instant),
		});
	});

	it('stops calling a sink once its remover is called', () => {
		const sink = vi.fn();
		const remove = addSink(sink);

		logger.info('first');
		remove();
		logger.info('second');

		expect(sink).toHaveBeenCalledTimes(1);
	});

	it('keeps the other registration of the same function when one remover is called twice', () => {
		const sink = vi.fn();
		const remove = addSink(sink);
		addSink(sink);

		remove();
		remove();
		logger.info('after removal');

		expect(sink).toHaveBeenCalledTimes(1);
	});

	it('passes the entry to the remaining sinks when a sink removes itself during a call', () => {
		const received: string[] = [];
		const remove = addSink(({ message }) => {
			received.push(`removed: ${message}`);
			remove();
		});
		addSink(({ message }) => {
			received.push(`remaining: ${message}`);
		});

		logger.info('first');
		logger.info('second');

		expect(received).toEqual(['removed: first', 'remaining: first', 'remaining: second']);
	});

	it('calls a sink registered during a call from the next log on', () => {
		const received: string[] = [];
		addSink((entry) => {
			if (entry.message === 'first') {
				addSink(({ message }) => {
					received.push(message);
				});
			}
		});

		logger.info('first');
		logger.info('second');

		expect(received).toEqual(['second']);
	});

	it('does not call sinks for entries below the current level', () => {
		const sink = vi.fn();
		addSink(sink);
		logger.setLevel(LogLevel.WARN);

		logger.info('suppressed');

		expect(sink).not.toHaveBeenCalled();
	});

	it('calls sinks in registration order after the console output', () => {
		const order: string[] = [];
		vi.mocked(console.log).mockImplementation(() => {
			order.push('console');
		});
		addSink(() => {
			order.push('first');
		});
		addSink(() => {
			order.push('second');
		});

		logger.info('ordered');

		expect(order).toEqual(['console', 'first', 'second']);
	});

	it('keeps the remaining sinks running when one throws', () => {
		const failing = vi.fn(() => {
			throw new Error('sink boom');
		});
		const following = vi.fn();
		addSink(failing);
		addSink(following);

		logger.info('with a failing sink');

		expect(failing).toHaveBeenCalledTimes(1);
		expect(following).toHaveBeenCalledTimes(1);
		expect(console.log).toHaveBeenCalledTimes(1);
		expect(console.error).toHaveBeenCalledWith('[logger] sink failed', expect.any(Error));
	});
});

describe('logger initialization from LOG_LEVEL', () => {
	const originalEnv = process.env.LOG_LEVEL;

	afterEach(() => {
		if (originalEnv === undefined) {
			delete process.env.LOG_LEVEL;
		} else {
			process.env.LOG_LEVEL = originalEnv;
		}
	});

	const loadLogger = async (level: string | undefined) => {
		vi.resetModules();
		if (level === undefined) {
			delete process.env.LOG_LEVEL;
		} else {
			process.env.LOG_LEVEL = level;
		}
		return import('./logger');
	};

	it('initializes to DEBUG when LOG_LEVEL=debug', async () => {
		const { logger } = await loadLogger('debug');
		logger.debug('debug message');
		expect(console.debug).toHaveBeenCalledOnce();
	});

	it('is case-insensitive for LOG_LEVEL=DEBUG', async () => {
		const { logger } = await loadLogger('DEBUG');
		logger.debug('debug message');
		expect(console.debug).toHaveBeenCalledOnce();
	});

	it('defaults to INFO when LOG_LEVEL is unset', async () => {
		const { logger } = await loadLogger(undefined);
		logger.debug('debug message');
		expect(console.debug).not.toHaveBeenCalled();
	});

	it('defaults to INFO when LOG_LEVEL is an empty string', async () => {
		const { logger } = await loadLogger('');
		logger.debug('debug message');
		expect(console.debug).not.toHaveBeenCalled();
	});

	it('falls back to INFO on an invalid LOG_LEVEL', async () => {
		const { logger } = await loadLogger('verbose');
		logger.debug('debug message');
		expect(console.debug).not.toHaveBeenCalled();
	});

	it('loads at INFO when process is not defined', async () => {
		process.env.LOG_LEVEL = 'debug';
		vi.resetModules();

		const { logger } = await runWithoutProcess(async () => import('./logger'));
		logger.debug('debug message');
		expect(console.debug).not.toHaveBeenCalled();
	});
});
