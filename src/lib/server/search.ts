/**
 * Product search for the scanners.
 * - Word search: "kevin mass" finds "Kevin Levrone Anabolic Mass". Every typed word must appear
 *   somewhere in the name or code, in any order, ignoring case and diacritics.
 * - Grouped results: variants of one e-shop product (Shoptet SHOPITEM, e.g. "Anabolic Mass - 3000 g")
 *   are shown as one row; tapping it lists the flavours. Products the e-shop doesn't know stay single rows.
 */
import { eq } from 'drizzle-orm';
import { db } from './db';
import { productBarcodes, productLocations, products, shopItems } from './db/schema';

type Row = {
	id: number;
	code: string;
	name: string;
	stockQuantity: number;
	groupId: string | null;
	groupName: string | null;
	variantLabel: string | null;
	hasImage: boolean;
	hay: string; // normalized searchable text
	nameWords: string[];
};

export type FlatProduct = { id: number; code: string; name: string; stockQuantity: number };
export type SearchEntry =
	| { kind: 'group'; groupId: string; name: string; count: number; stock: number; thumbCode: string | null }
	| {
			kind: 'product';
			id: number;
			code: string;
			name: string;
			stockQuantity: number;
			thumbCode: string | null;
			/** found by its exact barcode (a scanned EAN) */
			exact?: boolean;
	  };
export type Variant = FlatProduct & { label: string; thumbCode: string | null };

export const normalize = (s: string) =>
	s
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9+%.,]+/g, ' ')
		.trim();

// ---------- in-memory index (≈3 000 products), rebuilt at most every 30 s

let cache: { at: number; rows: Row[] } | null = null;
let building: Promise<Row[]> | null = null;

export function invalidateSearchIndex() {
	cache = null;
}

async function loadRows(): Promise<Row[]> {
	if (cache && Date.now() - cache.at < 30_000) return cache.rows;
	building ??= (async () => {
		try {
			const raw = await db
				.select({
					id: products.id,
					code: products.code,
					name: products.name,
					stockQuantity: products.stockQuantity,
					groupId: shopItems.groupId,
					groupName: shopItems.groupName,
					variantLabel: shopItems.variantLabel,
					imageUrl: shopItems.imageUrl
				})
				.from(products)
				.leftJoin(shopItems, eq(shopItems.code, products.code));
			const rows: Row[] = raw.map((r) => {
				const hay = normalize([r.name, r.code, r.groupName ?? '', r.variantLabel ?? ''].join(' '));
				return {
					id: r.id,
					code: r.code,
					name: r.name,
					stockQuantity: r.stockQuantity,
					groupId: r.groupId,
					groupName: r.groupName,
					variantLabel: r.variantLabel,
					hasImage: Boolean(r.imageUrl),
					hay,
					nameWords: hay.split(' ')
				};
			});
			groupByName(rows);
			cache = { at: Date.now(), rows };
			return rows;
		} finally {
			building = null;
		}
	})();
	return building;
}

/**
 * Products the e-shop feed doesn't have, named like Pohoda variants ("Whey - 2250 g – Příchuť: Vanilla"),
 * are grouped by the part before the parameter. Group ids of these start with "n:".
 */
const VARIANT_NAME = /^(.*?)\s+[–-]\s+([^:–]{2,20}):\s*(.+)$/;
function groupByName(rows: Row[]) {
	// same product/size already known from the e-shop -> join that group
	const feedGroups = new Map<string, Row>();
	for (const r of rows) if (r.groupId && r.groupName) feedGroups.set('n:' + normalize(r.groupName).slice(0, 60), r);
	const found = new Map<string, Row[]>();
	for (const r of rows) {
		if (r.groupId) continue;
		const m = r.name.match(VARIANT_NAME);
		if (!m) continue;
		const key = 'n:' + normalize(m[1]).slice(0, 60);
		found.set(key, [...(found.get(key) ?? []), r]);
	}
	for (const [key, members] of found) {
		const feed = feedGroups.get(key);
		if (!feed && members.length < 2) continue;
		for (const r of members) {
			const m = r.name.match(VARIANT_NAME)!;
			r.groupId = feed?.groupId ?? key;
			r.groupName = feed?.groupName ?? m[1].trim();
			r.variantLabel = m[3].trim();
		}
	}
}

