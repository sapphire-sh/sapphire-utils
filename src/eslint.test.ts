import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import config from './eslint';

const linter = new Linter();

// Type-aware rules need a TypeScript project, which code passed as a string does not have.
const lint = (code: string) =>
	linter
		.verify(code, [...config, tseslint.configs.disableTypeChecked], 'example.ts')
		.map(({ ruleId, message }) => ({ ruleId, message }));

describe('eslint config', () => {
	it.each(['dns/promises', 'module', 'path', 'util/types'])(
		'reports an import of %s without the node: prefix',
		(name) => {
			expect(lint(`import '${name}';\n`)).toEqual([
				{
					ruleId: 'no-restricted-imports',
					message: expect.stringContaining(`Use \`node:${name}\` instead.`),
				},
			]);
		},
	);

	it('allows a package named after a module that needs the node: prefix', () => {
		expect(lint("import 'sqlite';\nimport 'module';\n")).toEqual([
			{
				ruleId: 'no-restricted-imports',
				message: expect.stringContaining('Use `node:module` instead.'),
			},
		]);
	});

	it.each(['then', 'catch'])('reports a .%s() call once', (method) => {
		const messages = lint(
			`export const load = (task: Promise<void>, handler: () => void) => task.${method}(handler);\n`,
		);

		expect(messages.map(({ ruleId }) => ruleId)).toEqual(['promise/prefer-await-to-then']);
	});

	it('reports an explicit any', () => {
		expect(lint('export const value: any = 1;\n').map(({ ruleId }) => ruleId)).toEqual([
			'@typescript-eslint/no-explicit-any',
		]);
	});
});
