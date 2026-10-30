import { error } from '@sveltejs/kit';
import { getOrder } from '$lib/server/wms';

export const load = async ({ params }) => {
	const order = await getOrder(Number(params.id));
	if (!order) error(404, 'Objednávka nenalezena');
	return { order };
};
