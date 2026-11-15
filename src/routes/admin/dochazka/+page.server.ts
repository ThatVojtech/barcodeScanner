import { fail } from '@sveltejs/kit';
import { asc, eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { operators, workShifts } from '$lib/server/db/schema';
import { logActivity } from '$lib/server/auth';
import { markForgottenShifts, normTime, openShiftsNow, pragueDate, pragueDay, pragueHm, setShiftSettings, shiftSettings, shiftsOfMonth } from '$lib/server/shifts';

const thisMonth = () => pragueDay(new Date()).slice(0, 7);

export const load = async ({ url }) => {
	await markForgottenShifts();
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
		const running = !end && !r.s.endKind;
		// a shift without an end is counted only while it runs today – never made up
		const minutes = end ? Math.round((end.getTime() - r.s.startAt.getTime()) / 60000) : running ? Math.round((now - r.s.startAt.getTime()) / 60000) : 0;
		return {
			id: r.s.id,
			operatorId: r.s.operatorId,
			day: pragueDay(r.s.startAt),
			weekday: r.s.startAt.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague', weekday: 'short' }),
			start: pragueHm(r.s.startAt),
			end: end ? pragueHm(end) : null,
			endDay: end ? pragueDay(end) : null,
			minutes,
			running,
			login: r.s.loginAt && r.s.loginAt.getTime() !== r.s.startAt.getTime() ? pragueHm(r.s.loginAt) : null,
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
		settings: await shiftSettings(),
		missing: [...byOp.values()].reduce((n, o) => n + o.shifts.filter((x) => !x.end && !x.running).length, 0),
		today: pragueDay(new Date())
	};
};

/** "07:30" + day (+ end day when the end is after midnight) → Date */
function times(f: FormData) {
	const day = String(f.get('day') ?? '');
	const st = normTime(String(f.get('start') ?? ''));
	const start = st ? pragueDate(day, st) : null;
	const endTxt = String(f.get('end') ?? '').trim();
	const et = endTxt ? normTime(endTxt) : null;
	let end = et ? pragueDate(day, et) : null;
	if (start && end && end <= start) end = new Date(end.getTime() + 864e5); // ended after midnight
	return { start, end, endTxt };
}

export const actions = {
	settings: async ({ request }) => {
		const f = await request.formData();
		const start = normTime(String(f.get('start') ?? ''));
		const end = normTime(String(f.get('end') ?? ''));
		if (!start || !end) return fail(400, { msg: '⚠ Špatný čas – piš třeba 8:00' });
		await setShiftSettings({ start, end, clampEarly: f.get('clampEarly') === 'on' });
		return { msg: '✔ Nastavení uloženo' };
	},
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
			.set({
				startAt: start,
				endAt: end,
				// without an end: today's shift keeps running, an older one stays "unknown" (not counted)
				endKind: end ? (old.endAt && old.endAt.getTime() === end.getTime() ? old.endKind : 'admin') : pragueDay(start) === pragueDay(new Date()) ? null : 'unknown',
				edited: true,
				note: String(f.get('note') ?? '').trim() || null
			})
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
