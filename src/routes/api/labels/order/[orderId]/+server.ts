import { json } from '@sveltejs/kit';
import { getOrder } from '$lib/server/wms';
import { asLang, labelPrintSize, labelsForProducts } from '$lib/server/labels';

/** Czech (?lang=cz) or Slovak (?lang=sk) labels for the products of a picking order */
export const GET = async ({ params, url }) => {
	const order = await getOrder(Number(params.orderId));
	if (!order) return json({ ok: false, error: 'Objednávka nenalezena' }, { status: 404 });
	const items = order.items.filter((i) => !i.removed);
	const ls = new Map((await labelsForProducts(items.map((i) => i.productId), asLang(url.searchParams.get('lang')))).map((l) => [l.productId, l]));
	const rows = items
		.filter((i) => ls.has(i.productId))
		.map((i) => {
			const l = ls.get(i.productId)!;
			return { productId: i.productId, name: i.product.name, qty: i.requestedQty, picked: i.pickedQty, labelId: l.labelId, title: l.title, paras: l.paras, confirmed: l.status === 'confirmed' };
		});
	// products without a label – a label can be chosen for them right here
	const seen = new Set<number>();
	const without = items
		.filter((i) => !ls.has(i.productId) && !seen.has(i.productId) && seen.add(i.productId))
		.map((i) => ({ productId: i.productId, name: i.product.name, qty: i.requestedQty }));
	return json({ ok: true, size: labelPrintSize(), items: rows, without });
};
