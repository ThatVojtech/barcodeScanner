import { json } from '@sveltejs/kit';
import { queueLabelPrints } from '$lib/server/labels';

/** Test print from the admin: { items: [{ labelId, copies, png }] } */
export const POST = async ({ request }) => {
	const b = await request.json().catch(() => ({}));
	try {
		const n = await queueLabelPrints(Array.isArray(b.items) ? b.items : [], 'admin');
		return json({ ok: true, jobs: n });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 400 });
	}
};
