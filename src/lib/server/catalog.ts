/**
 * Price list cache, so the scanners show prices and images without waiting for the internet:
 * - Shoptet feed (SHOPTET_FEED_URL): retail price, sale price, EAN, image -> shop_items, images in IMAGE_DIR
 * - B2B (POS_API_URL): tier prices per product -> b2b_prices
 * - Pohoda stays the source of stock, purchase prices and EAN (checked live when a product is scanned)
 * Everything is matched by product code. Refreshed every day at 6:00 (Prague) and on demand.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '$env/dynamic/private';
import { eq, sql } from 'drizzle-orm';
import { db } from './db';
import { appMeta, b2bPrices, partners, products, shopItems } from './db/schema';
import { checkPohodaStatus, syncAddressBookFromPohoda, syncStockFromPohoda } from './pohoda';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const imageDir = () => path.resolve(env.IMAGE_DIR || './images');
const POS_URL = () => env.POS_API_URL || 'https://b2b.fitprosport.cz/api/store/pos/price';
const POS_KEY = () => env.POS_API_KEY ?? '';
const RUN_HOUR = 6;

// ---------- small helpers

const decode = (s: string) =>
	s
		.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
		.replace(/&amp;/g, '&')
		.trim();
const tag = (s: string, t: string) => decode(s.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1] ?? '');

async function pool<T>(items: T[], size: number, fn: (x: T) => Promise<void>) {
	let i = 0;
	await Promise.all(
		Array.from({ length: Math.min(size, items.length) }, async () => {
			while (i < items.length) await fn(items[i++]);
		})
	);
}

const pragueDate = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });
const pragueHour = (d = new Date()) => Number(d.toLocaleString('en-GB', { timeZone: 'Europe/Prague', hour: '2-digit', hour12: false }));

// ---------- status (kept in app_meta so the Synchronizace page can show it)

export type CatalogStatus = {
	running?: boolean;
	startedAt?: string;
	finishedAt?: string;
	date?: string; // Prague date of the last finished run (the 6:00 job runs once per day)
	feed?: { items: number; withImage: number; paired: number; error?: string };
	images?: { downloaded: number; failed: number; total: number };
	b2b?: { ok: number; failed: number; error?: string };
	stock?: { received: number; error?: string };
	addresses?: { companies: number; error?: string };
};

async function readStatus(): Promise<CatalogStatus> {
	const [row] = await db.select().from(appMeta).where(eq(appMeta.key, 'catalog_status')).limit(1);
	try {
		return row ? JSON.parse(row.value) : {};
	} catch {
		return {};
	}
}
async function writeStatus(s: CatalogStatus) {
	const value = JSON.stringify(s);
	await db
		.insert(appMeta)
		.values({ key: 'catalog_status', value })
		.onConflictDoUpdate({ target: appMeta.key, set: { value } });
}
export async function getCatalogStatus() {
	return { ...(await readStatus()), running: Boolean(running) };
}

// ---------- Shoptet feed

type FeedItem = {
	code: string;
	name: string;
	priceVat: number;
	actionPriceVat: number;
	vatRate: number;
	ean: string;
	imageUrl: string;
	visible: boolean;
	groupId: string | null;
	groupName: string | null;
	variantLabel: string | null;
};

/** Parses the Shoptet "productsComplete" feed: one row per variant (or per product without variants) */
export function parseShoptetFeed(xml: string): FeedItem[] {
	const out = new Map<string, FeedItem>();
	for (const m of xml.matchAll(/<SHOPITEM[\s\S]*?<\/SHOPITEM>/g)) {
		// FLAGS and the lists of related/alternative products and gifts contain OTHER products' <CODE>,
		// descriptions can contain anything – remove them before reading this product's own code
		const item = m[0]
			.replace(/<FLAGS>[\s\S]*?<\/FLAGS>/g, '')
			.replace(/<(RELATED_PRODUCTS|ALTERNATIVE_PRODUCTS|GIFTS|ACCESSORIES|SET_ITEMS)>[\s\S]*?<\/\1>/g, '')
			.replace(/<(SHORT_)?DESCRIPTION>[\s\S]*?<\/(SHORT_)?DESCRIPTION>/g, '');
		const name = tag(item, 'NAME');
		const groupId = item.match(/^<SHOPITEM[^>]*\bid="([^"]+)"/)?.[1] ?? null;
		const firstImg = decode(item.match(/<IMAGE[^>]*>([^<]+)<\/IMAGE>/)?.[1] ?? '');
		const variants = [...item.matchAll(/<VARIANT[ >][\s\S]*?<\/VARIANT>/g)].map((v) => v[0]);
		const units = variants.length ? variants : [item.replace(/<VARIANTS>[\s\S]*<\/VARIANTS>/, '')];
		for (const u of units) {
			const code = tag(u, 'CODE');
			if (!code) continue;
			const params = [...u.matchAll(/<PARAMETER><NAME>[\s\S]*?<\/NAME><VALUE>([\s\S]*?)<\/VALUE><\/PARAMETER>/g)].map((p) => decode(p[1]));
			out.set(code, {
				code,
				name: params.length ? `${name} – ${params.join(', ')}` : name,
				priceVat: Number(tag(u, 'PRICE_VAT')) || 0,
				actionPriceVat: Number(tag(u, 'ACTION_PRICE')) || 0,
				vatRate: Number(tag(u, 'VAT')) || 0,
				ean: tag(u, 'EAN'),
				imageUrl: tag(u, 'IMAGE_REF') || firstImg,
				visible: tag(u, 'VISIBLE') !== '0',
				groupId,
				groupName: name || null,
				variantLabel: params.length ? params.join(', ') : null
			});
		}
	}
	return [...out.values()];
}

