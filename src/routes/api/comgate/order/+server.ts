import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { orders } from '$lib/server/db/schema';
import { cardPaymentForOrder, comgateEnabled, startCardPayment, terminalState } from '$lib/server/comgate';
import { pohodaOrderTotal } from '$lib/server/pohoda';
import { logActivity } from '$lib/server/auth';

async function load(orderId: number) {
	const [o] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
	if (!o) throw new Error('Objednávka nenalezena');
	return o;
}

/** the terminal takes only CZK – an order in EUR (Slovak e-shop) is refused as before */
async function czkTotal(pohodaOrderId: number) {
	const t = await pohodaOrderTotal(pohodaOrderId);
	if (t.currency !== 'CZK') throw new Error('Objednávka je v cizí měně – na terminál ji pošli ručně');
	return t;
}

/** Picking order paid at the counter: terminal state, amount from Pohoda, payment already made */
export const GET = async ({ url }) => {
	const orderId = Number(url.searchParams.get('orderId'));
	if (!comgateEnabled()) return json({ ok: true, enabled: false });
	try {
		const o = await load(orderId);
		const payment = await cardPaymentForOrder(o.id);
		const [term, amount] = await Promise.allSettled([terminalState(), czkTotal(o.pohodaOrderId)]);
		return json({
			ok: true,
			enabled: true,
			orderNumber: o.orderNumber,
			terminal: term.status === 'fulfilled' ? term.value.status : 'ERROR',
			total: amount.status === 'fulfilled' ? amount.value.total : null,
			totalError: amount.status === 'rejected' ? (amount.reason as Error).message : null,
			payment
		});
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 500 });
	}
};

/** Sends the order's total (read again from Pohoda) with the order number to the terminal */
export const POST = async ({ request, locals }) => {
	const b = await request.json().catch(() => ({}));
	try {
		const o = await load(Number(b.orderId));
		const { total } = await czkTotal(o.pohodaOrderId);
		// the amount shown on the scanner must still be the amount in Pohoda
		if (b.total != null && Math.abs(Number(b.total) - total) > 0.005)
			return json({ ok: false, error: `Částka v Pohodě se mezitím změnila na ${total} Kč – zkontroluj a pošli znovu`, total }, { status: 409 });
		const p = await startCardPayment({ amountKc: total, refId: o.orderNumber, orderId: o.id, operatorCode: locals.operator?.code });
		await logActivity(locals.operator, 'card_payment', o.orderNumber, { step: 'sent', amount: total, transId: p.transId, order: true });
		return json({ ok: true, payment: p });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
