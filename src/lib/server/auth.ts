import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { and, eq, lt, sql } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import { db } from './db';
import { operators, sessions, activityLog } from './db/schema';

export const OPERATOR_COOKIE = 'wms_s';
export const ADMIN_COOKIE = 'wms_admin';
/** Safety net: a session unused this long expires (the PDA itself locks on screen-off) */
const SESSION_IDLE_HOURS = 12;

export type Operator = { id: number; name: string; code: string; canBank: boolean };

function pinMatches(pin: string, stored: string) {
	const [salt, hash] = stored.split(':');
	if (!salt || !hash) return false;
	const a = scryptSync(pin, salt, 32);
	const b = Buffer.from(hash, 'hex');
	return a.length === b.length && timingSafeEqual(a, b);
}

export const isValidPin = (pin: string) => /^\d{3,8}$/.test(pin);

const opPinMatches = (o: { pin: string | null; pinHash: string }, pin: string) =>
	o.pin != null ? o.pin === pin : pinMatches(pin, o.pinHash);

/** Finds the active operator with this PIN */
export async function findOperatorByPin(pin: string) {
	const all = await db.select().from(operators).where(eq(operators.active, true));
	return all.find((o) => opPinMatches(o, pin)) ?? null;
}

/**
 * Checks a new PIN against everyone (incl. deactivated). PINs must be prefix-free: with auto-login
 * "123" would always win before "1234" could be typed. Returns an error message or null.
 */
export async function pinConflict(pin: string, exceptId?: number) {
	const all = await db.select().from(operators);
	for (const o of all) {
		if (o.id === exceptId) continue;
		if (opPinMatches(o, pin)) return `Tento PIN už má ${o.name} (${o.code})`;
		if (o.pin && (o.pin.startsWith(pin) || pin.startsWith(o.pin))) {
			return `PIN se překrývá s PINem ${o.name} (${o.code}) – jeden nesmí začínat druhým`;
		}
	}
	return null;
}

async function createSession(operatorId: number | null, isAdmin: boolean) {
	const token = randomBytes(32).toString('hex');
	await db.insert(sessions).values({ token, operatorId, isAdmin });
	return token;
}

export async function loginWithPin(pin: string) {
	if (!isValidPin(pin)) return null;
	const op = await findOperatorByPin(pin);
	if (!op) return null;
	const token = await createSession(op.id, false);
	return { token, operator: { id: op.id, name: op.name, code: op.code, canBank: op.canBank } as Operator };
}

/** ADMIN_PASSWORD, or a second one in ADMIN_PASSWORD_2 */
export function adminPasswordMatches(password: string) {
	const a = Buffer.from(password);
	let match = false;
	for (const expected of [env.ADMIN_PASSWORD, env.ADMIN_PASSWORD_2]) {
		if (!expected) continue;
		const b = Buffer.from(expected);
		if (a.length === b.length && timingSafeEqual(a, b)) match = true;
	}
	return match;
}

export const createAdminSession = () => createSession(null, true);

export async function deleteSession(token: string | undefined) {
	if (token) await db.delete(sessions).where(eq(sessions.token, token));
}

/** Resolves a session cookie; refreshes last_seen at most once a minute */
export async function getSession(token: string | undefined) {
	if (!token) return null;
	const cutoff = new Date(Date.now() - SESSION_IDLE_HOURS * 3600e3);
	const [row] = await db
		.select({ s: sessions, op: operators })
		.from(sessions)
		.leftJoin(operators, eq(operators.id, sessions.operatorId))
		.where(eq(sessions.token, token))
		.limit(1);
	if (!row) return null;
	if (row.s.lastSeen < cutoff || (row.op && !row.op.active)) {
		await deleteSession(token);
		return null;
	}
	if (Date.now() - row.s.lastSeen.getTime() > 60e3) {
		await db.update(sessions).set({ lastSeen: new Date() }).where(eq(sessions.token, token));
	}
	return {
		isAdmin: row.s.isAdmin,
		operator: row.op ? ({ id: row.op.id, name: row.op.name, code: row.op.code, canBank: row.op.canBank } as Operator) : null
	};
}

export async function purgeExpiredSessions() {
	const cutoff = new Date(Date.now() - SESSION_IDLE_HOURS * 3600e3);
	await db.delete(sessions).where(lt(sessions.lastSeen, cutoff));
}

/** Writes one row to the activity log; never throws (logging must not break the work) */
export async function logActivity(
	op: Operator | null | undefined,
	action: string,
	ref?: string | null,
	details?: unknown
) {
	try {
		await db.insert(activityLog).values({
			operatorId: op?.id ?? null,
			operatorCode: op?.code ?? null,
			action,
			ref: ref ?? null,
			details: details == null ? null : typeof details === 'string' ? details : JSON.stringify(details)
		});
	} catch (e) {
		console.warn('activity log failed', e);
	}
}

/** Short signature for Pohoda notes, e.g. "JN 30.10.26 14:32" (Prague time) */
export function signature(code: string | null | undefined, at: Date = new Date()) {
	const d = new Intl.DateTimeFormat('cs-CZ', {
		timeZone: 'Europe/Prague',
		day: '2-digit',
		month: '2-digit',
		year: '2-digit',
		hour: '2-digit',
		minute: '2-digit'
	})
		.formatToParts(at)
		.reduce<Record<string, string>>((m, p) => ((m[p.type] = p.value), m), {});
	return `${code || '?'} ${d.day}.${d.month}.${d.year} ${d.hour}:${d.minute}`;
}

export const operatorCount = async () =>
	(await db.select({ n: sql<number>`count(*)::int` }).from(operators).where(and(eq(operators.active, true))))[0]?.n ?? 0;
