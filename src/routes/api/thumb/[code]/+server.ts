import fs from 'node:fs/promises';
import path from 'node:path';
import { error, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { shopItems } from '$lib/server/db/schema';
import { cacheImage, imageDir } from '$lib/server/catalog';
import { fetchMedusaProduct } from '$lib/server/wms';

const TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

// Product code -> B2B thumbnail URL (null = none). Only for products the e-shop feed doesn't have.
const medusaCache = new Map<string, string | null>();

/**
 * Product image for <img src="/api/thumb/CODE">. Served from the server's disk (downloaded from the
 * e-shop once and kept), so the scanners load it over the local network. Fallback: B2B thumbnail.
 */
export const GET = async ({ params, setHeaders }) => {
	const code = params.code.trim();
	const [shop] = await db.select().from(shopItems).where(eq(shopItems.code, code)).limit(1);

	if (shop?.imageUrl) {
		let file = shop.imageFile;
		let buf = file ? await fs.readFile(path.join(imageDir(), file)).catch(() => null) : null;
		if (!buf) {
			// first time this image is needed (or the file got lost): download it now and keep it
			file = await cacheImage(code, shop.imageUrl);
			buf = file ? await fs.readFile(path.join(imageDir(), file)).catch(() => null) : null;
		}
		if (buf && file) {
			const ext = file.split('.').pop()!.toLowerCase();
			setHeaders({ 'content-type': TYPES[ext] ?? 'image/jpeg', 'cache-control': 'private, max-age=86400' });
			return new Response(new Uint8Array(buf));
		}
		// download failed (offline) -> let the browser try the CDN itself
		redirect(302, shop.imageUrl);
	}

	let url = medusaCache.get(code);
	if (url === undefined) {
		const medusa = await fetchMedusaProduct(code);
		url = medusa?.thumbnail ? String(medusa.thumbnail) : null;
		if (medusa || url) medusaCache.set(code, url);
	}
	if (!url) error(404, 'Bez obrázku');
	setHeaders({ 'cache-control': 'private, max-age=86400' });
	redirect(302, url);
};
