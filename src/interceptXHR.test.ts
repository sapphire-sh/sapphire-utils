import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from '../test/helpers';
import { interceptXHR } from './interceptXHR';

// The module reads XMLHttpRequest.prototype while it loads, so the fake is installed ahead of the imports.
const { FakeXMLHttpRequest } = vi.hoisted(() => {
	class FakeXMLHttpRequest extends EventTarget {
		public readonly status = 200;

		public constructor(public readonly responseURL: string) {
			super();
		}

		public send() {
			this.dispatchEvent(new Event('load'));
		}
	}

	vi.stubGlobal('XMLHttpRequest', FakeXMLHttpRequest);
	return { FakeXMLHttpRequest };
});

describe('interceptXHR', () => {
	const removers: (() => void)[] = [];

	const intercept = (...parameters: Parameters<typeof interceptXHR>) => {
		const remove = interceptXHR(...parameters);
		removers.push(remove);
		return remove;
	};

	beforeEach(() => {
		silenceConsole();
	});

	afterEach(() => {
		while (removers.length > 0) {
			removers.pop()?.();
		}
		vi.restoreAllMocks();
	});

	it('runs the handler of every registration whose pattern matches', () => {
		const byString = vi.fn();
		const byRegExp = vi.fn();
		const unmatched = vi.fn();
		intercept('/api/items', byString);
		intercept(/\/items$/, byRegExp);
		intercept('/api/users', unmatched);
		const xhr = new FakeXMLHttpRequest('https://example.test/api/items');

		xhr.send();

		expect(byString.mock.calls).toEqual([[xhr]]);
		expect(byRegExp.mock.calls).toEqual([[xhr]]);
		expect(unmatched).not.toHaveBeenCalled();
	});

	it('stops only the removed registration', () => {
		const removed = vi.fn();
		const kept = vi.fn();
		const remove = intercept('/api/items', removed);
		intercept('/api/items', kept);

		remove();
		new FakeXMLHttpRequest('https://example.test/api/items').send();

		expect(removed).not.toHaveBeenCalled();
		expect(kept).toHaveBeenCalledTimes(1);
	});

	it('runs the handler once per load when the same XHR object is sent again', () => {
		const handler = vi.fn();
		intercept('/api/items', handler);
		const xhr = new FakeXMLHttpRequest('https://example.test/api/items');

		xhr.send();
		xhr.send();

		expect(handler).toHaveBeenCalledTimes(2);
	});

	it('runs the remaining handlers when one throws', () => {
		const error = new Error('handler boom');
		const following = vi.fn();
		intercept('/api/items', () => {
			throw error;
		});
		intercept('/api/items', following);

		new FakeXMLHttpRequest('https://example.test/api/items').send();

		expect(following).toHaveBeenCalledTimes(1);
		expect(console.error).toHaveBeenCalledWith('[interceptXHR] handler failed', error);
	});

	it('runs the remaining handlers when one removes its own registration', () => {
		const following = vi.fn();
		const remove = intercept('/api/items', () => {
			remove();
		});
		intercept('/api/items', following);

		new FakeXMLHttpRequest('https://example.test/api/items').send();

		expect(following).toHaveBeenCalledTimes(1);
	});

	it('runs a handler registered by a running handler from the next load', () => {
		const added = vi.fn();
		intercept('/api/items', () => {
			intercept('/api/items', added);
		});

		new FakeXMLHttpRequest('https://example.test/api/items').send();
		expect(added).not.toHaveBeenCalled();

		new FakeXMLHttpRequest('https://example.test/api/items').send();
		expect(added).toHaveBeenCalledTimes(1);
	});

	it('matches every load when the pattern has the global flag', () => {
		const handler = vi.fn();
		intercept(/items/g, handler);

		new FakeXMLHttpRequest('https://example.test/api/items').send();
		new FakeXMLHttpRequest('https://example.test/api/items').send();

		expect(handler).toHaveBeenCalledTimes(2);
	});
});
