import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { orders } from '$lib/server/db/schema';
import { completeOrderInPohoda, checkPohodaStatus } from '$lib/server/pohoda';
import { logActivity } from '$lib/server/auth';

export const POST = async ({ params, locals }) => {
	const id = Number(params.id);
	// Remember who picked it, so the Pohoda signature is right even if someone else pushes the queue later
	const [order] = await db
		.update(orders)
		.set({ pickedBy: locals.operator?.code ?? null })
		.where(eq(orders.id, id))
		.returning({ orderNumber: orders.orderNumber });
	const ref = order?.orderNumber ?? `#${id}`;

	const online = await checkPohodaStatus();
	if (!online) {
		await logActivity(locals.operator, 'order_complete', ref, { queued: true });
		return json({
			ok: true,
			queued: true,
			message: 'Pohoda je odpojená – vychystaná objednávka čeká ve frontě k odeslání.'
		});
	}
	try {
		const res = await completeOrderInPohoda(id, locals.operator?.code);
		await logActivity(locals.operator, 'order_complete', ref, { vydejka: res.producedId || null });
		return json({ ok: true, queued: false, ...res });
	} catch (e) {
		await logActivity(locals.operator, 'order_complete', ref, { error: (e as Error).message });
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
