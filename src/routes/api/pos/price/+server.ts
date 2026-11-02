import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { resolveBarcode } from '$lib/server/wms';
import { db } from '$lib/server/db';
import { products } from '$lib/server/db/schema';
import { eq } from 'drizzle-orm';

const POS_URL = () => env.POS_API_URL || 'https://b2b.fitprosport.cz/api/store/pos/price';
const POS_KEY = () => env.POS_API_KEY ?? '';

async function fetchMedusaPrice(code: string) {
	const url = `${POS_URL()}?code=${encodeURIComponent(code)}`;
	const res = await fetch(url, {
		headers: { 'x-pos-token': POS_KEY() },
		signal: AbortSignal.timeout(8000)
	});
	if (!res.ok) return null;
	const data = await res.json();
	return data?.success ? data : null;
}

export const GET = async ({ url }) => {
	const rawCode = (url.searchParams.get('code') ?? '').trim();
	if (!rawCode) return json({ ok: false, error: 'Chybí kód produktu' }, { status: 400 });

	try {
		// 1. Check local WMS barcode table (handles learned carton multipliers & batch EANs)
		const localBc = await resolveBarcode(rawCode);
		const scanMultiplier = localBc?.multiplier ?? 1;
		const scanLabel = localBc?.label ?? null;

		// 2. Query Medusa POS API (try scanned code first, fallback to Pohoda SKU from local DB)
		let medusa = await fetchMedusaPrice(rawCode);
		if (!medusa && localBc?.product?.code && localBc.product.code !== rawCode) {
			medusa = await fetchMedusaPrice(localBc.product.code);
		}

		// Find local product by barcode or by SKU
		let localProd = localBc?.product ?? null;
		if (!localProd) {
			const sku = medusa?.code ? String(medusa.code) : rawCode;
			const [p] = await db.select().from(products).where(eq(products.code, sku)).limit(1);
			if (p) localProd = p;
		}

		if (!medusa && !localProd) {
			return json(
				{
					ok: false,
					unknownInMedusa: true,
					knownInWms: false,
					error: `Neznámý kód / EAN: ${rawCode}`
				},
				{ status: 404 }
			);
		}

		const vatRate = Number(medusa?.vat_rate ?? localProd?.vatRate ?? 12);
		const vatMult = 1 + vatRate / 100;
		const pohodaNoVat = Number(localProd?.sellingPrice ?? 0);
		const pohodaWithVat = Math.round(pohodaNoVat * vatMult * 100) / 100;

		const medusaMocWithVat = Number(medusa?.dpc?.with_vat ?? medusa?.prices?.dpc?.with_vat ?? 0);
		const medusaMocNoVat = Number(medusa?.dpc?.without_vat ?? medusa?.prices?.dpc?.without_vat ?? 0);

		const mocWithVat = medusaMocWithVat > 0 ? medusaMocWithVat : pohodaWithVat;
		const mocNoVat = medusaMocNoVat > 0 ? medusaMocNoVat : pohodaNoVat;

		return json({
			ok: true,
			code: String(medusa?.code ?? localProd?.code ?? rawCode),
			barcode: String(medusa?.barcode || rawCode),
			title: String(medusa?.title || localProd?.name || rawCode),
			variant_title: medusa?.variant_title ? String(medusa.variant_title) : null,
			full_name: String(medusa?.full_name || medusa?.title || localProd?.name || rawCode),
			thumbnail: medusa?.thumbnail ? String(medusa.thumbnail) : null,
			vat_rate: vatRate,
			package_qty: Math.max(1, Number(medusa?.package_qty ?? 1)),
			scan_multiplier: scanMultiplier,
			scan_label: scanLabel,
			stock_qty: localProd?.stockQuantity ?? null,
			tiers: {
				moc: {
					with_vat: mocWithVat,
					without_vat: mocNoVat,
					label: 'MoC (Doporučená)'
				},
				standard: {
					with_vat: Number(medusa?.standard?.with_vat ?? medusa?.prices?.standard?.with_vat ?? 0),
					without_vat: Number(medusa?.standard?.without_vat ?? medusa?.prices?.standard?.without_vat ?? 0),
					label: String(medusa?.standard?.label || 'Standard')
				},
				silver: {
					with_vat: Number(medusa?.silver?.with_vat ?? medusa?.prices?.silver?.with_vat ?? 0) || mocWithVat,
					without_vat: Number(medusa?.silver?.without_vat ?? medusa?.prices?.silver?.without_vat ?? 0) || mocNoVat,
					label: String(medusa?.silver?.label || 'Silver')
				},
				gold: {
					with_vat: Number(medusa?.gold?.with_vat ?? medusa?.prices?.gold?.with_vat ?? 0) || mocWithVat,
					without_vat: Number(medusa?.gold?.without_vat ?? medusa?.prices?.gold?.without_vat ?? 0) || mocNoVat,
					label: String(medusa?.gold?.label || 'Gold')
				},
				plat: {
					with_vat: Number(medusa?.platinum?.with_vat ?? medusa?.prices?.platinum?.with_vat ?? 0) || mocWithVat,
					without_vat: Number(medusa?.platinum?.without_vat ?? medusa?.prices?.platinum?.without_vat ?? 0) || mocNoVat,
					label: String(medusa?.platinum?.label || 'Platinum')
				}
			}
		});
	} catch (e) {
		return json({ ok: false, error: 'Chyba spojení s ceníkem: ' + (e as Error).message }, { status: 502 });
	}
};
