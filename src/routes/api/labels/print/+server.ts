import { json } from '@sveltejs/kit';
import { queueLabelPrints } from '$lib/server/labels';
import { logActivity } from '$lib/server/auth';

/** { items: [{ productId, labelId, copies, png }], order? } → print jobs for the TJ45 */
export const POST = async ({ request, locals }) => {
	const b = await request.json().catch(() => ({}));
	try {
		const n = await queueLabelPrints(Array.isArray(b.items) ? b.items : [], locals.operator?.code ?? '');
		const copies = (b.items as { copies: number }[]).reduce((s, i) => s + Number(i.copies), 0);
		await logActivity(locals.operator, 'labels_print', String(b.order ?? ''), { labels: n, copies });
		return json({ ok: true, jobs: n, copies });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 400 });
	}
};
