import { json } from '@sveltejs/kit';
import { createPosOrderInPohoda, enqueuePosOrder, checkPohodaStatus } from '$lib/server/pohoda';

import { logActivity } from '$lib/server/auth';

const saleDetails = (p: { paymentMethod: string; tier: string; items: { qty: number; unitPriceWithVat: number }[] }) => ({
	payment: p.paymentMethod,
	tier: p.tier,
	pcs: p.items.reduce((s, i) => s + i.qty, 0),
	total: Math.round(p.items.reduce((s, i) => s + i.qty * i.unitPriceWithVat, 0) * 100) / 100
});

export const POST = async ({ request, locals }) => {
	const t = Date.now();
	const b = await request.json();
	const payload = {
		operatorCode: locals.operator?.code ?? null,
		paymentMethod: (b.paymentMethod === 'qr' ? 'qr' : 'cash') as 'cash' | 'qr',
		tier: String(b.tier || 'moc'),
		customerName: b.customerName ? String(b.customerName) : undefined,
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

	const online = await checkPohodaStatus();
	if (online) {
		try {
			const res = await createPosOrderInPohoda(payload);
			await logActivity(locals.operator, 'pos_sale', res.producedNumber || res.producedId || null, saleDetails(payload));
			return json({ ok: true, queued: false, ...res, ms: Date.now() - t });
		} catch {
			// Fallback to queue if Pohoda rejects or drops connection mid-request
		}
	}

	try {
		const row = await enqueuePosOrder(payload);
		await logActivity(locals.operator, 'pos_sale', `fronta #${row.id}`, { ...saleDetails(payload), queued: true });
		return json({ ok: true, queued: true, queueId: row.id, ms: Date.now() - t });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 500 });
	}
};
