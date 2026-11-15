import { pick } from '$lib/server/adminActions';
import { deviceList, operatorList } from '$lib/server/adminData';

export const load = async () => ({ operators: await operatorList(), devices: await deviceList() });
export const actions = pick('create', 'update', 'toggle', 'remove', 'deviceAdd', 'deviceRenew', 'deviceBlock', 'deviceCallMode', 'deviceRemove');
