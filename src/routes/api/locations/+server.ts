import { json } from '@sveltejs/kit';
import { mapData } from '$lib/server/locations';

/** Everything placed in the warehouse + brand colours (for the map) */
export const GET = async () => json(await mapData());
