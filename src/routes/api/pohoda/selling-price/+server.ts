import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { products, shopItems } from '$lib/server/db/schema';
import { writeSellingPrice } from '$lib/server/pohoda';
import { logActivity } from '$lib/server/auth';

/**
 * Overwrites ONLY the selling price of one card in Pohoda with the e-shop price (body: { code }).
 * The price is taken from the server's copy of the e-shop feed, never from the request.
 */
export const POST = async ({ request, locals }) => {
	const { code } = await request.json().catch(() => ({}));
	if (!code) return json({ ok: false, error: 'Chybí kód produktu' }, { status: 400 });

	const [prod] = await db.select().from(products).where(eq(products.code, String(code))).limit(1);
	const [shop] = await db.select().from(shopItems).where(eq(shopItems.code, String(code))).limit(1);
	if (!prod) return json({ ok: false, error: 'Produkt není ve WMS' }, { status: 404 });
	if (!shop || !(shop.priceVat > 0)) return json({ ok: false, error: 'E-shop pro tento produkt nemá cenu' }, { status: 404 });
	if (shop.vatRate && shop.vatRate !== prod.vatRate)
		return json({ ok: false, error: `Jiné DPH v e-shopu (${shop.vatRate} %) a v Pohodě (${prod.vatRate} %) – cenu nepřepisuji` }, { status: 409 });

	const oldWithVat = Math.round(prod.sellingPrice * (1 + prod.vatRate / 100) * 100) / 100;
	const newNoVat = Math.round((shop.priceVat / (1 + prod.vatRate / 100)) * 100) / 100;
	try {
		const card = await writeSellingPrice(prod.pohodaId, prod.code, newNoVat);
		await logActivity(locals.operator, 'price_update', prod.code, {
			old: `${oldWithVat} Kč s DPH`,
			new: `${shop.priceVat} Kč s DPH (${newNoVat} bez DPH)`
		});
		return json({ ok: true, sellingPrice: card.sellingPrice, withVat: shop.priceVat });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
