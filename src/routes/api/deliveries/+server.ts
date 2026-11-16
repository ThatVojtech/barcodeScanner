import { json } from '@sveltejs/kit';
import { deliveryList, refreshDeliveries } from '$lib/server/deliveries';

/** GET ?q=… – orders and parcels; &refresh=1 asks the carriers first (read only) */
export const GET = async ({ url }) => {
	let error: string | null = null;
	if (url.searchParams.get('refresh')) {
		try {
			error = (await refreshDeliveries(url.searchParams.get('refresh') === 'force')).error;
		} catch (e) {
			error = (e as Error).message;
		}
	}
	return json({ ...(await deliveryList(url.searchParams.get('q') ?? '')), error });
};
