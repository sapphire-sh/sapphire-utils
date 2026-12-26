import { describe, expect, it } from 'vitest';
import { escapeHtml } from './string';

describe('escapeHtml', () => {
	it('replaces each special character with its entity and keeps the rest', () => {
		expect(escapeHtml(`<a href="/?a=1&b=2">it's</a>`)).toBe(
			'&lt;a href=&quot;/?a=1&amp;b=2&quot;&gt;it&apos;s&lt;/a&gt;',
		);
	});
});
