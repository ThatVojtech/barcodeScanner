import { deliveryList } from '$lib/server/deliveries';

/** first paint from the cache; the page then asks the carriers (refresh) by itself */
export const load = async ({ url }) => ({ q: url.searchParams.get('q') ?? '', ...(await deliveryList(url.searchParams.get('q') ?? '')) });
