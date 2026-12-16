import { describe, expect, it } from 'vitest';
import { waitForElements } from './waitForElement';

describe('waitForElements', () => {
	it('returns every element the selector matches in order', async () => {
		const elements = [{ id: 'first' }, { id: 'second' }];
		const parent = { querySelectorAll: () => elements } as unknown as HTMLElement;

		await expect(waitForElements('.item', { parent })).resolves.toEqual([{ id: 'first' }, { id: 'second' }]);
	});
});
