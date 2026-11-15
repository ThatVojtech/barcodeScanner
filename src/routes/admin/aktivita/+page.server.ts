import { activityData } from '$lib/server/adminData';

export const load = async ({ url }) => activityData(url);