/** null = no match; higher = better (whole words and word starts beat matches inside a word) */
function score(r: Row, tokens: string[]): number | null {
	let s = 0;
	for (const t of tokens) {
		if (!r.hay.includes(t)) return null;
		if (r.nameWords.includes(t)) s += 3;
		else if (r.nameWords.some((w) => w.startsWith(t))) s += 2;
		else s += 1;
	}
	if (normalize(r.code) === tokens.join(' ')) s += 10;
	return s;
}

async function matches(q: string) {
	const tokens = normalize(q).split(' ').filter(Boolean);
	if (!tokens.length) return [];
	const rows = await loadRows();
	const out: { r: Row; s: number }[] = [];
	for (const r of rows) {
		const s = score(r, tokens);
		if (s !== null) out.push({ r, s });
	}
	return out;
}

/** Product with exactly this barcode (scanned EAN typed into a search box) */
async function byBarcode(q: string): Promise<FlatProduct[]> {
	if (!/^\d{6,}$/.test(q)) return [];
	return db
		.select({ id: products.id, code: products.code, name: products.name, stockQuantity: products.stockQuantity })
		.from(productBarcodes)
		.innerJoin(products, eq(products.id, productBarcodes.productId))
		.where(eq(productBarcodes.barcode, q))
		.limit(5);
}

const flat = (r: Row): FlatProduct => ({ id: r.id, code: r.code, name: r.name, stockQuantity: r.stockQuantity });
const byName = (a: Row, b: Row) => a.name.localeCompare(b.name, 'cs');

/** Plain list of products (word search), for screens that pick one product directly */
export async function searchProducts(q: string, limit = 30): Promise<FlatProduct[]> {
	const s = q.trim();
	if (!s) return [];
	const exact = await byBarcode(s);
	const found = (await matches(s)).sort((a, b) => b.s - a.s || byName(a.r, b.r)).map((m) => flat(m.r));
	const seen = new Set(exact.map((p) => p.id));
	return [...exact, ...found.filter((p) => !seen.has(p.id))].slice(0, limit);
}

/** Groups (rows) for a list of matched/selected products, keeping their order */
function toEntries(rows: Row[], all: Row[]): SearchEntry[] {
	const groupSize = new Map<string, Row[]>();
	for (const r of all) if (r.groupId) groupSize.set(r.groupId, [...(groupSize.get(r.groupId) ?? []), r]);
	const out: SearchEntry[] = [];
	const seenGroups = new Set<string>();
	for (const r of rows) {
		const members = r.groupId ? groupSize.get(r.groupId) : undefined;
		if (r.groupId && members && members.length > 1) {
			if (seenGroups.has(r.groupId)) continue;
			seenGroups.add(r.groupId);
			out.push({
				kind: 'group',
				groupId: r.groupId,
				name: r.groupName || r.name,
				count: members.length,
				stock: members.reduce((s, m) => s + m.stockQuantity, 0),
				thumbCode: members.find((m) => m.hasImage)?.code ?? null
			});
		} else {
			out.push({ kind: 'product', ...flat(r), thumbCode: r.hasImage ? r.code : null });
		}
	}
	return out;
}

/** Search results with flavours folded into their product (one row per e-shop product) */
export async function searchGrouped(q: string, limit = 40): Promise<SearchEntry[]> {
	const s = q.trim();
	if (!s) return [];
	const all = await loadRows();
	const exactIds = new Set((await byBarcode(s)).map((p) => p.id));
	// a scanned EAN shows the exact flavour itself, not its whole group
	const exact: SearchEntry[] = all
		.filter((r) => exactIds.has(r.id))
		.map((r) => ({ kind: 'product', ...flat(r), thumbCode: r.hasImage ? r.code : null, exact: true }));
	const found = (await matches(s)).filter((m) => !exactIds.has(m.r.id));
	// a group ranks by its best matching variant
	found.sort((a, b) => b.s - a.s || (a.r.groupName ?? a.r.name).localeCompare(b.r.groupName ?? b.r.name, 'cs'));
	return [...exact, ...toEntries(found.map((m) => m.r), all)].slice(0, limit);
}

