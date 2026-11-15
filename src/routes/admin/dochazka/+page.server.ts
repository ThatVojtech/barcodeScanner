import { fail } from '@sveltejs/kit';
import { asc, eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { operators, workShifts } from '$lib/server/db/schema';
import { logActivity } from '$lib/server/auth';
import { closeStaleShifts, openShiftsNow, pragueDate, pragueDay, pragueHm, shiftsOfMonth } from '$lib/server/shifts';

const thisMonth = () => pragueDay(new Date()).slice(0, 7);

export const load = async ({ url }) => {
	await closeStaleShifts();
	const m = url.searchParams.get('m');
	const month = m && /^\d{4}-\d{2}$/.test(m) ? m : thisMonth();
	const now = Date.now();
	const [rows, open, ops] = await Promise.all([
		shiftsOfMonth(month),
		openShiftsNow(),
		db.select({ id: operators.id, name: operators.name, code: operators.code, active: operators.active }).from(operators).orderBy(asc(operators.name))
	]);
	const shift = (r: (typeof rows)[number]) => {
		const end = r.s.endAt ?? null;
		const minutes = Math.round(((end ? end.getTime() : now) - r.s.startAt.getTime()) / 60000);
		return {
			id: r.s.id,
			operatorId: r.s.operatorId,
			day: pragueDay(r.s.startAt),
			weekday: r.s.startAt.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague', weekday: 'short' }),
			start: pragueHm(r.s.startAt),
			end: end ? pragueHm(end) : null,
			endDay: end ? pragueDay(end) : null,
			minutes,
			running: !end,
			endKind: r.s.endKind,
			edited: r.s.edited,
			note: r.s.note
		};
	};
	const byOp = new Map<number, { id: number; name: string; code: string; shifts: ReturnType<typeof shift>[]; minutes: number; days: number }>();
	for (const r of rows) {
		const sh = shift(r);
		const o = byOp.get(r.s.operatorId) ?? { id: r.s.operatorId, name: r.name ?? r.s.operatorCode, code: r.s.operatorCode, shifts: [], minutes: 0, days: 0 };
		o.shifts.push(sh);
		o.minutes += sh.minutes;
		byOp.set(r.s.operatorId, o);
	}
	for (const o of byOp.values()) o.days = new Set(o.shifts.map((x) => x.day)).size;
	return {
		month,
		people: [...byOp.values()].sort((a, b) => a.name.localeCompare(b.name, 'cs')),
		now: open.map((r) => ({ name: r.name ?? r.s.operatorCode, code: r.s.operatorCode, start: pragueHm(r.s.startAt), minutes: Math.round((now - r.s.startAt.getTime()) / 60000) })),
		operators: ops.filter((o) => o.active),
		today: pragueDay(new Date())
	};
};

/** "07:30" + day (+ end day when the end is after midnight) → Date */
function times(f: FormData) {
	const day = String(f.get('day') ?? '');
	const start = pragueDate(day, String(f.get('start') ?? ''));
	const endTxt = String(f.get('end') ?? '').trim();
	let end = endTxt ? pragueDate(day, endTxt) : null;
	if (start && end && end <= start) end = new Date(end.getTime() + 864e5); // ended after midnight
	return { start, end, endTxt };
}

export const actions = {
	edit: async ({ request }) => {
		const f = await request.formData();
		const id = Number(f.get('id'));
		const { start, end, endTxt } = times(f);
		if (!start || (endTxt && !end)) return fail(400, { msg: '⚠ Špatný čas – piš třeba 7:30' });
		if (end && end.getTime() - start.getTime() > 20 * 3600e3) return fail(400, { msg: '⚠ Směna delší než 20 hodin – zkontroluj časy' });
		const [old] = await db.select().from(workShifts).where(eq(workShifts.id, id)).limit(1);
		if (!old) return fail(404, { msg: '⚠ Směna nenalezena' });
		await db
			.update(workShifts)
			.set({ startAt: start, endAt: end, endKind: end ? (old.endAt && old.endAt.getTime() === end.getTime() ? old.endKind : 'admin') : null, edited: true, note: String(f.get('note') ?? '').trim() || null })
			.where(eq(workShifts.id, id));
		await logActivity(null, 'shift_edit', old.operatorCode, { id, from: [old.startAt, old.endAt], to: [start, end] });
		return { msg: '✔ Uloženo' };
	},
	add: async ({ request }) => {
		const f = await request.formData();
		const opId = Number(f.get('operator'));
		const [op] = await db.select().from(operators).where(eq(operators.id, opId)).limit(1);
		if (!op) return fail(400, { msg: '⚠ Vyber skladníka' });
		const { start, end } = times(f);
		if (!start || !end) return fail(400, { msg: '⚠ Vyplň den, příchod i odchod' });
		await db.insert(workShifts).values({ operatorId: op.id, operatorCode: op.code, startAt: start, endAt: end, endKind: 'admin', edited: true, note: String(f.get('note') ?? '').trim() || null });
		await logActivity(null, 'shift_edit', op.code, { added: [start, end] });
		return { msg: '✔ Směna přidána' };
	},
	remove: async ({ request }) => {
		const f = await request.formData();
		const id = Number(f.get('id'));
		const [old] = await db.select().from(workShifts).where(eq(workShifts.id, id)).limit(1);
		if (!old) return fail(404, { msg: '⚠ Směna nenalezena' });
		await db.delete(workShifts).where(eq(workShifts.id, id));
		await logActivity(null, 'shift_edit', old.operatorCode, { deleted: [old.startAt, old.endAt] });
		return { msg: 'Směna smazána' };
	}
};
