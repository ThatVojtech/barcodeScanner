import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { posQueue } from '$lib/server/db/schema';
import { startCardPayment } from '$lib/server/comgate';
import { logActivity } from '$lib/server/auth';

/** Pokladna: send the sale's amount and order number to the card terminal */
export const POST = async ({ request, locals }) => {
	const b = await request.json().catch(() => ({}));
	const saleId = Number(b.saleId);
	const [sale] = await db.select().from(posQueue).where(eq(posQueue.id, saleId)).limit(1);
	if (!sale) return json({ ok: false, error: 'Prodej nenalezen' }, { status: 404 });
	if (sale.paid) return json({ ok: false, error: 'Prodej už je zaplacený' }, { status: 409 });
	try {
		// amount and number come from the server, never from the scanner
		const refId = sale.pohodaOrderNumber || sale.variableSymbol || `POS-${sale.id}`;
		const p = await startCardPayment({ amountKc: sale.totalWithVat, refId, saleId: sale.id, operatorCode: locals.operator?.code });
		await logActivity(locals.operator, 'card_payment', refId, { step: 'sent', amount: p.price / 100, transId: p.transId });
		return json({ ok: true, payment: p });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