/** Rows for the given product codes in this order (recently used products on the scanner) */
export async function entriesForCodes(codes: string[]): Promise<SearchEntry[]> {
	const all = await loadRows();
	const byCode = new Map(all.map((r) => [r.code, r]));
	const rows = codes.map((c) => byCode.get(c)).filter((r): r is Row => Boolean(r));
	return toEntries(rows, all);
}

/** All flavours/variants of one product (stock is at most 30 s old) */
export async function groupVariants(groupId: string): Promise<{ name: string; variants: Variant[] }> {
	const members = (await loadRows()).filter((r) => r.groupId === groupId);
	members.sort((a, b) => (a.variantLabel || a.name).localeCompare(b.variantLabel || b.name, 'cs'));
	return {
		name: members[0]?.groupName ?? '',
		variants: members.map((r) => ({ ...flat(r), label: r.variantLabel || r.name, thumbCode: r.hasImage ? r.code : null }))
	};
}

// ---------- products without a warehouse position (map → "Bez pozice")

export type UnplacedEntry =
	| { kind: 'group'; groupId: string; name: string; count: number; stock: number; thumbCode: string | null }
	| { kind: 'product'; id: number; code: string; name: string; stockQuantity: number; thumbCode: string | null };

async function unplacedRows(onlyStock: boolean) {
	const placed = new Set(
		(await db.selectDistinct({ id: productLocations.productId }).from(productLocations)).map((r) => r.id)
	);
	return (await loadRows()).filter((r) => !placed.has(r.id) && (!onlyStock || r.stockQuantity > 0));
}

/**
 * Products that aren't on any position yet, flavours folded into their product (only the flavours
 * without a position count). Most stock first; with a search the best match first.
 */
export async function unplacedGrouped(q: string, onlyStock: boolean, limit = 150) {
	const rows = await unplacedRows(onlyStock);
	const tokens = normalize(q).split(' ').filter(Boolean);
	const scored = tokens.length
		? rows.map((r) => ({ r, s: score(r, tokens) })).filter((m): m is { r: Row; s: number } => m.s !== null)
		: rows.map((r) => ({ r, s: 0 }));
	const members = new Map<string, Row[]>();
	for (const r of rows) if (r.groupId) members.set(r.groupId, [...(members.get(r.groupId) ?? []), r]);
	const best = new Map<string, number>();
	const entries: { e: UnplacedEntry; s: number }[] = [];
	for (const { r, s } of scored) {
		const m = r.groupId ? members.get(r.groupId) : undefined;
		if (r.groupId && m && m.length > 1) {
			if (best.has(r.groupId)) {
				best.set(r.groupId, Math.max(best.get(r.groupId)!, s));
				continue;
			}
			best.set(r.groupId, s);
			entries.push({
				e: {
					kind: 'group',
					groupId: r.groupId,
					name: r.groupName || r.name,
					count: m.length,
					stock: m.reduce((a, x) => a + x.stockQuantity, 0),
					thumbCode: m.find((x) => x.hasImage)?.code ?? null
				},
				s
			});
		} else entries.push({ e: { kind: 'product', ...flat(r), thumbCode: r.hasImage ? r.code : null }, s });
	}
	for (const x of entries) if (x.e.kind === 'group') x.s = best.get(x.e.groupId) ?? x.s;
	const stockOf = (e: UnplacedEntry) => (e.kind === 'group' ? e.stock : e.stockQuantity);
	entries.sort((a, b) => b.s - a.s || stockOf(b.e) - stockOf(a.e) || a.e.name.localeCompare(b.e.name, 'cs'));
	return {
		entries: entries.slice(0, limit).map((x) => x.e),
		more: Math.max(0, entries.length - limit),
		products: rows.length,
		inStock: onlyStock ? rows.length : rows.filter((r) => r.stockQuantity > 0).length
	};
}

/** Flavours of one product that have no position yet (most stock first) */
export async function unplacedVariants(groupId: string, onlyStock: boolean): Promise<{ name: string; variants: Variant[] }> {
	const m = (await unplacedRows(onlyStock)).filter((r) => r.groupId === groupId);
	m.sort((a, b) => b.stockQuantity - a.stockQuantity || (a.variantLabel || a.name).localeCompare(b.variantLabel || b.name, 'cs'));
	return {
		name: m[0]?.groupName ?? '',
		variants: m.map((r) => ({ ...flat(r), label: r.variantLabel || r.name, thumbCode: r.hasImage ? r.code : null }))
	};
}
