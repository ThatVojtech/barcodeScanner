import { gymEnabled } from '$lib/server/gym/api';

export const load = async ({ locals }) => ({
	canBank: Boolean(locals.operator?.canBank || locals.isAdmin),
	gym: gymEnabled()
});
