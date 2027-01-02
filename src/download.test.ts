import fs from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOpenResponse, setupTemporaryDirectory } from '../test/helpers';
import { download } from './download';
import { HttpError } from './http';

const url = 'https://example.test/file.bin';

describe('download', () => {
	const resolvePath = setupTemporaryDirectory();

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('streams the response body into the file and returns its size', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('hello world'));
		const filePath = resolvePath('body.txt');

		await expect(download(url, filePath)).resolves.toBe(11);
		await expect(readFile(filePath, 'utf-8')).resolves.toBe('hello world');
	});

	it('writes every chunk of a multi-chunk body', async () => {
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode('first '));
				controller.enqueue(new TextEncoder().encode('second'));
				controller.close();
			},
		});
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body));
		const filePath = resolvePath('chunked.txt');

		await expect(download(url, filePath)).resolves.toBe(12);
		await expect(readFile(filePath, 'utf-8')).resolves.toBe('first second');
	});

	it('keeps the existing file and removes the partial one when the body fails midway', async () => {
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode('new '));
			},
			pull(controller) {
				controller.error(new Error('connection lost'));
			},
		});
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body));
		const directory = resolvePath('midway');
		await mkdir(directory);
		const filePath = join(directory, 'existing.txt');
		await writeFile(filePath, 'old content');

		await expect(download(url, filePath)).rejects.toThrow('connection lost');
		await expect(readFile(filePath, 'utf-8')).resolves.toBe('old content');
		await expect(readdir(directory)).resolves.toEqual(['existing.txt']);
	});

	it('writes concurrent downloads of one path to separate partial files', async () => {
		const bothReading = Promise.withResolvers<undefined>();
		let readingCount = 0;
		const createResponse = (text: string) =>
			new Response(
				new ReadableStream<Uint8Array>(
					{
						async pull(controller) {
							readingCount++;
							if (readingCount === 2) {
								bothReading.resolve(undefined);
							}
							await bothReading.promise;
							controller.enqueue(new TextEncoder().encode(text));
							controller.close();
						},
					},
					// Keeps the stream from pulling before the download reads it
					{ highWaterMark: 0 },
				),
			);
		vi.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(createResponse('first body'))
			.mockResolvedValueOnce(createResponse('second body'));
		const rename = vi.spyOn(fs.promises, 'rename');
		const directory = resolvePath('concurrent');
		await mkdir(directory);
		const filePath = join(directory, 'shared.txt');

		await Promise.all([download(url, filePath), download(url, filePath)]);

		const partialPaths = rename.mock.calls.map(([from]) => from);
		expect(new Set(partialPaths).size).toBe(2);
		expect(['first body', 'second body']).toContain(await readFile(filePath, 'utf-8'));
		await expect(readdir(directory)).resolves.toEqual(['shared.txt']);
	});

	it('cancels the body when the partial file cannot be created', async () => {
		const onCancel = vi.fn();
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(createOpenResponse(onCancel));

		await expect(download(url, resolvePath('absent/body.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	it('throws the write error when cancelling the body fails', async () => {
		const onCancel = vi.fn(() => {
			throw new Error('cancel failed');
		});
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(createOpenResponse(onCancel));

		await expect(download(url, resolvePath('absent/body.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	it('carries the Retry-After duration in the HttpError without retrying', async () => {
		const fetchMock = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(new Response(null, { status: 429, headers: { 'retry-after': '2' } }));

		await expect(download(url, resolvePath('limited.txt'))).rejects.toMatchObject({
			status: 429,
			retryAfterMs: 2000,
		});
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('throws an HttpError when the response is not ok', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404, statusText: 'Not Found' }));

		await expect(download(url, resolvePath('missing.txt'))).rejects.toThrow(HttpError);
	});

	it('throws when the response has no body', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));

		await expect(download(url, resolvePath('empty.txt'))).rejects.toThrow('Response body is empty');
	});
});
