import { json } from '@sveltejs/kit';
import { relink } from '$lib/server/labels';
import { logActivity } from '$lib/server/auth';

/** Admin: { productId, labelId | null, group } */
export const POST = async ({ request }) => {
	const b = await request.json().catch(() => ({}));
	const productId = Number(b.productId);
	if (!productId) return json({ ok: false, error: 'Chybí produkt' }, { status: 400 });
	const n = await relink(productId, b.labelId ? Number(b.labelId) : null, Boolean(b.group));
	await logActivity(null, 'label_link', String(productId), { labelId: b.labelId ?? null, products: n, admin: true });
	return json({ ok: true, products: n });
};
