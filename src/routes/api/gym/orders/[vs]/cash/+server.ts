import { json } from '@sveltejs/kit';
import { payCash } from '$lib/server/gym/house';
import { gymError } from '$lib/server/gym/errors';
import { logActivity } from '$lib/server/auth';

/** Cash taken at the desk – confirmed by the logged-in operator (recorded on the gym web and in the WMS log) */
export const POST = async ({ params, locals }) => {
	if (!locals.operator) return json({ error: 'Nepřihlášen' }, { status: 401 });
	try {
		const r = await payCash(params.vs, `WMS ${locals.operator.code} (${locals.operator.name})`);
		await logActivity(locals.operator, 'gym_cash', params.vs, { product: r.order.product, amount: r.order.expectedAmount });
		return json(r);
	} catch (e) {
		return gymError(e);
	}
};
