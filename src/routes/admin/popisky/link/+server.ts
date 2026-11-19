import { json } from '@sveltejs/kit';
import { asLang, relink } from '$lib/server/labels';
import { logActivity } from '$lib/server/auth';

/** Admin: { productId, labelId | null, group, lang } */
export const POST = async ({ request }) => {
	const b = await request.json().catch(() => ({}));
	const productId = Number(b.productId);
	if (!productId) return json({ ok: false, error: 'Chybí produkt' }, { status: 400 });
	const lang = asLang(b.lang);
	try {
		const n = await relink(productId, b.labelId ? Number(b.labelId) : null, Boolean(b.group), lang);
		await logActivity(null, 'label_link', String(productId), { labelId: b.labelId ?? null, products: n, admin: true, lang });
		return json({ ok: true, products: n });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 400 });
	}
};
