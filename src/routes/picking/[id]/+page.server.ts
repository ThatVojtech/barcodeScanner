import { error } from '@sveltejs/kit';
import { getOrder } from '$lib/server/wms';
import { cardPaymentForOrder, comgateEnabled } from '$lib/server/comgate';
import { glsEnabled } from '$lib/server/gls';
import { packetaEnabled } from '$lib/server/packeta';
import { labelsForProducts } from '$lib/server/labels';
import { locationsOf } from '$lib/server/locations';
import { db } from '$lib/server/db';
import { shipments } from '$lib/server/db/schema';
import { and, eq } from 'drizzle-orm';

export const load = async ({ params }) => {
	const order = await getOrder(Number(params.id));
	if (!order) error(404, 'Objednávka nenalezena');
	const card = comgateEnabled() ? await cardPaymentForOrder(order.id) : null;
	return {
		order,
		cardEnabled: comgateEnabled(),
		locations: await locationsOf(order.items.map((i) => i.productId)),
		glsEnabled: glsEnabled(),
		packetaEnabled: packetaEnabled(),
		labelCount: (await labelsForProducts(order.items.filter((i) => !i.removed).map((i) => i.productId))).length,
		labelCountSk: (await labelsForProducts(order.items.filter((i) => !i.removed).map((i) => i.productId), 'sk')).length,
		shipmentCount: (await db.select({ id: shipments.id }).from(shipments).where(and(eq(shipments.orderId, order.id), eq(shipments.status, 'created')))).length,
		cardPaid: card?.status === 'PAID' ? { amount: card.price / 100, transId: card.transId } : null
	};
};
