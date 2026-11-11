import { json } from '@sveltejs/kit';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { orders, shipments } from '$lib/server/db/schema';
import { createGlsParcel, deleteGlsParcel, glsEnabled, type GlsRecipient } from '$lib/server/gls';
import { pohodaOrderContact, pohodaOrderTotal } from '$lib/server/pohoda';
import { cardPaymentForOrder } from '$lib/server/comgate';
import { queueZpl, reprintJob } from '$lib/server/printing';
import { logActivity } from '$lib/server/auth';
import { deliveryOf } from '$lib/orderExtras';

async function loadOrder(id: number) {
	const [o] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
	if (!o) throw new Error('Objednávka nenalezena');
	return o;
}

/** Recipient (delivery address, else billing) and cash on delivery, read fresh from Pohoda */
async function prepare(o: Awaited<ReturnType<typeof loadOrder>>) {
	const c = await pohodaOrderContact(o.pohodaOrderId);
	const a = c.delivery && c.delivery.street ? c.delivery : c.billing;
	const recipient: GlsRecipient = {
		name: [a.company, a.name].filter(Boolean).filter((v, i, arr) => arr.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i).join(' – ') || o.customerName,
		street: a.street,
		city: a.city,
		zip: a.zip,
		country: a.country || 'CZ',
		phone: c.phones[0] ?? '',
		email: c.email
	};
	const card = await cardPaymentForOrder(o.id);
	const isCod = /dob[ií]rk/i.test(o.paymentType ?? '') && !(card?.status === 'PAID');
	const cod = isCod ? (await pohodaOrderTotal(o.pohodaOrderId)).total : 0;
	return { recipient, cod };
}

const active = (orderId: number) =>
	db.select().from(shipments).where(and(eq(shipments.orderId, orderId), eq(shipments.status, 'created'))).orderBy(desc(shipments.id));

export const GET = async ({ params }) => {
	try {
		const o = await loadOrder(Number(params.orderId));
		const delivery = deliveryOf(o.extraLines).map((l) => l.text);
		const list = await active(o.id);
		if (!glsEnabled()) return json({ ok: true, enabled: false, delivery, shipments: list });
		const prep = await prepare(o);
		return json({ ok: true, enabled: true, delivery, ...prep, shipments: list });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};

/**
 * { action: 'create', packages, cod } – GLS parcel + label to the Zebra
 * { action: 'reprint', shipmentId } – the same label again
 * { action: 'cancel', shipmentId } – cancel at GLS (only before it's handed over)
 */
export const POST = async ({ params, request, locals }) => {
	const b = await request.json().catch(() => ({}));
	try {
		const o = await loadOrder(Number(params.orderId));
		if (b.action === 'create') {
			const existing = await active(o.id);
			if (existing.length && !b.another)
				return json({ ok: false, error: `Zásilka už existuje (${existing[0].parcelNumber}) – použij Tisknout znovu`, exists: true }, { status: 409 });
			const delivery = deliveryOf(o.extraLines).map((l) => l.text).join(' ');
			if (/parcel ?shop|výdejn|box/i.test(delivery))
				return json({ ok: false, error: `Doprava „${delivery}“ jde na výdejní místo – to zatím neumíme, zásilku vytvoř v MyGLS` }, { status: 400 });
			const prep = await prepare(o);
			// the cash on delivery shown on the scanner must still match Pohoda
			if (Math.abs(Number(b.cod ?? 0) - prep.cod) > 0.005)
				return json({ ok: false, error: `Dobírka se mezitím změnila na ${prep.cod} Kč – zkontroluj a potvrď znovu`, cod: prep.cod }, { status: 409 });
			const packages = Math.max(1, Math.min(20, Math.trunc(Number(b.packages) || 1)));
			const r = await createGlsParcel({ reference: o.orderNumber, recipient: prep.recipient, packages, cod: prep.cod, content: `Obj. ${o.orderNumber}` });
			const job = r.zpl ? await queueZpl(`GLS ${o.orderNumber} (${packages} ks)`, r.zpl) : null;
			const [s] = await db
				.insert(shipments)
				.values({
					orderId: o.id,
					carrier: 'GLS',
					parcelId: r.parcelId,
					parcelNumber: r.parcelNumbers.join(', '),
					packages,
					cod: prep.cod,
					printJobId: job?.id ?? null,
					operatorCode: locals.operator?.code ?? null
				})
				.returning();
			await logActivity(locals.operator, 'shipment_create', o.orderNumber, { carrier: 'GLS', parcel: s.parcelNumber, packages, cod: prep.cod });
			return json({
				ok: true,
				shipment: s,
				warning: job ? null : 'GLS nevrátil štítek pro Zebru – vytiskni ho z MyGLS'
			});
		}
		const [s] = await db.select().from(shipments).where(and(eq(shipments.id, Number(b.shipmentId)), eq(shipments.orderId, o.id))).limit(1);
		if (!s) return json({ ok: false, error: 'Zásilka nenalezena' }, { status: 404 });
		if (b.action === 'reprint') {
			if (!s.printJobId) return json({ ok: false, error: 'K zásilce není štítek – vytiskni ho z MyGLS' }, { status: 400 });
			await reprintJob(s.printJobId);
			await logActivity(locals.operator, 'shipment_reprint', o.orderNumber, { parcel: s.parcelNumber });
			return json({ ok: true });
		}
		if (b.action === 'cancel') {
			if (s.parcelId) await deleteGlsParcel(s.parcelId);
			await db.update(shipments).set({ status: 'cancelled' }).where(eq(shipments.id, s.id));
			await logActivity(locals.operator, 'shipment_cancel', o.orderNumber, { parcel: s.parcelNumber });
			return json({ ok: true });
		}
		return json({ ok: false, error: 'Neznámá akce' }, { status: 400 });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
