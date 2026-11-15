import { json } from '@sveltejs/kit';
import { OPERATOR_COOKIE, deleteSession, logActivity } from '$lib/server/auth';
import { endShift } from '$lib/server/shifts';

/** "Končím – jdu domů": ends the working time and logs out */
export const POST = async ({ cookies, locals }) => {
	if (!locals.operator) return json({ ok: false, error: 'Nepřihlášen' }, { status: 401 });
	const s = await endShift(locals.operator);
	await logActivity(locals.operator, 'logout');
	await deleteSession(cookies.get(OPERATOR_COOKIE));
	cookies.delete(OPERATOR_COOKIE, { path: '/' });
	return json({ ok: true, start: s?.startAt ?? null, end: s?.endAt ?? null });
};
