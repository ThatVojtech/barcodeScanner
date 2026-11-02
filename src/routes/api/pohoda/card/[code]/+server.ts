import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { products } from '$lib/server/db/schema';
import { checkPohodaStatus, refreshProductFromPohoda } from '$lib/server/pohoda';

/**
 * Live check of one stock card in Pohoda (read-only) right after a product is scanned:
 * stock, reservations and prices are refreshed in the local DB and returned.
 */
export const GET = async ({ params }) => {
	const code = params.code.trim();
	const [local] = await db.select().from(products).where(eq(products.code, code)).limit(1);
	if (!local) return json({ ok: false, error: 'Neznámý produkt' }, { status: 404 });
	if (!(await checkPohodaStatus())) return json({ ok: false, offline: true, since: local.updatedAt });
	try {
		const card = await refreshProductFromPohoda(code);
		if (!card) return json({ ok: false, error: 'Karta v Pohodě nenalezena' }, { status: 404 });
		return json({
			ok: true,
			product: {
				stockQuantity: card.stockQuantity,
				reservedQuantity: card.reservedQuantity,
				purchasingPrice: card.purchasingPrice,
				weightedPurchasePrice: card.weightedPurchasePrice,
				sellingPrice: card.sellingPrice,
				vatRate: card.vatRate
			},
			pohodaEan: card.ean || null,
			// someone (e.g. the Shoptet connector) changed the EAN on the card since we last knew it
			eanChanged: (card.ean || null) !== (local.pohodaEan || null)
		});
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