async function syncShopFeed(status: CatalogStatus) {
	const url = env.SHOPTET_FEED_URL;
	if (!url) {
		status.feed = { items: 0, withImage: 0, paired: 0, error: 'SHOPTET_FEED_URL není v .env' };
		return;
	}
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(300_000) });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const items = parseShoptetFeed(await res.text());
		if (items.length < 100) throw new Error(`Feed má jen ${items.length} položek – nic neměním`);

		const existing = new Map((await db.select().from(shopItems)).map((r) => [r.code, r]));
		const now = new Date();
		for (let i = 0; i < items.length; i += 300) {
			await db
				.insert(shopItems)
				.values(
					items.slice(i, i + 300).map((it) => {
						const old = existing.get(it.code);
						return {
							...it,
							ean: it.ean || null,
							imageUrl: it.imageUrl || null,
							// keep the downloaded file unless the image changed
							imageFile: old && old.imageUrl === (it.imageUrl || null) ? old.imageFile : null,
							updatedAt: now
						};
					})
				)
				.onConflictDoUpdate({
					target: shopItems.code,
					set: {
						name: sql.raw('excluded.name'),
						priceVat: sql.raw('excluded.price_vat'),
						actionPriceVat: sql.raw('excluded.action_price_vat'),
						vatRate: sql.raw('excluded.vat_rate'),
						ean: sql.raw('excluded.ean'),
						imageUrl: sql.raw('excluded.image_url'),
						imageFile: sql.raw('excluded.image_file'),
						visible: sql.raw('excluded.visible'),
						groupId: sql.raw('excluded.group_id'),
						groupName: sql.raw('excluded.group_name'),
						variantLabel: sql.raw('excluded.variant_label'),
						updatedAt: now
					}
				});
		}
		// products removed from the e-shop
		const codes = new Set(items.map((i) => i.code));
		const gone = [...existing.keys()].filter((c) => !codes.has(c));
		for (const c of gone) await db.delete(shopItems).where(eq(shopItems.code, c));

		const [{ n }] = await db
			.select({ n: sql<number>`count(*)::int` })
			.from(shopItems)
			.innerJoin(products, eq(products.code, shopItems.code));
		status.feed = { items: items.length, withImage: items.filter((i) => i.imageUrl).length, paired: n };
	} catch (e) {
		status.feed = { items: 0, withImage: 0, paired: 0, error: (e as Error).message };
	}
}

// ---------- images (stored on the server, served to scanners from the local network)

const fileNameFor = (code: string, url: string) => {
	const ext = (url.split('?')[0].match(/\.(jpe?g|png|webp|gif)$/i)?.[1] ?? 'jpg').toLowerCase();
	const safe = code.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
	return `${safe}-${crypto.createHash('sha1').update(url).digest('hex').slice(0, 10)}.${ext}`;
};

