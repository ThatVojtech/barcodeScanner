import { json } from '@sveltejs/kit';
import { answerPending } from '$lib/server/shifts';

/** { id, time: "16:30", start?: "8:05" } or { id, unknown: true } – end of a forgotten shift, told by the worker */
export const POST = async ({ request, locals }) => {
	if (!locals.operator) return json({ ok: false, error: 'Nepřihlášen' }, { status: 401 });
	const b = await request.json().catch(() => ({}));
	try {
		const s = await answerPending(locals.operator, Number(b.id), b.unknown ? null : String(b.time ?? ''), b.start ? String(b.start) : null);
		return json({ ok: true, minutes: s?.endAt ? Math.round((s.endAt.getTime() - s.startAt.getTime()) / 60000) : null });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 400 });
	}
};
