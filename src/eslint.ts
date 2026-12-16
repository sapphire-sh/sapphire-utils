import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier';
import promise from 'eslint-plugin-promise';
import { defineConfig } from 'eslint/config';
import { builtinModules } from 'node:module';
import tseslint from 'typescript-eslint';
import { sapphirePlugin } from './eslintRules.js';

// builtinModules also lists internal modules, which start with an underscore, and modules that
// resolve only with the node: prefix, which are listed with it.
const builtinImportRestrictions = builtinModules
	.filter((name) => !name.startsWith('_') && !name.startsWith('node:'))
	.map((name) => ({ name, message: `Use \`node:${name}\` instead.` }));

export default defineConfig(
	eslint.configs.recommended,
	...tseslint.configs.recommended,
	prettier,
	promise.configs['flat/recommended'],
	{
		plugins: {
			sapphire: sapphirePlugin,
		},
		rules: {
			// Sapphire
			'sapphire/no-control-characters': 'error',
			'sapphire/prefer-read-env': 'error',

			// General
			'arrow-body-style': ['error', 'as-needed'],
			curly: 'error',
			eqeqeq: ['error', 'always'],
			'func-style': ['error', 'expression'],
			'no-console': 'off',
			'no-constant-condition': ['error', { checkLoops: false }],
			'no-else-return': 'error',
			'no-negated-condition': 'error',
			'no-nested-ternary': 'error',
			'no-param-reassign': 'error',
			'no-restricted-globals': [
				'error',
				{ name: 'isFinite', message: 'Use Number.isFinite instead.' },
				{ name: 'isNaN', message: 'Use Number.isNaN instead.' },
				{ name: 'parseFloat', message: 'Use Number.parseFloat instead.' },
				{ name: 'parseInt', message: 'Use Number.parseInt instead.' },
			],
			'no-restricted-imports': [
				'error',
				{ name: 'axios', message: 'Use fetch or fetchWithRetry from @sapphire-sh/utils instead.' },
				...builtinImportRestrictions,
			],
			'no-restricted-syntax': [
				'error',
				{
					selector: 'SwitchCase > *.consequent[type!="BlockStatement"]',
					message: 'Switch case bodies must be wrapped in a block statement (braces).',
				},
			],
			'no-throw-literal': 'error',
			'no-unneeded-ternary': 'error',
			'no-var': 'error',
			'object-shorthand': 'error',
			'prefer-arrow-callback': 'error',
			'prefer-const': 'error',
			'prefer-destructuring': 'error',
			'prefer-template': 'error',
			'sort-imports': ['error', { ignoreDeclarationSort: true }],
			yoda: 'error',

			// TypeScript
			'@typescript-eslint/array-type': ['error', { default: 'array' }],
			'@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
			'@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
			'@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'separate-type-imports' }],
			'@typescript-eslint/no-explicit-any': 'error',
			'@typescript-eslint/no-namespace': 'off',
			'@typescript-eslint/no-non-null-assertion': 'error',
			'@typescript-eslint/no-shadow': 'off',
			'@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^_', argsIgnorePattern: '^_' }],

			// Promise
			'promise/prefer-await-to-callbacks': 'error',
			'promise/prefer-await-to-then': 'error',
		},
	},
	{
		// Type-aware rules (requires parserOptions.project in consumer config)
		rules: {
			'@typescript-eslint/naming-convention': [
				'error',
				{
					selector: 'interface',
					format: ['PascalCase'],
					custom: { regex: '^I[A-Z]', match: false },
				},
			],
			'@typescript-eslint/no-floating-promises': 'error',
			'@typescript-eslint/no-misused-promises': 'error',
			'@typescript-eslint/no-unnecessary-condition': 'error',
			'@typescript-eslint/no-unnecessary-type-assertion': 'error',
			'@typescript-eslint/prefer-nullish-coalescing': 'error',
			'@typescript-eslint/prefer-optional-chain': 'error',
			'@typescript-eslint/prefer-readonly': 'error',
			'@typescript-eslint/promise-function-async': 'error',
			'@typescript-eslint/return-await': ['error', 'in-try-catch'],
			'@typescript-eslint/strict-boolean-expressions': 'error',
			'@typescript-eslint/switch-exhaustiveness-check': ['error', { allowDefaultCaseForExhaustiveSwitch: true }],
		},
		languageOptions: {
			parserOptions: {
				project: true,
			},
		},
	},
	{
		// Test doubles implement only part of an interface, and some libraries return
		// `unknown`, so test files narrow with `as` where production code must not.
		files: ['**/*.test.ts', '**/*.test.tsx'],
		rules: {
			'@typescript-eslint/consistent-type-assertions': [
				'error',
				{ assertionStyle: 'as', objectLiteralTypeAssertions: 'allow', arrayLiteralTypeAssertions: 'allow' },
			],
		},
	},
	{
		ignores: ['*.config.js', '**/*.json', 'coverage/', 'dist/', 'lib/', 'node_modules/'],
	},
);
