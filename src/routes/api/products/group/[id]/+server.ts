import { json } from '@sveltejs/kit';
import { groupVariants } from '$lib/server/search';

/** All flavours of one e-shop product */
export const GET = async ({ params }) => json(await groupVariants(params.id));
