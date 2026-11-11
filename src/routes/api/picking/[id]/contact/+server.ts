import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import QRCode from 'qrcode';
import { db } from '$lib/server/db';
import { orders } from '$lib/server/db/schema';
import { pohodaOrderContact } from '$lib/server/pohoda';

/** "+420 777 123 456" / "777123456" -> "+420777123456" (Czech number without prefix gets +420) */
function telNumber(raw: string) {
	let n = raw.replace(/[^\d+]/g, '');
	if (n.startsWith('00')) n = '+' + n.slice(2);
	if (/^\d{9}$/.test(n)) n = '+420' + n;
	return n;
}

/** Customer contact for the order screen; each phone comes with a QR code that dials it on a phone */
export const GET = async ({ params, locals }) => {
	const [o] = await db.select().from(orders).where(eq(orders.id, Number(params.id))).limit(1);
	if (!o) return json({ ok: false, error: 'Objednávka nenalezena' }, { status: 404 });
	try {
		const c = await pohodaOrderContact(o.pohodaOrderId);
		const phones = await Promise.all(
			c.phones.map(async (p) => {
				const tel = telNumber(p);
				return { display: p, tel, qr: await QRCode.toDataURL(`tel:${tel}`, { margin: 1, width: 360 }) };
			})
		);
		// 'call' = this device has a SIM and dials directly (set per device on the admin page)
		return json({ ok: true, ...c, phones, callMode: locals.device?.callMode ?? 'qr' });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
