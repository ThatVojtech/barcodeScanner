import { error, redirect } from '@sveltejs/kit';
import { fetchMedusaProduct } from '$lib/server/wms';

// Product code -> thumbnail URL (null = Medusa has no image). Lives until server restart.
const cache = new Map<string, string | null>();

/** Redirects to the product's thumbnail from Medusa, so lists can use <img src="/api/thumb/CODE"> */
export const GET = async ({ params, setHeaders }) => {
	const code = params.code.trim();
	let url = cache.get(code);
	if (url === undefined) {
		const medusa = await fetchMedusaProduct(code);
		url = medusa?.thumbnail ? String(medusa.thumbnail) : null;
		// Don't cache failures caused by Medusa being offline (medusa === null could be either)
		if (medusa || url) cache.set(code, url);
	}
	if (!url) error(404, 'Bez obrázku');
	setHeaders({ 'cache-control': 'private, max-age=86400' });
	redirect(302, url);
};
