import { json } from '@sveltejs/kit';
import { payPosSale, cancelPosSale, checkPohodaStatus, POS_PAY_LABEL } from '$lib/server/pohoda';
import { logActivity } from '$lib/server/auth';
import { setPosPaymentMethod, type PosMethod } from '$lib/server/pos';
import { liveCardPaymentForSale } from '$lib/server/comgate';

/**
 * POS step 2:
 * { action: 'pay', method: 'cash' | 'card' | 'qr' } → výdejka with the payment method
 * { action: 'cancel' } → deletes the unpaid order in Pohoda
 * { action: 'method', method } → other payment method: the order is deleted and created again
 */
export const POST = async ({ params, request, locals }) => {
	const id = Number(params.id);
	const b = await request.json().catch(() => ({}));
	try {
		// a card payment sent to the terminal (or already paid) blocks other changes of the sale
		if (b.action === 'cancel' || (b.action === 'method' && b.method !== 'card') || (b.action === 'pay' && b.method !== 'card')) {
			const live = await liveCardPaymentForSale(id);
			if (live)
				return json(
					{
						ok: false,
						error:
							live.status === 'PAID'
								? 'Kartou už je zaplaceno – nejdřív platbu kartou stornuj'
								: 'Platba kartou ještě běží na terminálu – počkej na výsledek'
					},
					{ status: 409 }
				);
		}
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
		if (b.action === 'method') {
			if (!['cash', 'card', 'qr'].includes(b.method)) return json({ ok: false, error: 'Neznámá platba' }, { status: 400 });
			const r = await setPosPaymentMethod(id, b.method as PosMethod, await checkPohodaStatus());
			if (r.changed) {
				await logActivity(locals.operator, 'pos_sale', r.orderNumber || `#${id}`, { step: 'method', payment: POS_PAY_LABEL[b.method] });
			}
			return json({ ok: true, ...r });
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
