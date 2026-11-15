import { json } from '@sveltejs/kit';
import { rankLabels } from '$lib/server/labels';

/** Labels to choose from: ?product=ID (best fitting first) &q=search words */
export const GET = async ({ url }) =>
	json({ ok: true, labels: await rankLabels({ productId: Number(url.searchParams.get('product')) || null, q: url.searchParams.get('q') ?? '', limit: 40 }) });
