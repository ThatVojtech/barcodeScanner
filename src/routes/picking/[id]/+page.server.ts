import { error } from '@sveltejs/kit';
import { getOrder } from '$lib/server/wms';
import { cardPaymentForOrder, comgateEnabled } from '$lib/server/comgate';

export const load = async ({ params }) => {
	const order = await getOrder(Number(params.id));
	if (!order) error(404, 'Objednávka nenalezena');
	const card = comgateEnabled() ? await cardPaymentForOrder(order.id) : null;
	return {
		order,
		cardEnabled: comgateEnabled(),
		cardPaid: card?.status === 'PAID' ? { amount: card.price / 100, transId: card.transId } : null
	};
};
