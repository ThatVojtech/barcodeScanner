/**
 * Label printing at the warehouse PC: shipping labels on the Zebra GK420d (raw ZPL), Czech product
 * labels on the TJ45 (a PNG picture printed through the Windows driver, kind 'png').
 * The server only keeps a queue; the print agent on that PC (PowerShell, see /admin) asks every
 * ~2 s for the next job. Connections go only PC → Mac. An older agent (without 'png' in caps)
 * never gets picture jobs – it would send them raw to the Zebra.
 */
import { and, asc, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { db } from './db';
import { orders, printJobs } from './db/schema';

type AgentInfo = { printer: string | null; host: string | null; caps?: string | null; labelPrinter?: string | null; labelDpi?: number | null };
// two agents: the labels one (Zebra + TJ45 on the warehouse PC) and the orders one (A4 printer on the office PC)
let agentSeen: ({ at: Date } & AgentInfo) | null = null;
let ordersAgent: ({ at: Date } & AgentInfo) | null = null;
export const printAgentSeen = () => agentSeen;
export const ordersAgentSeen = () => ordersAgent;
const capsOf = (info: AgentInfo) => (info.caps ?? '').split(',').filter(Boolean);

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

/** Picture label for the label printer (TJ45): PNG base64, size in mm, number of copies */
export async function queuePng(title: string, p: { png: string; wMm: number; hMm: number; copies: number }) {
	const [job] = await db
		.insert(printJobs)
		.values({ title, kind: 'png', data: JSON.stringify({ png: p.png, w: p.wMm, h: p.hMm, copies: p.copies }) })
		.returning();
	return job;
}

/** Printed orders for the office A4 printer: one job per order, its pages as PNG (base64) */
export async function queueA4(title: string, p: { pages: string[]; orderIds: number[]; copies?: number }) {
	// the pictures are big: drop them from orders printed more than 2 days ago (the order can be sent again)
	await db
		.update(printJobs)
		.set({ data: '{"pages":[],"pruned":true}' })
		.where(and(eq(printJobs.kind, 'a4'), eq(printJobs.status, 'done'), lt(printJobs.doneAt, new Date(Date.now() - 2 * 864e5))));
	const [job] = await db
		.insert(printJobs)
		.values({ title, kind: 'a4', data: JSON.stringify({ pages: p.pages, orderIds: p.orderIds, copies: Math.max(1, p.copies ?? 1) }) })
		.returning();
	return job;
}

/** dpi of the label printer as the agent reported it (the picture is drawn for it) */
export const labelPrinterDpi = () => (agentSeen?.labelDpi && agentSeen.labelDpi >= 150 && agentSeen.labelDpi <= 600 ? agentSeen.labelDpi : 203);

/** Next job for the agent. A job taken but not confirmed within 2 minutes is handed out again (max 3×). */
export async function takeNextJob(info: AgentInfo) {
	const caps = capsOf(info);
	const stale = new Date(Date.now() - 120_000);
	let kinds: string[];
	if (caps.includes('a4')) {
		ordersAgent = { at: new Date(), ...info };
		kinds = ['a4'];
	} else {
		agentSeen = { at: new Date(), ...info };
		kinds = caps.includes('png') ? ['zpl', 'png'] : ['zpl'];
	}
	const [job] = await db
		.select()
		.from(printJobs)
		.where(
			and(
				inArray(printJobs.kind, kinds),
				or(eq(printJobs.status, 'queued'), and(eq(printJobs.status, 'taken'), lt(printJobs.takenAt, stale), lt(printJobs.attempts, 3)))
			)
		)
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
	const [job] = await db
		.update(printJobs)
		.set({ status: ok ? 'done' : 'failed', error: ok ? null : (error ?? 'chyba tisku').slice(0, 500), doneAt: new Date() })
		.where(eq(printJobs.id, id))
		.returning({ kind: printJobs.kind, data: printJobs.data });
	// a printed order counts as printed only once it really came out of the printer
	if (ok && job?.kind === 'a4') {
		try {
			const ids = ((JSON.parse(job.data).orderIds ?? []) as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0);
			if (ids.length) await db.update(orders).set({ printedAt: new Date(), printCount: sql`${orders.printCount} + 1` }).where(inArray(orders.id, ids));
		} catch {}
	}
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
