/**
 * Working time of the warehouse staff (docházka).
 * - the first PIN login of the day starts a shift; the scanner locks itself whenever the screen goes off
 *   and the worker logs in again many times a day – those logins only continue the running shift
 * - the shift ends with "Končím – jdu domů" (tap the initials bottom right)
 * - nothing is made up: a shift from an earlier day that was not ended is never counted on. At the next
 *   login a new shift starts right away and the scanner asks "Včera jsi začala v 8:05 – v kolik jsi skončila?"
 *   (state 'pending'). "Nevím" leaves it for the admin (state 'unknown').
 * - settings (admin): usual start / end of the shift, and whether an arrival before the start counts from the start
 *
 * end_kind: null = running · manual = Končím · asked = answered next day · unknown = worker didn't know ·
 *           pending = waiting for the answer · admin = set in the admin
 */
import { and, desc, eq, gte, isNull, lt, sql, asc } from 'drizzle-orm';
import { db } from './db';
import { activityLog, appMeta, operators, workShifts } from './db/schema';
import { logActivity, type Operator } from './auth';

// ---------- settings

export type ShiftSettings = { start: string; end: string; clampEarly: boolean };
const DEFAULTS: ShiftSettings = { start: '08:00', end: '16:30', clampEarly: false };

export async function shiftSettings(): Promise<ShiftSettings> {
	const [r] = await db.select().from(appMeta).where(eq(appMeta.key, 'shift_settings')).limit(1);
	try {
		return { ...DEFAULTS, ...(r ? JSON.parse(r.value) : {}) };
	} catch {
		return DEFAULTS;
	}
}
export async function setShiftSettings(v: ShiftSettings) {
	await db
		.insert(appMeta)
		.values({ key: 'shift_settings', value: JSON.stringify(v) })
		.onConflictDoUpdate({ target: appMeta.key, set: { value: JSON.stringify(v) } });
}
/** "1630" / "16:30" / "8" / "830" → "16:30" (null if not a time) */
export function normTime(t: string): string | null {
	const txt = t.trim();
	let h: string, m: string;
	const colon = txt.match(/^(\d{1,2})[:.,](\d{2})$/);
	if (colon) [h, m] = [colon[1], colon[2]];
	else if (/^\d{1,4}$/.test(txt)) [h, m] = txt.length <= 2 ? [txt, '00'] : [txt.slice(0, -2), txt.slice(-2)];
	else return null;
	const hh = Number(h);
	const mm = Number(m);
	if (hh > 23 || mm > 59) return null;
	return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

// ---------- shifts

const today = () => pragueDay(new Date());

/** running shift = no end, not waiting for an answer, started today */
async function runningShift(operatorId: number) {
	const [s] = await db
		.select()
		.from(workShifts)
		.where(and(eq(workShifts.operatorId, operatorId), isNull(workShifts.endAt), isNull(workShifts.endKind)))
		.orderBy(desc(workShifts.startAt))
		.limit(1);
	return s && pragueDay(s.startAt) === today() ? s : null;
}

/** last activity of the worker on the shift's day (a hint for the question) */
async function lastActivity(operatorId: number, from: Date) {
	const dayEnd = pragueDate(pragueDay(from), '23:59')!;
	const [r] = await db
		.select({ at: sql<string | null>`max(${activityLog.createdAt})` })
		.from(activityLog)
		.where(and(eq(activityLog.operatorId, operatorId), gte(activityLog.createdAt, from), lt(activityLog.createdAt, dayEnd)));
	const v = r?.at as unknown;
	const at = v instanceof Date ? v : v ? new Date(String(v).replace(' ', 'T') + (/[zZ]|[+-]\d\d(:?\d\d)?$/.test(String(v)) ? '' : 'Z')) : null;
	return at && at > from ? at : null;
}

/** shifts of earlier days left without an end → waiting for the worker's answer */
async function markForgotten(operatorId?: number) {
	const startOfToday = pragueDate(today(), '00:00')!;
	await db
		.update(workShifts)
		.set({ endKind: 'pending' })
		.where(and(isNull(workShifts.endAt), isNull(workShifts.endKind), lt(workShifts.startAt, startOfToday), operatorId ? eq(workShifts.operatorId, operatorId) : undefined));
}
export const markForgottenShifts = () => markForgotten();

/** On every PIN login: starts today's shift unless one is already running */
export async function ensureShift(op: Operator) {
	await markForgotten(op.id);
	const open = await runningShift(op.id);
	if (open) return { shift: open, started: false };
	const now = new Date();
	const set = await shiftSettings();
	const usual = pragueDate(today(), set.start);
	const startAt = set.clampEarly && usual && now < usual ? usual : now;
	const [shift] = await db.insert(workShifts).values({ operatorId: op.id, operatorCode: op.code, startAt, loginAt: now }).returning();
	await logActivity(op, 'shift_start');
	return { shift, started: true };
}

export const currentShift = (operatorId: number) => runningShift(operatorId);

/** The newest forgotten shift the worker should tell the end of (older ones are left for the admin) */
export async function pendingQuestion(operatorId: number) {
	const [s] = await db
		.select()
		.from(workShifts)
		.where(and(eq(workShifts.operatorId, operatorId), eq(workShifts.endKind, 'pending')))
		.orderBy(desc(workShifts.startAt))
		.limit(1);
	if (!s) return null;
	const set = await shiftSettings();
	const last = await lastActivity(operatorId, s.startAt);
	const day = pragueDay(s.startAt);
	const yesterday = pragueDay(new Date(Date.now() - 864e5));
	const dayWord =
		day === yesterday ? 'Včera' : `${s.startAt.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague', weekday: 'long' }).replace(/^./, (c) => c.toUpperCase())} ${s.startAt.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric' })}`;
	return { id: s.id, day, dayWord, start: pragueHm(s.startAt), lastActivity: last ? pragueHm(last) : null, usualEnd: set.end };
}

/** The worker's answer: end "16:30" (and maybe a corrected start), or null = doesn't know (left for the admin) */
export async function answerPending(op: Operator, id: number, time: string | null, startTime?: string | null) {
	const [s] = await db.select().from(workShifts).where(and(eq(workShifts.id, id), eq(workShifts.operatorId, op.id), eq(workShifts.endKind, 'pending'))).limit(1);
	if (!s) throw new Error('Tahle směna už je vyřešená');
	if (time === null) {
		await db.update(workShifts).set({ endKind: 'unknown' }).where(eq(workShifts.id, s.id));
		await logActivity(op, 'shift_end', null, { shift: s.id, unknown: true });
		return null;
	}
	const t = normTime(time);
	if (!t) throw new Error('Napiš čas konce, třeba 1630 = 16:30');
	let start = s.startAt;
	if (startTime && normTime(startTime) !== pragueHm(s.startAt)) {
		const st = normTime(startTime);
		if (!st) throw new Error('Napiš čas začátku, třeba 805 = 8:05');
		start = pragueDate(pragueDay(s.startAt), st)!;
	}
	const end = pragueDate(pragueDay(s.startAt), t)!;
	if (end <= start) throw new Error(`Konec musí být po začátku (${pragueHm(start)})`);
	if (end.getTime() > Date.now()) throw new Error('Ten čas ještě nebyl');
	const corrected = start.getTime() !== s.startAt.getTime();
	const [done] = await db
		.update(workShifts)
		.set({
			startAt: start,
			endAt: end,
			endKind: 'asked',
			note: corrected ? [s.note, `začátek opraven skladníkem (původně ${pragueHm(s.startAt)})`].filter(Boolean).join('; ') : s.note
		})
		.where(eq(workShifts.id, s.id))
		.returning();
	await logActivity(op, 'shift_end', null, { shift: s.id, asked: t, start: corrected ? pragueHm(start) : undefined, minutes: Math.round((end.getTime() - start.getTime()) / 60000) });
	return done;
}

/** "Končím – jdu domů" */
export async function endShift(op: Operator) {
	const s = await runningShift(op.id);
	if (!s) return null;
	const [done] = await db.update(workShifts).set({ endAt: new Date(), endKind: 'manual' }).where(eq(workShifts.id, s.id)).returning();
	await logActivity(op, 'shift_end', null, { minutes: Math.round((done.endAt!.getTime() - done.startAt.getTime()) / 60000) });
	return done;
}

// ---------- admin

/** Prague wall-clock "2026-11-15" + "07:30" → Date */
export function pragueDate(day: string, time: string) {
	const [y, m, d] = day.split('-').map(Number);
	const [hh, mm] = time.split(':').map(Number);
	if (![y, m, d, hh, mm].every(Number.isFinite)) return null;
	const guess = Date.UTC(y, m - 1, d, hh, mm);
	// offset of Prague at that moment (CET +1 / CEST +2)
	const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Prague', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
		.formatToParts(new Date(guess))
		.reduce<Record<string, string>>((a, p) => ((a[p.type] = p.value), a), {});
	const asLocal = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
	return new Date(guess - (asLocal - guess));
}

export const pragueDay = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' }); // 2026-11-15
export const pragueHm = (d: Date) => d.toLocaleTimeString('cs-CZ', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit' });

/** Shifts starting in a month ("2026-11"), oldest first */
export async function shiftsOfMonth(month: string) {
	const [y, m] = month.split('-').map(Number);
	const from = pragueDate(`${y}-${String(m).padStart(2, '0')}-01`, '00:00')!;
	const ny = m === 12 ? y + 1 : y;
	const nm = m === 12 ? 1 : m + 1;
	const to = pragueDate(`${ny}-${String(nm).padStart(2, '0')}-01`, '00:00')!;
	return db
		.select({ s: workShifts, name: operators.name })
		.from(workShifts)
		.leftJoin(operators, eq(operators.id, workShifts.operatorId))
		.where(and(gte(workShifts.startAt, from), lt(workShifts.startAt, to)))
		.orderBy(asc(workShifts.startAt));
}

export async function openShiftsNow() {
	await markForgotten();
	return db
		.select({ s: workShifts, name: operators.name })
		.from(workShifts)
		.leftJoin(operators, eq(operators.id, workShifts.operatorId))
		.where(and(isNull(workShifts.endAt), isNull(workShifts.endKind)))
		.orderBy(asc(workShifts.startAt));
}
