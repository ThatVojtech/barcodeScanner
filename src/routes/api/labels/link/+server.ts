import { json } from '@sveltejs/kit';
import { asLang, relink } from '$lib/server/labels';
import { logActivity } from '$lib/server/auth';

/** { productId, labelId | null, group, lang } – the scanner's "Změnit popisek" (confirmed right away) */
export const POST = async ({ request, locals }) => {
	const b = await request.json().catch(() => ({}));
	const productId = Number(b.productId);
	if (!productId) return json({ ok: false, error: 'Chybí produkt' }, { status: 400 });
	const lang = asLang(b.lang);
	try {
		const n = await relink(productId, b.labelId ? Number(b.labelId) : null, Boolean(b.group), lang);
		await logActivity(locals.operator, 'label_link', String(productId), { labelId: b.labelId ?? null, products: n, lang });
		return json({ ok: true, products: n });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 400 });
	}
};
