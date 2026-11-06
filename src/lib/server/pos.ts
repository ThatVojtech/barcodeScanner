/**
 * Pokladna: change of the payment method before the sale is paid.
 * The order in Pohoda carries the payment method, so a change deletes the order and creates a new one
 * (with a new number = new VS). Switching away from QR first asks the bank whether the customer has
 * already paid, so a paid QR is never thrown away.
 */
import { and, eq } from 'drizzle-orm';
import { db } from './db';
import { posPayments, posQueue } from './db/schema';
import { findPayment } from './fio';
import { createPosOrder, deletePosOrder, loadSale, POS_PAY_LABEL } from './pohoda';

export type PosMethod = 'cash' | 'card' | 'qr';

async function ensureQrNotPaid(vs: string) {
	const [p] = await db.select().from(posPayments).where(eq(posPayments.vs, vs)).limit(1);
	if (!p) return;
	if (p.status === 'paid' || p.status === 'manual') {
		throw new Error('QR platba už je zaplacená – platbu nejde změnit. Dokonči prodej jako QR.');
	}
	if (p.status === 'waiting') {
		const tx = await findPayment(p.vs, p.amount, p.createdAt).catch(() => null);
		if (tx) {
			await db
				.update(posPayments)
				.set({ status: 'paid', fioTxId: tx.id || null, paidAt: new Date() })
				.where(and(eq(posPayments.id, p.id), eq(posPayments.status, 'waiting')));
			throw new Error('Zákazník mezitím zaplatil přes QR – platbu nejde změnit. Dokonči prodej jako QR.');
		}
		await db.update(posPayments).set({ status: 'cancelled' }).where(eq(posPayments.id, p.id));
	}
}

export async function setPosPaymentMethod(id: number, method: PosMethod, online: boolean) {
	const sale = await loadSale(id);
	if (!sale) throw new Error('Prodej nenalezen');
	if (sale.paid || sale.syncedToPohoda) throw new Error('Prodej už je zaplacený – platbu nejde změnit');

	const unchanged = sale.paymentMethod === method;
	if (unchanged && (sale.pohodaOrderId || !online)) {
		return { orderNumber: sale.pohodaOrderNumber, vs: sale.variableSymbol, offline: !sale.pohodaOrderId, changed: false };
	}
	if (!unchanged) {
		if (sale.paymentMethod === 'qr' && sale.variableSymbol) await ensureQrNotPaid(sale.variableSymbol);
		if (sale.pohodaOrderId) {
			if (!online) throw new Error('Pohoda nepřipojena – objednávku teď nejde smazat, platbu nejde změnit');
			await deletePosOrder(sale);
		}
		await db.update(posQueue).set({ paymentMethod: method, lastError: null }).where(eq(posQueue.id, id));
	}
	if (!online) return { orderNumber: null, vs: null, offline: true, changed: !unchanged };
	const r = await createPosOrder((await loadSale(id))!);
	const fresh = await loadSale(id);
	return { orderNumber: r.orderNumber, vs: fresh?.variableSymbol ?? null, offline: false, changed: !unchanged, label: POS_PAY_LABEL[method] };
}
