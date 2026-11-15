import { pick } from '$lib/server/adminActions';
import { comgateInfo } from '$lib/server/adminData';

export const load = async () => ({ comgate: await comgateInfo() });
export const actions = pick('cgState', 'cgPay', 'cgRefresh', 'cgReverse', 'cgClosing');
