import { and, eq, ilike, sql } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import { db } from './db';
import { products, productBarcodes, orders, orderItems } from './db/schema';
import { isOrderSending } from './sending';
import { CHECKSUM_MSG, eanChecksumOk, eanProblem } from '$lib/ean';

export const normalizeBarcode = (c: string) => c.trim().replace(/\s+/g, '');
const isNumericBarcode = (c: string) => /^\d{6,18}$/.test(c);

const POS_URL = () => env.POS_API_URL || 'https://b2b.fitprosport.cz/api/store/pos/price';
const POS_KEY = () => env.POS_API_KEY ?? '';

export async function resolveBarcode(code: string) {
	const norm = normalizeBarcode(code);
	if (!norm) return null;
	const bc = await db.query.productBarcodes.findFirst({
		where: eq(productBarcodes.barcode, norm),
		with: { product: true }
	});
	if (bc) return Object.assign(bc, { fromEshopFallback: false });

	// Fallback: only query E-shop for numeric EAN barcodes not yet in our local DB
	if (!isNumericBarcode(norm)) return null;

	try {
		const res = await fetch(`${POS_URL()}?code=${encodeURIComponent(norm)}`, {
			headers: { 'x-pos-token': POS_KEY() },
			signal: AbortSignal.timeout(4500)
		});
		if (res.ok) {
			const medusa = await res.json();
			if (medusa?.success && medusa?.code) {
				const [prod] = await db
					.select()
					.from(products)
					.where(eq(products.code, String(medusa.code)))
					.limit(1);
				if (prod) {
					await db
						.insert(productBarcodes)
						.values({
							barcode: norm,
							productId: prod.id,
							multiplier: 1,
							label: 'Kus (E-shop)',
							// Only queue for Pohoda if the product in Pohoda has no EAN yet
							syncedToPohoda: Boolean(prod.pohodaEan)
						})
						.onConflictDoNothing();
					const resolved = await db.query.productBarcodes.findFirst({
						where: eq(productBarcodes.barcode, norm),
						with: { product: true }
					});
					if (resolved) return Object.assign(resolved, { fromEshopFallback: true });
				}
			}
		}
	} catch {}

	return null;
}

