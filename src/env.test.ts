import { afterEach, describe, expect, it } from 'vitest';
import { runWithoutProcess } from '../test/helpers';
import { readEnv, requireEnv } from './env';

const variableName = 'SAPPHIRE_UTILS_TEST_ENV';

afterEach(() => {
	delete process.env[variableName];
});

describe('readEnv', () => {
	it('returns undefined when the variable is unset', () => {
		expect(readEnv(variableName)).toBeUndefined();
	});

	it('returns undefined when the variable is an empty string', () => {
		process.env[variableName] = '';
		expect(readEnv(variableName)).toBeUndefined();
	});

	it('returns the value when the variable is set', () => {
		process.env[variableName] = 'value';
		expect(readEnv(variableName)).toBe('value');
	});

	it('returns undefined when process is not defined', async () => {
		await expect(runWithoutProcess(() => readEnv(variableName))).resolves.toBeUndefined();
	});
});

describe('requireEnv', () => {
	it('throws when the variable is unset', () => {
		expect(() => requireEnv(variableName)).toThrow(`Missing required env var: ${variableName}`);
	});

	it('throws when the variable is an empty string', () => {
		process.env[variableName] = '';
		expect(() => requireEnv(variableName)).toThrow(`Missing required env var: ${variableName}`);
	});

	it('returns the value when the variable is set', () => {
		process.env[variableName] = 'value';
		expect(requireEnv(variableName)).toBe('value');
	});
});
