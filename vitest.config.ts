import { mergeConfig } from 'vitest/config';
import base from './src/vitest.js';

export default mergeConfig(base, {
	test: {
		coverage: {
			reporter: ['lcov'],
			exclude: ['src/browser.ts', 'src/index.ts', 'src/node.ts', 'src/prettier.ts'],
		},
	},
});
