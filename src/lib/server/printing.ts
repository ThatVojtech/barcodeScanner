/**
 * Label printing on the Zebra GK420d, which hangs on USB at the warehouse PC.
 * The server only keeps a queue; the print agent on that PC (PowerShell, see /admin) asks every
 * ~2 s for the next job and sends it raw to the printer. Connections go only PC → Mac.
 */
import { and, asc, desc, eq, lt, or } from 'drizzle-orm';
import { timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { db } from './db';
import { printJobs } from './db/schema';

let agentSeen: { at: Date; printer: string | null; host: string | null } | null = null;
export const printAgentSeen = () => agentSeen;

export function agentTokenOk(token: string | null) {
	const want = env.PRINT_AGENT_TOKEN ?? '';
	if (!want || !token) return false;
	const a = Buffer.from(token);
	const b = Buffer.from(want);
	return a.length === b.length && timingSafeEqual(a, b);
}

export async function queueZpl(title: string, zpl: string) {
	const [job] = await db.insert(printJobs).values({ title, kind: 'zpl', data: zpl }).returning();
	return job;
}

/** Next job for the agent. A job taken but not confirmed within 2 minutes is handed out again (max 3×). */
export async function takeNextJob(info: { printer: string | null; host: string | null }) {
	agentSeen = { at: new Date(), ...info };
	const stale = new Date(Date.now() - 120_000);
	const [job] = await db
		.select()
		.from(printJobs)
		.where(or(eq(printJobs.status, 'queued'), and(eq(printJobs.status, 'taken'), lt(printJobs.takenAt, stale), lt(printJobs.attempts, 3))))
		.orderBy(asc(printJobs.id))
		.limit(1);
	if (!job) return null;
	await db
		.update(printJobs)
		.set({ status: 'taken', takenAt: new Date(), attempts: job.attempts + 1 })
		.where(eq(printJobs.id, job.id));
	return job;
}

export async function finishJob(id: number, ok: boolean, error?: string) {
	await db
		.update(printJobs)
		.set({ status: ok ? 'done' : 'failed', error: ok ? null : (error ?? 'chyba tisku').slice(0, 500), doneAt: new Date() })
		.where(eq(printJobs.id, id));
}

export async function reprintJob(id: number) {
	await db.update(printJobs).set({ status: 'queued', error: null, attempts: 0, takenAt: null, doneAt: null }).where(eq(printJobs.id, id));
}

export async function latestJobs(limit = 15) {
	return db
		.select({ id: printJobs.id, title: printJobs.title, status: printJobs.status, error: printJobs.error, createdAt: printJobs.createdAt, doneAt: printJobs.doneAt })
		.from(printJobs)
		.orderBy(desc(printJobs.id))
		.limit(limit);
}

/** Test label 10×15 cm (203 dpi) to check the agent and the printer */
export function testLabelZpl() {
	const now = new Date().toLocaleString('cs-CZ', { timeZone: 'Europe/Prague' });
	const ascii = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '');
	return [
		'^XA',
		'^CI28',
		'^PW812^LL1218',
		'^FO40,60^A0N,70,70^FDWMS - test tisku^FS',
		`^FO40,170^A0N,40,40^FD${ascii(now)}^FS`,
		'^FO40,250^A0N,34,34^FDKdyz tohle vidis, stitky z ctecek tisknou.^FS',
		'^FO40,330^BY3^BCN,140,Y,N,N^FDWMS-TEST-123^FS',
		'^FO40,560^GB730,4,4^FS',
		'^XZ'
	].join('\n');
}
