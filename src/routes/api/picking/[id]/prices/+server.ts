import { json } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { orders, orderItems } from '$lib/server/db/schema';
import { logActivity } from '$lib/server/auth';
import { planVydejka } from '$lib/server/pohoda';
import { isOrderSending } from '$lib/server/sending';
import { costMarkup, purchaseWithVat } from '$lib/server/pricing';

/** Prices of a picked order before its výdejka: order price, purchase price, custom price (all per piece with VAT) */
export const GET = async ({ params }) => {
	try {
		const { order, lines } = await planVydejka(Number(params.id));
		return json({
			ok: true,
			orderNumber: order.orderNumber,
			customer: order.customerName,
			editable: order.status !== 'SYNCED_TO_POHODA',
			markup: await costMarkup(),
			lines: lines.map((l) => ({
				itemId: l.itemId,
				code: l.code,
				name: l.name,
				qty: l.qty,
				vatRate: l.vatRate,
				priceVat: l.priceVat,
				purchaseVat: purchaseWithVat(l),
				priceOverride: l.priceOverride
			}))
		});
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 404 });
	}
};

/** { prices: [{ itemId, price: number | null }] } – price per piece with VAT; null = back to the order price */
export const POST = async ({ params, request, locals }) => {
	const id = Number(params.id);
	const body = await request.json().catch(() => ({}));
	const list: { itemId: number; price: number | null }[] = Array.isArray(body?.prices) ? body.prices : [];
	const [order] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
	if (!order) return json({ ok: false, error: 'Objednávka nenalezena' }, { status: 404 });
	if (order.status === 'SYNCED_TO_POHODA') return json({ ok: false, error: 'Výdejka už je v Pohodě – ceny už nejde změnit tady, jen v Pohodě' }, { status: 409 });
	if (isOrderSending(id)) return json({ ok: false, error: 'Výdejka se právě vytváří – počkej' }, { status: 409 });
	const changed: string[] = [];
	for (const p of list) {
		const price = p.price == null || (p.price as unknown) === '' ? null : Math.round(Number(p.price) * 100) / 100;
		if (price != null && !(Number.isFinite(price) && price >= 0 && price < 1e6)) return json({ ok: false, error: `Neplatná cena: ${p.price}` }, { status: 400 });
		const [row] = await db
			.update(orderItems)
			.set({ priceOverride: price })
			.where(and(eq(orderItems.id, Number(p.itemId)), eq(orderItems.orderId, id)))
			.returning({ id: orderItems.id });
		if (row) changed.push(`${p.itemId}=${price ?? 'puvodni'}`);
	}
	await logActivity(locals.operator, 'order_prices', order.orderNumber, { changed });
	return json({ ok: true, changed: changed.length });
};
