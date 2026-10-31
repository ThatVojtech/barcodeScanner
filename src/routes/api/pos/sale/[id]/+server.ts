import { json } from '@sveltejs/kit';
import { payPosSale, cancelPosSale, checkPohodaStatus, POS_PAY_LABEL } from '$lib/server/pohoda';
import { logActivity } from '$lib/server/auth';

/**
 * POS step 2:
 * { action: 'pay', method: 'cash' | 'card' | 'qr' } → výdejka with the payment method
 * { action: 'cancel' } → deletes the unpaid order in Pohoda
 */
export const POST = async ({ params, request, locals }) => {
	const id = Number(params.id);
	const b = await request.json().catch(() => ({}));
	try {
		if (b.action === 'pay') {
			const method = (['cash', 'card', 'qr'].includes(b.method) ? b.method : 'cash') as 'cash' | 'card' | 'qr';
			const r = await payPosSale(id, method, await checkPohodaStatus());
			await logActivity(locals.operator, 'pos_sale', r.orderNumber || `#${id}`, {
				step: 'paid',
				payment: POS_PAY_LABEL[method],
				vydejka: 'vydejkaNumber' in r ? r.vydejkaNumber : null,
				queued: r.queued
			});
			return json(r);
		}
		if (b.action === 'cancel') {
			await cancelPosSale(id);
			await logActivity(locals.operator, 'pos_sale', `#${id}`, { step: 'cancelled' });
			return json({ ok: true });
		}
		return json({ ok: false, error: 'Neznámá akce' }, { status: 400 });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 500 });
	}
};
