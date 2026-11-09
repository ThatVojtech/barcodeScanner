import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { products, productBarcodes } from '$lib/server/db/schema';
import { resolveBarcode, productBarcodesList, normalizeBarcode } from '$lib/server/wms';
import { checkPohodaStatus, pushBarcodesToPohoda } from '$lib/server/pohoda';
import { logActivity } from '$lib/server/auth';
import { eanWarningsForProduct } from '$lib/server/ean-check';
import { autoLabel, isAutoLabel } from '$lib/ean';

export const GET = async ({ params }) => {
	const code = normalizeBarcode(params.code);
	const [bc, pohodaOnline] = await Promise.all([resolveBarcode(code), checkPohodaStatus()]);

	if (bc) {
		if (bc.fromEshopFallback && pohodaOnline && !bc.syncedToPohoda && bc.multiplier === 1) {
			try {
				await pushBarcodesToPohoda([bc.id]);
				bc.syncedToPohoda = true;
			} catch {}
		}

		return json({
			found: true,
			pohodaOnline,
			fromEshopFallback: bc.fromEshopFallback,
			queuedForPohoda: (!bc.syncedToPohoda && bc.multiplier === 1) || bc.product.eanDirty,
			barcode: bc,
			product: bc.product,
			barcodes: await productBarcodesList(bc.productId),
			eanWarnings: await eanWarningsForProduct(bc.productId).catch(() => [])
		});
	}

	// Also allow looking up directly by product SKU code (when selected from search)
	const [prod] = await db.select().from(products).where(eq(products.code, code)).limit(1);
	if (prod) {
		const bcs = await productBarcodesList(prod.id);
		return json({
			found: true,
			pohodaOnline,
			fromEshopFallback: false,
			queuedForPohoda: prod.eanDirty || bcs.some((b) => !b.syncedToPohoda && b.multiplier === 1),
			barcode: bcs[0] ?? { barcode: prod.code, multiplier: 1, label: 'Kód produktu' },
			product: prod,
			barcodes: bcs,
			eanWarnings: await eanWarningsForProduct(prod.id).catch(() => [])
		});
	}

	return json({ found: false, pohodaOnline, code });
};

export const DELETE = async ({ params, locals }) => {
	const code = normalizeBarcode(params.code);
	const existing = await db.query.productBarcodes.findFirst({
		where: eq(productBarcodes.barcode, code),
		with: { product: true }
	});
	if (!existing) return json({ ok: false, error: 'EAN nebyl nalezen' }, { status: 404 });

	await db.delete(productBarcodes).where(eq(productBarcodes.id, existing.id));
	await logActivity(locals.operator, 'ean_delete', existing.barcode, {
		product: existing.product.code,
		multiplier: existing.multiplier
	});

	let syncedImmediately = false;
	let queuedForPohoda = false;
	const pohodaOnline = await checkPohodaStatus();

	// If deleted barcode was stored in Pohoda (<stk:EAN>), mark dirty & sync to Pohoda
	if (existing.product.pohodaEan === existing.barcode) {
		await db.update(products).set({ eanDirty: true }).where(eq(products.id, existing.productId));
		if (pohodaOnline) {
			try {
				await pushBarcodesToPohoda(undefined, existing.productId);
				syncedImmediately = true;
			} catch {
				queuedForPohoda = true;
			}
		} else {
			queuedForPohoda = true;
		}
	}

	const remaining = await productBarcodesList(existing.productId);
	return json({
		ok: true,
		pohodaOnline,
		syncedImmediately,
		queuedForPohoda,
		barcodes: remaining,
		eanWarnings: await eanWarningsForProduct(existing.productId).catch(() => [])
	});
};

export const PATCH = async ({ params, request, locals }) => {
	const code = normalizeBarcode(params.code);
	const body = await request.json();
	const multiplier = Math.max(1, Math.trunc(Number(body.multiplier) || 1));

	const existing = await db.query.productBarcodes.findFirst({
		where: eq(productBarcodes.barcode, code)
	});
	if (!existing) return json({ ok: false, error: 'EAN nebyl nalezen' }, { status: 404 });
	// "Krabice 12ks" changed to 1 piece becomes "Kus" (a label typed by hand is kept)
	const typed = body.label ? String(body.label).trim() : '';
	const label = typed && !(multiplier !== existing.multiplier && isAutoLabel(typed)) ? typed : autoLabel(multiplier);

	await db
		.update(productBarcodes)
		.set({ multiplier, label })
		.where(eq(productBarcodes.id, existing.id));
	await logActivity(locals.operator, 'ean_edit', existing.barcode, {
		multiplier: `${existing.multiplier} → ${multiplier}`,
		label
	});

	return json({
		ok: true,
		barcodes: await productBarcodesList(existing.productId)
	});
};
