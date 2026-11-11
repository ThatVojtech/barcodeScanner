import { json } from '@sveltejs/kit';
import { getOrder } from '$lib/server/gym/house';
import { gymError } from '$lib/server/gym/errors';

/** ?sync=1 = gym web checks its Fio account first; ?qr=1 = QR again */
export const GET = async ({ params, url }) => {
	try {
		return json(await getOrder(params.vs, { sync: url.searchParams.get('sync') === '1', qr: url.searchParams.get('qr') === '1' }));
	} catch (e) {
		return gymError(e);
	}
};
