import { json } from '@sveltejs/kit';
import { applyOps, DraftError, getDraft, type DraftOp } from '$lib/server/receiving';

/** Scanner changes (scans, quantity edits, supplier/note); returns the current draft */
export const POST = async ({ params, request, locals }) => {
	const id = Number(params.id);
	try {
		const b = await request.json();
		const ops: DraftOp[] = Array.isArray(b.ops) ? b.ops.slice(0, 500) : [];
		const r = await applyOps(id, ops, locals.operator);
		return json({ ok: true, applied: r.applied, ...(await getDraft(id)) });
	} catch (e) {
		const status = e instanceof DraftError ? e.status : 500;
		return json({ ok: false, closed: status === 409, error: (e as Error).message }, { status });
	}
};
