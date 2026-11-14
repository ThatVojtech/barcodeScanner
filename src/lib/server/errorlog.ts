import { appendFile, stat } from 'node:fs/promises';
import path from 'node:path';

/** errors.log in the app folder (not in git, *.log); stops growing at 5 MB */
const FILE = path.resolve('errors.log');
const MAX = 5 * 1024 * 1024;

export async function logError(source: string, where: string, error: unknown, extra: Record<string, unknown> = {}) {
	try {
		const size = await stat(FILE).then((s) => s.size).catch(() => 0);
		if (size > MAX) return;
		const e = error as { message?: string; stack?: string } | undefined;
		const line = {
			at: new Date().toISOString(),
			source,
			where: String(where).slice(0, 300),
			message: String(e?.message ?? error).slice(0, 1000),
			stack: String(e?.stack ?? '').slice(0, 3000),
			...extra
		};
		await appendFile(FILE, JSON.stringify(line) + '\n');
	} catch {
		// logging must never break a request
	}
}
