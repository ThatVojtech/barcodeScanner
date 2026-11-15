import { pick } from '$lib/server/adminActions';
import { backupsInfo } from '$lib/server/adminData';

export const load = async () => backupsInfo(30);
export const actions = pick('backup', 'catalog');
