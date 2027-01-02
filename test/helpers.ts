import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, vi } from 'vitest';

// Undone by vi.restoreAllMocks, which the calling file runs in its own afterEach.
export const silenceConsole = () => {
	for (const method of ['log', 'warn', 'error', 'debug'] as const) {
		vi.spyOn(console, method).mockImplementation(() => {});
	}
};

export const runWithoutProcess = async <T>(run: () => T | Promise<T>): Promise<T> => {
	const originalProcess = globalThis.process;
	Reflect.deleteProperty(globalThis, 'process');

	try {
		return await run();
	} finally {
		globalThis.process = originalProcess;
	}
};

// The body never ends on its own, so only a cancel finishes it. An error thrown by onCancel makes that cancel fail.
export const createOpenResponse = (onCancel: () => void, init?: ResponseInit): Response =>
	new Response(new ReadableStream({ cancel: onCancel }), init);

// Creates one directory for the enclosing suite and returns a function that resolves a name in it.
export const setupTemporaryDirectory = (): ((name: string) => string) => {
	let directory = '';

	beforeAll(async () => {
		directory = await mkdtemp(join(tmpdir(), 'sapphire-utils-'));
	});

	afterAll(async () => {
		await rm(directory, { recursive: true, force: true });
	});

	return (name) => join(directory, name);
};
