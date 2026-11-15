import { pick } from '$lib/server/adminActions';
import { askOnScan } from '$lib/server/locations';
import { costMarkup } from '$lib/server/pricing';

export const load = async () => ({ askLocation: await askOnScan(), costMarkup: await costMarkup() });
export const actions = pick('askLocation', 'costMarkup');
