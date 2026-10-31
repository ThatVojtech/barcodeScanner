import { suspiciousEans } from '$lib/server/ean-check';

export const load = async () => ({ groups: await suspiciousEans() });
