import { json } from '@sveltejs/kit';
import { placementsOf } from '$lib/server/locations';

export const GET = async ({ params }) => json({ items: await placementsOf(Number(params.id)) });