/** Looks up a product in the Medusa POS API by EAN or SKU (null when unknown / offline) */
export async function fetchMedusaProduct(code: string, timeoutMs = 4500) {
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

/** Products that have no per-piece barcode (multiplier 1) in the WMS */
export async function productsWithoutEan() {
	return db
		.select({
			id: products.id,
			code: products.code,
			name: products.name,
			stockQuantity: products.stockQuantity,
			pohodaEan: products.pohodaEan
		})
		.from(products)
		.where(
			sql`NOT EXISTS (SELECT 1 FROM ${productBarcodes} b WHERE b.product_id = ${products.id} AND b.multiplier = 1)`
		);
}

export async function productBarcodesList(productId: number) {
	return db.select().from(productBarcodes).where(eq(productBarcodes.productId, productId)).orderBy(productBarcodes.multiplier);
}

/** Thrown when the check digit is wrong; the scanner may save it anyway after the user confirms */
export class ChecksumError extends Error {
	checksum = true;
}

export async function learnBarcode(input: {
	barcode: string;
	productId: number;
	multiplier: number;
	label?: string | null;
	allowBadChecksum?: boolean;
}) {
	const barcode = normalizeBarcode(input.barcode);
	const multiplier = Math.trunc(input.multiplier);
	if (!barcode || multiplier < 1) throw new Error('Neplatný kód nebo násobitel');
	const problem = eanProblem(barcode);
	if (problem) throw new Error(problem);
	if (!input.allowBadChecksum && !eanChecksumOk(barcode)) throw new ChecksumError(CHECKSUM_MSG);
	const [row] = await db
		.insert(productBarcodes)
		.values({ barcode, productId: input.productId, multiplier, label: input.label || null, syncedToPohoda: false })
		.onConflictDoNothing()
		.returning();
	if (!row) throw new Error(`EAN ${barcode} už je přiřazen jinému záznamu`);
	return row;
}

// Word search ("kevin mass"), shared with the grouped search
export { searchProducts } from './search';

export async function getOrder(id: number) {
	return db.query.orders.findFirst({
		where: eq(orders.id, id),
		with: {
			items: {
				with: { product: true, originalProduct: true },
				orderBy: orderItems.id
			}
		}
	});
}

type ScanResult =
	| { ok: true; message: string; done: boolean; productId: number; multiplier: number }
	| { ok: false; unknown?: boolean; message: string };

/** Picking scan: adds multiplier * count pcs to the matching order line (atomic, never exceeds requested) */
export async function scanForOrder(orderId: number, code: string, count = 1): Promise<ScanResult> {
	const bc = await resolveBarcode(code);
	if (!bc) return { ok: false, unknown: true, message: `Neznámý EAN: ${code}` };
	const order = await getOrder(orderId);
	if (!order) return { ok: false, message: 'Objednávka nenalezena' };
	if (order.status === 'SYNCED_TO_POHODA') return { ok: false, message: 'Objednávka už je odeslaná do Pohody' };

	const lines = order.items.filter((i) => !i.removed && i.productId === bc.productId);
	if (!lines.length) return { ok: false, message: `${bc.product.name} NENÍ v této objednávce!` };

	const add = bc.multiplier * count;
	const line = lines.find((l) => l.requestedQty - l.pickedQty >= add);
	if (!line) {
		const remaining = lines.reduce((s, l) => s + l.requestedQty - l.pickedQty, 0);
		if (remaining === 0) return { ok: false, message: `${bc.product.name}: už je vychystáno vše!` };
		const what = bc.multiplier > 1 ? `krabici (${bc.multiplier} ks)` : `${add} ks`;
		return { ok: false, message: `Pozor, pípáš ${count > 1 ? count + '× ' : ''}${what}, ale v objednávce zbývají jen ${remaining} ks!` };
	}
	const upd = await db
		.update(orderItems)
		.set({ pickedQty: sql`${orderItems.pickedQty} + ${add}` })
		.where(and(eq(orderItems.id, line.id), sql`${orderItems.pickedQty} + ${add} <= ${orderItems.requestedQty}`))
		.returning();
	if (!upd.length) return { ok: false, message: 'Souběžná změna – zkus znovu' };

	const done = await refreshOrderStatus(orderId);
	return { ok: true, message: `+${add} ks ${bc.product.name}`, done, productId: bc.productId, multiplier: bc.multiplier };
}

export async function resetLine(orderId: number, itemId: number) {
	await db.update(orderItems).set({ pickedQty: 0 }).where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)));
	await refreshOrderStatus(orderId);
}

/** Marks the entire requested quantity of an order item as picked in one click (e.g. 5000 shots) */
export async function fillLine(orderId: number, itemId: number) {
	await db
		.update(orderItems)
		.set({ pickedQty: sql`${orderItems.requestedQty}` })
		.where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)));
	await refreshOrderStatus(orderId);
}

/** Sets how many pieces of a line are picked (0 … ordered), e.g. only 2 of 3 are in stock */
export async function setLineQty(orderId: number, itemId: number, qty: number) {
	const [it] = await db
		.select()
		.from(orderItems)
		.where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)))
		.limit(1);
	if (!it) return { ok: false, message: 'Položka nenalezena' };
	const n = Math.max(0, Math.min(it.requestedQty, Math.trunc(qty)));
	await db.update(orderItems).set({ pickedQty: n }).where(eq(orderItems.id, itemId));
	await refreshOrderStatus(orderId);
	return { ok: true, message: `Vychystáno ${n}/${it.requestedQty} ks` };
}

/** Soft-removes an item from the order (marked as vyřazeno; will be deleted from Pohoda order on completion) */
export async function removeOrderItem(orderId: number, itemId: number) {
	await db
		.update(orderItems)
		.set({ removed: true, pickedQty: 0 })
		.where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)));
	await refreshOrderStatus(orderId);
	return { ok: true, message: 'Položka vyřazena z objednávky' };
}

/** Restores a previously removed item back into the order */
export async function restoreOrderItem(orderId: number, itemId: number) {
	await db
		.update(orderItems)
		.set({ removed: false })
		.where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)));
	await refreshOrderStatus(orderId);
	return { ok: true, message: 'Položka vrácena do objednávky' };
}

