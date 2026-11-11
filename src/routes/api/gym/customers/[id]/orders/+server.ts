import { json } from '@sveltejs/kit';
import { getCustomerOrders } from '$lib/server/gym/house';
import { gymError } from '$lib/server/gym/errors';

/** Member's orders on the gym web: { open, orders } (latest purchases, unpaid ones) */
export const GET = async ({ params }) => {
	try {
		return json(await getCustomerOrders(Number(params.id)));
	} catch (e) {
		return gymError(e);
	}
};
