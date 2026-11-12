import { json } from '@sveltejs/kit';
import { askOnScan } from '$lib/server/locations';

/** read by the scanners; it is switched in the admin (form action askLocation) */
export const GET = async () => json({ ask: await askOnScan() });
