import { json } from '@sveltejs/kit';
import { refreshCardPayment, reverseCardPayment } from '$lib/server/comgate';
import { logActivity } from '$lib/server/auth';

/** Current status of a card payment (the scanner asks every ~1.5 s while the customer pays) */
export const GET = async ({ params }) => {
	try {
		return json({ ok: true, payment: await refreshCardPayment(Number(params.id)) });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};

/** { action: 'reverse' } – storno of a paid card payment (only before the daily closing) */
export const POST = async ({ params, request, locals }) => {
	const b = await request.json().catch(() => ({}));
	if (b.action !== 'reverse') return json({ ok: false, error: 'Neznámá akce' }, { status: 400 });
	try {
		const p = await reverseCardPayment(Number(params.id));
		await logActivity(locals.operator, 'card_payment', p.refId, { step: 'reversed', amount: p.price / 100, transId: p.transId });
		return json({ ok: true, payment: p });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
