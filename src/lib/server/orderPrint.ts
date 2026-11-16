/** Sending printed orders to the office A4 printer (PC with the Brother) – shared by the scanner API and the admin */
import { eq } from 'drizzle-orm';
import { db } from './db';
import { orders } from './db/schema';
import { orderSheets, supplierText } from './orderSheet';
import { ordersAgentSeen, queueA4 } from './printing';

export async function sheetsFor(ids: number[]) {
	const r = await orderSheets(ids.slice(0, 20));
	return { ...r, supplier: await supplierText(false), supplierB2b: await supplierText(true) };
}

/** pages = PNG pictures drawn by the browser (base64) */
export async function queueOrderPrint(orderId: number, pages: unknown, copies = 1) {
	if (!Array.isArray(pages) || !pages.length || pages.length > 12) throw new Error('Chybí stránky k tisku');
	const list = pages.map(String);
	if (list.some((p) => !/^[A-Za-z0-9+/=]+$/.test(p) || p.length > 4_000_000)) throw new Error('Neplatný obrázek stránky');
	const [o] = await db.select({ orderNumber: orders.orderNumber }).from(orders).where(eq(orders.id, orderId)).limit(1);
	if (!o) throw new Error('Objednávka nenalezena');
	const job = await queueA4(`Objednávka ${o.orderNumber}`, { pages: list, orderIds: [orderId], copies: Math.min(5, Math.max(1, copies)) });
	return job.id;
}

export function ordersAgentInfo() {
	const a = ordersAgentSeen();
	return a ? { ago: Math.round((Date.now() - a.at.getTime()) / 1000), printer: a.printer, host: a.host } : null;
}
