import { json } from '@sveltejs/kit';
import { locationsOf } from '$lib/server/locations';

/** ?ids=1,2,3 -> { productId: [{ location, unit }] } */
export const GET = async ({ url }) => {
	const ids = (url.searchParams.get('ids') ?? '')
		.split(',')
		.map(Number)
		.filter((n) => Number.isInteger(n) && n > 0)
		.slice(0, 500);
	return json(await locationsOf(ids));
};
