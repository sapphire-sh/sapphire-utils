import { describe, expect, it } from 'vitest';
import config from './vitestNext';

describe('vitest next config', () => {
	it('excludes only node_modules from the test files', () => {
		expect(config.test?.exclude).toEqual(['**/node_modules/**']);
	});
});
