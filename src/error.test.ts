import { describe, expect, it } from 'vitest';
import { serializeError } from './error';

describe('serializeError', () => {
	it('returns the own properties of an Error', () => {
		const error = Object.assign(new Error('connect ECONNREFUSED'), {
			code: 'ECONNREFUSED',
			details: { port: 5432 },
		});

		expect(serializeError(error)).toEqual({
			stack: error.stack,
			message: 'connect ECONNREFUSED',
			code: 'ECONNREFUSED',
			details: { port: 5432 },
		});
	});

	it('keeps an own property that only the cause carries', () => {
		const cause = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
		const error = new TypeError('fetch failed', { cause });

		expect(serializeError(error)).toEqual({
			stack: error.stack,
			message: 'fetch failed',
			cause: { stack: cause.stack, message: 'connect ECONNREFUSED', code: 'ECONNREFUSED' },
		});
	});

	it('renders an ancestor Error cause as [circular]', () => {
		const outer = new Error('outer');
		const inner = new Error('inner', { cause: outer });
		outer.cause = inner;

		expect(serializeError(outer)).toEqual({
			stack: outer.stack,
			message: 'outer',
			cause: { stack: inner.stack, message: 'inner', cause: '[circular]' },
		});
	});

	it('keeps the fields of an Error held as a property value', () => {
		const inner = new Error('inner');
		const error = new AggregateError([inner], 'outer');

		expect(serializeError(error)).toEqual({
			stack: error.stack,
			message: 'outer',
			errors: [{ stack: inner.stack, message: 'inner' }],
		});
	});
});