/** Swaps (replaces) an order item with another product (by barcode scan or productId) */
export async function swapOrderItem(
	orderId: number,
	itemId: number,
	opts: { newProductId?: number; barcode?: string }
): Promise<{ ok: boolean; unknown?: boolean; message: string }> {
	const [line] = await db
		.select()
		.from(orderItems)
		.where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)))
		.limit(1);
	if (!line) return { ok: false, message: 'Řádek objednávky nenalezen' };

	let targetProduct: typeof products.$inferSelect | undefined;
	let scannedMultiplier = 0;

	if (opts.newProductId) {
		const [p] = await db.select().from(products).where(eq(products.id, opts.newProductId)).limit(1);
		targetProduct = p;
	} else if (opts.barcode) {
		const bc = await resolveBarcode(opts.barcode);
		if (bc) {
			targetProduct = bc.product;
			scannedMultiplier = bc.multiplier;
		} else {
			// Also try matching by SKU code directly
			const [byCode] = await db
				.select()
				.from(products)
				.where(ilike(products.code, opts.barcode.trim()))
				.limit(1);
			if (byCode) {
				targetProduct = byCode;
				scannedMultiplier = 1;
			} else {
				return { ok: false, unknown: true, message: `Neznámý EAN/kód: ${opts.barcode}` };
			}
		}
	}

	if (!targetProduct) return { ok: false, message: 'Nový produkt nenalezen' };
	if (targetProduct.id === line.productId && !line.removed) {
		return { ok: false, message: `${targetProduct.name} už na tomto řádku je` };
	}

	const origId = line.originalProductId ?? line.productId;
	const newOrigId = targetProduct.id === origId ? null : origId;
	// If swapped by scanning a barcode, count the scanned pcs (up to requestedQty); otherwise keep pickedQty or 0
	const newPickedQty =
		scannedMultiplier > 0 ? Math.min(line.requestedQty, scannedMultiplier) : line.pickedQty;

	await db
		.update(orderItems)
		.set({
			productId: targetProduct.id,
			originalProductId: newOrigId,
			removed: false,
			pickedQty: newPickedQty
		})
		.where(eq(orderItems.id, itemId));

	await refreshOrderStatus(orderId);
	return {
		ok: true,
		message: `🔄 Zaměněno za: ${targetProduct.code} – ${targetProduct.name}${newPickedQty > 0 ? ` (${newPickedQty}/${line.requestedQty} ks)` : ''}`
	};
}

/** Reverts a swapped order item back to its original product */
export async function revertSwapOrderItem(orderId: number, itemId: number) {
	const [line] = await db
		.select()
		.from(orderItems)
		.where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)))
		.limit(1);
	if (!line || !line.originalProductId) return { ok: false, message: 'Položka nebyla zaměněna' };

	await db
		.update(orderItems)
		.set({
			productId: line.originalProductId,
			originalProductId: null,
			removed: false,
			pickedQty: 0
		})
		.where(eq(orderItems.id, itemId));

	await refreshOrderStatus(orderId);
	return { ok: true, message: 'Vrácen původní produkt' };
}

/**
 * Takes a finished order back out of the queue ("Dokončit" undone), so it can be picked again.
 * Refused once the výdejka exists or while it is being created.
 */
export async function reopenOrder(orderId: number) {
	if (isOrderSending(orderId)) throw new Error('Výdejka se právě vytváří – počkej, až doběhne');
	const [o] = await db
		.update(orders)
		.set({ completedAt: null })
		.where(and(eq(orders.id, orderId), sql`${orders.status} <> 'SYNCED_TO_POHODA'`))
		.returning({ orderNumber: orders.orderNumber });
	if (!o) throw new Error('Objednávka už je v Pohodě vyřízená – nejde vrátit');
	await refreshOrderStatus(orderId);
	return o;
}

async function refreshOrderStatus(orderId: number) {
	const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
	const active = items.filter((i) => !i.removed);
	const done = active.length > 0 && active.every((i) => i.pickedQty >= i.requestedQty);
	const any =
		active.some((i) => i.pickedQty > 0) ||
		items.some((i) => i.removed || i.originalProductId != null);
	await db
		.update(orders)
		.set({ status: done ? 'PICKED' : any ? 'PICKING' : 'PENDING' })
		.where(and(eq(orders.id, orderId), sql`${orders.status} <> 'SYNCED_TO_POHODA'`));
	return done;
}
