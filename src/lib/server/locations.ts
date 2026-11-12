/**
 * Product positions in the warehouse (one product can be in several places).
 * Kept only in the WMS – nothing is written to Pohoda.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from './db';
import { appMeta, productLocations, products } from './db/schema';
import { resolveBarcode } from './wms';
import { getLocation, parseLocation } from '$lib/warehouse/layout';
import { brandColors, brandOf, type BrandColor } from '$lib/warehouse/brands';

export type PlacedItem = {
	id: number;
	location: string;
	unit: 'kus' | 'krabice';
	pack: number;
	productId: number;
	code: string;
	name: string;
	brand: string;
	createdAt: string;
	operatorCode: string | null;
};

// brand colours are computed over all products, so they stay the same whatever is placed where
let colorCache: { at: number; colors: Record<string, BrandColor> } | null = null;
async function allBrandColors() {
	if (colorCache && Date.now() - colorCache.at < 10 * 60_000) return colorCache.colors;
	const rows = await db.select({ code: products.code, name: products.name }).from(products);
	const colors = brandColors(rows.map((r) => brandOf(r.code, r.name)));
	colorCache = { at: Date.now(), colors };
	return colors;
}

const toItem = (r: {
	id: number;
	location: string;
	unit: string;
	pack: number;
	productId: number;
	code: string;
	name: string;
	createdAt: Date;
	operatorCode: string | null;
}): PlacedItem => ({
	...r,
	unit: r.unit === 'krabice' ? 'krabice' : 'kus',
	brand: brandOf(r.code, r.name).key,
	createdAt: r.createdAt.toISOString()
});

const cols = {
	id: productLocations.id,
	location: productLocations.location,
	unit: productLocations.unit,
	pack: productLocations.pack,
	productId: productLocations.productId,
	code: products.code,
	name: products.name,
	createdAt: productLocations.createdAt,
	operatorCode: productLocations.operatorCode
};

/** Everything placed + the colours of the brands in it (for the map) */
export async function mapData() {
	const rows = await db
		.select(cols)
		.from(productLocations)
		.innerJoin(products, eq(products.id, productLocations.productId))
		.orderBy(asc(productLocations.location), asc(products.name));
	const items = rows.map(toItem);
	const all = await allBrandColors();
	const brands: Record<string, BrandColor> = {};
	for (const it of items) brands[it.brand] = all[it.brand] ?? { key: it.brand, name: it.brand, body: 0xb08a5a, top: 0xb08a5a };
	return { items, brands };
}

export async function productsAt(location: string) {
	const rows = await db
		.select(cols)
		.from(productLocations)
		.innerJoin(products, eq(products.id, productLocations.productId))
		.where(eq(productLocations.location, location))
		.orderBy(asc(products.name));
	return rows.map(toItem);
}

/** productId -> its positions */
export async function locationsOf(productIds: number[]) {
	const out: Record<number, { location: string; unit: 'kus' | 'krabice' }[]> = {};
	if (!productIds.length) return out;
	const rows = await db
		.select({ productId: productLocations.productId, location: productLocations.location, unit: productLocations.unit })
		.from(productLocations)
		.where(inArray(productLocations.productId, [...new Set(productIds)]))
		.orderBy(asc(productLocations.location));
	for (const r of rows) (out[r.productId] ??= []).push({ location: r.location, unit: r.unit === 'krabice' ? 'krabice' : 'kus' });
	return out;
}

/**
 * Puts a product on a position. A scanned box EAN (multiplier > 1) places a box, a single EAN single packages.
 * Placing the same thing twice is fine (nothing changes).
 */
export async function placeProduct(input: { location: string; barcode?: string; productId?: number; unit?: 'kus' | 'krabice'; operatorCode?: string | null }) {
	const location = parseLocation(input.location);
	if (!location) throw new Error(`Neznámá pozice: ${input.location}`);
	let productId = input.productId ?? 0;
	let pack = 1;
	let unit: 'kus' | 'krabice' = input.unit ?? 'kus';
	if (input.barcode) {
		const bc = await resolveBarcode(input.barcode);
		if (!bc) return { ok: false as const, unknown: true, message: `Neznámý EAN: ${input.barcode}` };
		productId = bc.productId;
		pack = bc.multiplier;
		unit = bc.multiplier > 1 ? 'krabice' : 'kus';
	}
	const [p] = await db.select({ id: products.id, code: products.code, name: products.name }).from(products).where(eq(products.id, productId)).limit(1);
	if (!p) return { ok: false as const, message: 'Produkt nenalezen' };
	const [row] = await db
		.insert(productLocations)
		.values({ productId, location, unit, pack, operatorCode: input.operatorCode ?? null })
		.onConflictDoNothing()
		.returning();
	const loc = getLocation(location)!;
	const what = unit === 'krabice' ? `krabice${pack > 1 ? ` (${pack} ks)` : ''}` : 'kusy';
	return {
		ok: true as const,
		added: Boolean(row),
		location,
		unit,
		product: p,
		message: row ? `📍 ${p.name} → ${location} (${what})` : `${p.name} už na ${location} je (${what})`,
		label: loc.label
	};
}

export async function removePlacement(id: number) {
	const [row] = await db.delete(productLocations).where(eq(productLocations.id, id)).returning();
	return row ?? null;
}

/** Removes one product from one position (all units) */
export async function removeProductFrom(productId: number, location: string) {
	return db
		.delete(productLocations)
		.where(and(eq(productLocations.productId, productId), eq(productLocations.location, location)))
		.returning();
}

/** All positions of one product (with row ids for moving / removing) */
export async function placementsOf(productId: number) {
	const rows = await db
		.select(cols)
		.from(productLocations)
		.innerJoin(products, eq(products.id, productLocations.productId))
		.where(eq(productLocations.productId, productId))
		.orderBy(asc(productLocations.unit), asc(productLocations.location));
	return rows.map(toItem);
}

/** Moves one placement to another position (if the product is already there, the two merge) */
export async function movePlacement(id: number, to: string, operatorCode?: string | null) {
	const location = parseLocation(to);
	if (!location) throw new Error(`Neznámá pozice: ${to}`);
	const [row] = await db.select().from(productLocations).where(eq(productLocations.id, id)).limit(1);
	if (!row) throw new Error('Tahle pozice už neexistuje – obnov okno');
	if (row.location === location) return { row, from: row.location };
	const [clash] = await db
		.select({ id: productLocations.id })
		.from(productLocations)
		.where(and(eq(productLocations.productId, row.productId), eq(productLocations.location, location), eq(productLocations.unit, row.unit)))
		.limit(1);
	if (clash) await db.delete(productLocations).where(eq(productLocations.id, id));
	else await db.update(productLocations).set({ location, operatorCode: operatorCode ?? null, createdAt: new Date() }).where(eq(productLocations.id, id));
	return { row, from: row.location };
}

// ---------- setting: ask for a position after every scan of a product without one (default on)
let askCache: boolean | null = null;
export async function askOnScan() {
	if (askCache !== null) return askCache;
	const [row] = await db.select().from(appMeta).where(eq(appMeta.key, 'ask_location')).limit(1);
	askCache = row ? row.value === '1' : true;
	return askCache;
}
export async function setAskOnScan(on: boolean) {
	await db
		.insert(appMeta)
		.values({ key: 'ask_location', value: on ? '1' : '0' })
		.onConflictDoUpdate({ target: appMeta.key, set: { value: on ? '1' : '0' } });
	askCache = on;
}
