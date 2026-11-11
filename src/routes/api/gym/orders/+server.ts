import { json } from '@sveltejs/kit';
import { createOrder } from '$lib/server/gym/house';
import { gymError } from '$lib/server/gym/errors';
import { logActivity } from '$lib/server/auth';

/** { customerId, productId, isStudent } → order on the gym web (paid by transfer: QR) */
export const POST = async ({ request, locals }) => {
	const b = await request.json().catch(() => ({}));
	const customerId = Number(b.customerId);
	const productId = String(b.productId ?? '');
	if (!customerId || !productId) return json({ error: 'Chybí člen nebo produkt' }, { status: 400 });
	try {
		const r = await createOrder(customerId, productId, b.isStudent === true);
		await logActivity(locals.operator, 'gym_order', r.order.vs, { customerId, product: r.order.product, amount: r.order.amount });
		return json(r);
	} catch (e) {
		return gymError(e);
	}
};
