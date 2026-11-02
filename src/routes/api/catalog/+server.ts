import { json } from '@sveltejs/kit';
import { getCatalogStatus, runCatalogSync } from '$lib/server/catalog';
import { logActivity } from '$lib/server/auth';

/** Status of the price list cache (e-shop feed, images, B2B prices) */
export const GET = async () => json({ ok: true, status: await getCatalogStatus() });

/** Starts a refresh now; it runs in the background (minutes), the page polls GET for the result */
export const POST = async ({ locals }) => {
	const status = await getCatalogStatus();
	if (status.running) return json({ ok: true, alreadyRunning: true });
	runCatalogSync()
		.then((s) => logActivity(locals.operator, 'catalog_sync', null, { feed: s.feed?.items, b2b: s.b2b?.ok, images: s.images?.downloaded }))
		.catch(() => {});
	return json({ ok: true, started: true });
};
