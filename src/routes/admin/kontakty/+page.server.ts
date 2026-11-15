import { pick } from '$lib/server/adminActions';
import { contactsInfo } from '$lib/server/adminData';

export const load = async ({ url }) => ({ contacts: await contactsInfo(url.origin) });
export const actions = pick('contactsSync');
