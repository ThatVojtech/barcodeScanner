import { json } from '@sveltejs/kit';
import { comgateEnabled, liveCardPaymentForSale, terminalState } from '$lib/server/comgate';

/** Is the card terminal connected? ?saleId= also returns that sale's payment still in progress */
export const GET = async ({ url }) => {
	if (!comgateEnabled()) return json({ ok: true, enabled: false });
	const saleId = Number(url.searchParams.get('saleId'));
	const payment = saleId ? await liveCardPaymentForSale(saleId) : null;
	try {
		const t = await terminalState();
		return json({ ok: true, enabled: true, terminal: t.status, payment });
	} catch (e) {
		return json({ ok: true, enabled: true, terminal: 'ERROR', error: (e as Error).message, payment });
	}
};
