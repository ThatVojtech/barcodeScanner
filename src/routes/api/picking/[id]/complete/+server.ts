import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { orders } from '$lib/server/db/schema';
import { logActivity } from '$lib/server/auth';

// "Dokončit" only puts the order into the queue; the výdejka is created from Synchronizace after a check.
export const POST = async ({ params, locals }) => {
	const id = Number(params.id);
	const [order] = await db
		.update(orders)
		.set({ pickedBy: locals.operator?.code ?? null, completedAt: new Date(), status: 'PICKED' })
		.where(eq(orders.id, id))
		.returning({ orderNumber: orders.orderNumber });
	if (!order) return json({ ok: false, error: 'Objednávka nenalezena' }, { status: 404 });
	await logActivity(locals.operator, 'order_complete', order.orderNumber, { queued: true });
	return json({ ok: true, queued: true, message: 'Objednávka čeká ve frontě – výdejka se vytvoří ze Synchronizace.' });
};
