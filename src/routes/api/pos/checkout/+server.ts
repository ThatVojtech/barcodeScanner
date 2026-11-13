import { json } from '@sveltejs/kit';
import { enqueuePosOrder, createPosOrder, checkPohodaStatus } from '$lib/server/pohoda';
import { logActivity } from '$lib/server/auth';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { partners } from '$lib/server/db/schema';

/**
 * POS step 1 ("Zaplatit" → payment method): saves the sale locally and creates the order (with that method) in Pohoda.
 * Returns the order number, used as VS for QR / card. The payment follows via /api/pos/sale/[id].
 */
export const POST = async ({ request, locals }) => {
	const b = await request.json();
	const payload = {
		operatorCode: locals.operator?.code ?? null,
		// chosen before the order is created, so the order in Pohoda has it (forma úhrady)
		paymentMethod: ['cash', 'card', 'qr'].includes(b.paymentMethod) ? String(b.paymentMethod) : 'pending',
		tier: String(b.tier || 'moc'),
		customerName: b.customerName ? String(b.customerName) : undefined,
		partnerId: Number(b.partnerId) || null,
		items: Array.isArray(b.items)
			? b.items.map((i: Record<string, unknown>) => ({
					code: String(i.code),
					name: String(i.name),
					qty: Number(i.qty) || 1,
					unitPriceWithVat: Number(i.unitPriceWithVat) || 0,
					vatRate: Number(i.vatRate ?? 12)
				}))
			: []
	};

	if (payload.partnerId) {
		const [p] = await db.select().from(partners).where(eq(partners.id, payload.partnerId)).limit(1);
		if (!p) return json({ ok: false, error: 'Zákazník nenalezen – vyber ho znovu' }, { status: 400 });
		payload.customerName = p.name;
	}

	let row;
	try {
		row = await enqueuePosOrder(payload);
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 400 });
	}
	const total = Math.round(row.totalWithVat * 100) / 100;

	if (await checkPohodaStatus()) {
		try {
			const r = await createPosOrder(row);
			const vs = r.orderNumber.replace(/\D/g, '').slice(-10);
			await logActivity(locals.operator, 'pos_sale', r.orderNumber, { step: 'order', total });
			return json({ ok: true, saleId: row.id, orderNumber: r.orderNumber, vs, total, offline: false });
		} catch (e) {
			// Order may or may not exist – the queue checks by external id before sending again
			return json({ ok: true, saleId: row.id, orderNumber: null, vs: null, total, offline: true, error: (e as Error).message });
		}
	}
	return json({ ok: true, saleId: row.id, orderNumber: null, vs: null, total, offline: true });
};
