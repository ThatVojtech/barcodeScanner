/**
 * Working time of the warehouse staff (docházka).
 * - the first PIN login starts a shift; the scanner locks itself whenever the screen goes off and the
 *   worker logs in again many times a day – those logins only continue the open shift
 * - the shift ends with "Končím – jdu domů" (tap the initials bottom right)
 * - a shift left open for more than STALE_HOURS is closed at the worker's last activity and marked
 *   "auto" (forgotten) so it can be checked and corrected in the admin
 */
import { and, desc, eq, gte, isNull, lt, sql, asc } from 'drizzle-orm';
import { db } from './db';
import { activityLog, operators, workShifts } from './db/schema';
import { logActivity, type Operator } from './auth';

const STALE_HOURS = 16;

async function openShift(operatorId: number) {
	const [s] = await db
		.select()
		.from(workShifts)
		.where(and(eq(workShifts.operatorId, operatorId), isNull(workShifts.endAt)))
		.orderBy(desc(workShifts.startAt))
		.limit(1);
	return s ?? null;
}

/** last thing the worker did after `from` (any activity – scans, logins…), else the start */
async function lastActivity(operatorId: number, from: Date) {
	const [r] = await db
		.select({ at: sql<Date | null>`max(${activityLog.createdAt})` })
		.from(activityLog)
		.where(and(eq(activityLog.operatorId, operatorId), gte(activityLog.createdAt, from), lt(activityLog.createdAt, new Date(from.getTime() + STALE_HOURS * 3600e3))));
	const at = r?.at ? new Date(r.at) : null;
	return at && at > from ? at : from;
}

/** Closes forgotten shifts (older than STALE_HOURS) at the worker's last activity */
export async function closeStaleShifts() {
	const cutoff = new Date(Date.now() - STALE_HOURS * 3600e3);
	const stale = await db.select().from(workShifts).where(and(isNull(workShifts.endAt), lt(workShifts.startAt, cutoff)));
	for (const s of stale) {
		await db
			.update(workShifts)
			.set({ endAt: await lastActivity(s.operatorId, s.startAt), endKind: 'auto' })
			.where(and(eq(workShifts.id, s.id), isNull(workShifts.endAt)));
	}
	return stale.length;
}

/** On every PIN login: starts a shift unless one is already running */
export async function ensureShift(op: Operator) {
	await closeStaleShifts();
	const open = await openShift(op.id);
	if (open) return { shift: open, started: false };
	const [shift] = await db.insert(workShifts).values({ operatorId: op.id, operatorCode: op.code, startAt: new Date() }).returning();
	await logActivity(op, 'shift_start');
	return { shift, started: true };
}

export async function currentShift(operatorId: number) {
	const s = await openShift(operatorId);
	if (!s || Date.now() - s.startAt.getTime() > STALE_HOURS * 3600e3) return null;
	return s;
}

/** "Končím – jdu domů" */
export async function endShift(op: Operator) {
	const s = await openShift(op.id);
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
	return db
		.select({ s: workShifts, name: operators.name })
		.from(workShifts)
		.leftJoin(operators, eq(operators.id, workShifts.operatorId))
		.where(isNull(workShifts.endAt))
		.orderBy(asc(workShifts.startAt));
}
