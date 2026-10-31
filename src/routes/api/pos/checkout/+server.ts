import { json } from '@sveltejs/kit';
import { enqueuePosOrder, processPosSale, checkPohodaStatus } from '$lib/server/pohoda';
import { logActivity } from '$lib/server/auth';

const saleDetails = (p: { paymentMethod: string; tier: string; items: { qty: number; unitPriceWithVat: number }[] }) => ({
	payment: p.paymentMethod,
	tier: p.tier,
	pcs: p.items.reduce((s, i) => s + i.qty, 0),
	total: Math.round(p.items.reduce((s, i) => s + i.qty * i.unitPriceWithVat, 0) * 100) / 100
});

// The sale is saved locally first, then sent to Pohoda (order + výdejka). Safe to repeat later from the queue.
export const POST = async ({ request, locals }) => {
	const t = Date.now();
	const b = await request.json();
	const vs = String(b.variableSymbol ?? '').replace(/\D/g, '').slice(0, 10) || null;
	const payload = {
		operatorCode: locals.operator?.code ?? null,
		paymentMethod: (b.paymentMethod === 'qr' ? 'qr' : 'cash') as 'cash' | 'qr',
		tier: String(b.tier || 'moc'),
		customerName: b.customerName ? String(b.customerName) : undefined,
		variableSymbol: vs,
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

	let row;
	try {
		row = await enqueuePosOrder(payload);
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 400 });
	}

	if (await checkPohodaStatus()) {
		const r = await processPosSale(row);
		if (r.ok) {
			await logActivity(locals.operator, 'pos_sale', r.orderNumber || `#${row.id}`, { ...saleDetails(payload), vs, vydejka: r.vydejkaNumber });
			return json({ ok: true, queued: false, producedNumber: r.orderNumber, vydejkaNumber: r.vydejkaNumber, ms: Date.now() - t });
		}
	}
	await logActivity(locals.operator, 'pos_sale', `fronta #${row.id}`, { ...saleDetails(payload), vs, queued: true });
	return json({ ok: true, queued: true, queueId: row.id, ms: Date.now() - t });
};
