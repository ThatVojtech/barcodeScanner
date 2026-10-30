import { json } from '@sveltejs/kit';
import { searchProducts } from '$lib/server/wms';

export const GET = async ({ url }) => json(await searchProducts(url.searchParams.get('q') ?? ''));