/** Downloads one image into IMAGE_DIR and remembers the file name; returns the file name or null */
export async function cacheImage(code: string, url: string): Promise<string | null> {
	try {
		// The feed links full-size originals; Shoptet's "detail" size is ~8x smaller and plenty for the scanner
		const small = url.replace('/user/shop/orig/', '/user/shop/detail/');
		let buf: Buffer | null = null;
		for (const u of small !== url ? [small, url] : [url]) {
			const res = await fetch(u, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
			if (!res?.ok) continue;
			buf = Buffer.from(await res.arrayBuffer());
			if (buf.length >= 100) break;
			buf = null;
		}
		if (!buf) return null;
		const dir = imageDir();
		await fs.mkdir(dir, { recursive: true });
		const name = fileNameFor(code, url);
		await fs.writeFile(path.join(dir, name + '.part'), buf);
		await fs.rename(path.join(dir, name + '.part'), path.join(dir, name));
		await db.update(shopItems).set({ imageFile: name }).where(eq(shopItems.code, code));
		return name;
	} catch {
		return null;
	}
}

async function syncImages(status: CatalogStatus) {
	const rows = await db.select().from(shopItems);
	const dir = imageDir();
	const have = new Set(await fs.readdir(dir).catch(() => [] as string[]));
	const todo = rows.filter((r) => r.imageUrl && !(r.imageFile && have.has(r.imageFile)));
	let downloaded = 0;
	let failed = 0;
	await pool(todo, 4, async (r) => {
		if (await cacheImage(r.code, r.imageUrl!)) downloaded++;
		else failed++;
	});
	// delete files no row points to any more (old versions of changed images)
	const used = new Set((await db.select({ f: shopItems.imageFile }).from(shopItems)).map((r) => r.f));
	for (const f of await fs.readdir(dir).catch(() => [] as string[]))
		if (!used.has(f) && !f.endsWith('.part')) await fs.unlink(path.join(dir, f)).catch(() => {});
	status.images = { downloaded, failed, total: rows.filter((r) => r.imageUrl).length };
}

// ---------- B2B tier prices

export type Tier = { with_vat: number; without_vat: number; label: string };
export type B2bTiers = { moc: Tier; standard: Tier; silver: Tier; gold: Tier; plat: Tier; thumbnail: string | null };

/** B2B API answer -> tiers (0 when B2B has no price for a tier) */
export function normalizeB2b(m: any): B2bTiers {
	const t = (k: string, alt: string, label: string): Tier => ({
		with_vat: Number(m?.[k]?.with_vat ?? m?.prices?.[k]?.with_vat ?? m?.[alt]?.with_vat ?? 0) || 0,
		without_vat: Number(m?.[k]?.without_vat ?? m?.prices?.[k]?.without_vat ?? m?.[alt]?.without_vat ?? 0) || 0,
		label: String(m?.[k]?.label || m?.[alt]?.label || label)
	});
	return {
		moc: t('dpc', 'dpc', 'MoC (Doporučená)'),
		standard: t('standard', 'standard', 'Standard'),
		silver: t('silver', 'silver', 'Silver'),
		gold: t('gold', 'gold', 'Gold'),
		plat: t('platinum', 'platinum', 'Platinum'),
		thumbnail: m?.thumbnail ? String(m.thumbnail) : null
	};
}

/** Asks B2B for one product (by code or EAN); null when unknown or offline */
export async function fetchB2b(code: string, timeoutMs = 8000): Promise<any | null> {
	try {
		const res = await fetch(`${POS_URL()}?code=${encodeURIComponent(code)}`, {
			headers: { 'x-pos-token': POS_KEY() },
			signal: AbortSignal.timeout(timeoutMs)
		});
		if (!res.ok) return null;
		const data = await res.json();
		return data?.success ? data : null;
	} catch {
		return null;
	}
}

export async function storeB2b(code: string, m: any) {
	const tiersJson = JSON.stringify(normalizeB2b(m));
	await db
		.insert(b2bPrices)
		.values({ code, tiersJson, updatedAt: new Date() })
		.onConflictDoUpdate({ target: b2bPrices.code, set: { tiersJson, updatedAt: new Date() } });
}

export async function getB2b(code: string): Promise<B2bTiers | null> {
	const [row] = await db.select().from(b2bPrices).where(eq(b2bPrices.code, code)).limit(1);
	try {
		return row ? (JSON.parse(row.tiersJson) as B2bTiers) : null;
	} catch {
		return null;
	}
}

async function syncB2b(status: CatalogStatus) {
	const codes = (await db.select({ code: products.code }).from(products)).map((r) => r.code);
	let ok = 0;
	let failed = 0;
	let aborted = '';
	await pool(codes, 4, async (code) => {
		if (aborted) return;
		const m = await fetchB2b(code);
		if (m) {
			await storeB2b(code, m);
			ok++;
		} else {
			failed++;
			// B2B down: don't hammer it with thousands of requests
			if (ok === 0 && failed >= 25) aborted = 'B2B neodpovídá';
		}
	});
	status.b2b = { ok, failed, ...(aborted ? { error: aborted } : {}) };
}

// ---------- the whole run

let running: Promise<CatalogStatus> | null = null;

/** Downloads e-shop feed + images + B2B prices (+ stock from Pohoda when it is reachable). One at a time. */
export function runCatalogSync(): Promise<CatalogStatus> {
	running ??= (async () => {
		const status: CatalogStatus = { startedAt: new Date().toISOString() };
		try {
			await writeStatus({ ...(await readStatus()), startedAt: status.startedAt });
			// stock first, so the feed can be paired with the newest cards
			if (await checkPohodaStatus()) {
				try {
					status.stock = { received: (await syncStockFromPohoda()).received };
				} catch (e) {
					status.stock = { received: 0, error: (e as Error).message };
				}
				status.addresses = await addressBook();
			} else status.stock = { received: 0, error: 'Pohoda nedostupná – sklad zůstal z minula' };
			await syncShopFeed(status);
			await syncImages(status);
			await syncB2b(status);
		} finally {
			status.finishedAt = new Date().toISOString();
			status.date = pragueDate();
			await writeStatus(status).catch(() => {});
			console.log('[catalog]', JSON.stringify(status));
			running = null;
		}
		return status;
	})();
	return running;
}

/** Every day at 6:00 (Prague); also right after start when today's run is missing and it's past 6 */
async function addressBook(): Promise<NonNullable<CatalogStatus['addresses']>> {
	try {
		return { companies: (await syncAddressBookFromPohoda()).companies };
	} catch (e) {
		return { companies: 0, error: (e as Error).message };
	}
}

/** Companies from the Pohoda address book were never loaded (first start after that update) */
let addressesChecked = false;
async function addressesMissing() {
	if (addressesChecked) return false;
	const [r] = await db.select({ n: sql<number>`count(${partners.pohodaId})::int` }).from(partners);
	if (r.n > 0) addressesChecked = true;
	return r.n === 0;
}

/** e-shop items exist but none knows its product group (feed downloaded by an older version) */
let groupsChecked = false;
async function groupsMissing() {
	if (groupsChecked) return false;
	const [r] = await db
		.select({ all: sql<number>`count(*)::int`, grouped: sql<number>`count(${shopItems.groupId})::int` })
		.from(shopItems);
	groupsChecked = true; // one attempt per server start; otherwise the normal 6:00 run fills them
	return r.all > 0 && r.grouped === 0;
}

export function startCatalogSchedule() {
	const g = globalThis as unknown as { __wmsCatalogTimer?: ReturnType<typeof setInterval> };
	if (g.__wmsCatalogTimer) return;
	const tick = async () => {
		try {
			if (running) return;
			// supplier picker: load the Pohoda address book once without waiting for 6:00 (waits until Pohoda is on)
			if ((await addressesMissing()) && (await checkPohodaStatus())) {
				const r = await addressBook();
				console.log('[addresses]', JSON.stringify(r));
				addressesChecked = true; // one try per start; the daily 6:00 run loads it again
			}
			// right after the update that added product groups: fill them in once, without waiting for 6:00
			if (!(await groupsMissing())) {
				if (pragueHour() < RUN_HOUR) return;
				const s = await readStatus();
				if (s.date === pragueDate()) return;
				// a run that started less than 2 h ago and never finished (server restarted mid-run) is retried later
				if (s.startedAt && !s.finishedAt && Date.now() - Date.parse(s.startedAt) < 2 * 3600e3) return;
			}
			await runCatalogSync();
		} catch (e) {
			console.warn('[catalog] failed:', (e as Error).message);
		}
	};
	setTimeout(tick, 90e3);
	g.__wmsCatalogTimer = setInterval(tick, 5 * 60e3);
}
