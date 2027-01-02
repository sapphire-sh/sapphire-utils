import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { cancelBody, fetchWithRetry } from './http.js';

export const download = async (
	url: string,
	filePath: string,
	init?: RequestInit,
	timeoutMs = 5 * 60 * 1000,
): Promise<number> => {
	const resp = await fetchWithRetry(url, init, { maxRetries: 0, timeoutMs });
	if (resp.body === null) {
		throw new Error(`Response body is empty: ${url}`);
	}

	const partialPath = `${filePath}.${randomUUID()}.part`;
	try {
		// Reads the next chunk only once the last one is written, so a failed write leaves no read holding the body's lock.
		await fs.promises.writeFile(partialPath, resp.body);
		await fs.promises.rename(partialPath, filePath);
	} catch (error) {
		await cancelBody(resp);
		await fs.promises.rm(partialPath, { force: true });
		throw error;
	}

	const { size } = await fs.promises.stat(filePath);
	return size;
};
