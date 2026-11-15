import { json } from '@sveltejs/kit';
import { relink } from '$lib/server/labels';
import { logActivity } from '$lib/server/auth';

/** { productId, labelId | null, group } – the scanner's "Změnit popisek" (confirmed right away) */
export const POST = async ({ request, locals }) => {
	const b = await request.json().catch(() => ({}));
	const productId = Number(b.productId);
	if (!productId) return json({ ok: false, error: 'Chybí produkt' }, { status: 400 });
	const n = await relink(productId, b.labelId ? Number(b.labelId) : null, Boolean(b.group));
	await logActivity(locals.operator, 'label_link', String(productId), { labelId: b.labelId ?? null, products: n });
	return json({ ok: true, products: n });
};
