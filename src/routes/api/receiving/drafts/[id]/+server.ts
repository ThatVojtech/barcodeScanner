import { json } from '@sveltejs/kit';
import { cancelDraft, DraftError, getDraft } from '$lib/server/receiving';
import { logActivity } from '$lib/server/auth';

export const GET = async ({ params }) => {
	const d = await getDraft(Number(params.id));
	if (!d) return json({ ok: false, error: 'Příjemka nenalezena' }, { status: 404 });
	return json({ ok: true, ...d });
};

/** Cancel the draft (nothing is received) */
export const DELETE = async ({ params, locals }) => {
	try {
		const row = await cancelDraft(Number(params.id), locals.operator);
		await logActivity(locals.operator, 'receiving_draft', `zrušena #${row.id}`);
		return json({ ok: true });
	} catch (e) {
		const status = e instanceof DraftError ? e.status : 500;
		return json({ ok: false, error: (e as Error).message }, { status });
	}
};
