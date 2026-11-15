import { pick } from '$lib/server/adminActions';
import { printingInfo } from '$lib/server/adminData';

export const load = async () => ({ printing: await printingInfo() });
export const actions = pick('printTest', 'reprint');
