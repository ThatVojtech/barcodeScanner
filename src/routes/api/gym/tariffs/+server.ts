import { json } from '@sveltejs/kit';
import { getTariffs } from '$lib/server/gym/house';
import { gymError } from '$lib/server/gym/errors';

export const GET = async () => {
	try {
		return json({ tariffs: await getTariffs() });
	} catch (e) {
		return gymError(e);
	}
};
