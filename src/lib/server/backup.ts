/**
 * Database backups (PGlite only): a consistent snapshot made inside the running app via dumpDataDir().
 * Copying the pgdata folder while the server runs could produce a broken copy, so never do that.
 * Restore: see scripts/restore-backup.mjs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '$env/dynamic/private';
import { pglite } from './db';

const PREFIX = 'wms-';
export const backupDir = () => path.resolve(env.BACKUP_DIR || './backups');
const keep = () => Math.max(3, Number(env.BACKUP_KEEP || 30));
const AUTO_EVERY_MS = 20 * 3600e3; // at least one backup per ~day while the server runs

export type BackupInfo = { name: string; size: number; createdAt: Date };

export async function listBackups(): Promise<BackupInfo[]> {
	try {
		const dir = backupDir();
		const names = (await fs.readdir(dir)).filter((n) => n.startsWith(PREFIX) && n.endsWith('.tar.gz'));
		const infos = await Promise.all(
			names.map(async (name) => {
				const st = await fs.stat(path.join(dir, name));
				return { name, size: st.size, createdAt: st.mtime };
			})
		);
		return infos.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
	} catch {
		return [];
	}
}

let running: Promise<BackupInfo> | null = null;

export function createBackup(): Promise<BackupInfo> {
	if (!pglite) return Promise.reject(new Error('Zálohování z aplikace funguje jen s PGlite (pgdata)'));
	// one at a time
	running ??= (async () => {
		try {
			const dir = backupDir();
			await fs.mkdir(dir, { recursive: true });
			const file = await pglite!.dumpDataDir('gzip');
			const buf = Buffer.from(await file.arrayBuffer());
			// Prague local time, e.g. 2026-10-30-19-14-13 ('sv-SE' gives an ISO-like format)
			const stamp = new Date()
				.toLocaleString('sv-SE', { timeZone: 'Europe/Prague' })
				.replace(/[: ]/g, '-');
			const name = `${PREFIX}${stamp}.tar.gz`;
			const tmp = path.join(dir, name + '.part');
			await fs.writeFile(tmp, buf);
			await fs.rename(tmp, path.join(dir, name)); // never leave a half-written backup under the real name
			const all = await listBackups();
			for (const old of all.slice(keep())) await fs.unlink(path.join(dir, old.name)).catch(() => {});
			return { name, size: buf.length, createdAt: new Date() };
		} finally {
			running = null;
		}
	})();
	return running;
}

/** Starts the automatic daily backup (once per server process) */
export function startBackupSchedule() {
	const g = globalThis as unknown as { __wmsBackupTimer?: ReturnType<typeof setInterval> };
	if (g.__wmsBackupTimer || !pglite) return;
	const tick = async () => {
		try {
			const [last] = await listBackups();
			if (!last || Date.now() - last.createdAt.getTime() > AUTO_EVERY_MS) {
				const b = await createBackup();
				console.log(`[backup] ${b.name} (${Math.round(b.size / 1024)} kB)`);
			}
		} catch (e) {
			console.warn('[backup] failed:', (e as Error).message);
		}
	};
	setTimeout(tick, 60e3); // shortly after start
	g.__wmsBackupTimer = setInterval(tick, 3600e3); // then check every hour
}
