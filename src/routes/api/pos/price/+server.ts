import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { resolveBarcode } from '$lib/server/wms';
import { db } from '$lib/server/db';
import { products, shopItems } from '$lib/server/db/schema';
import { fetchB2b, getB2b, normalizeB2b, storeB2b, type B2bTiers } from '$lib/server/catalog';
import { costMarkup, costPriceWithVat } from '$lib/server/pricing';

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Prices for one product, from the local cache (no internet needed):
 * - retail (MoC): e-shop price from the Shoptet feed; else B2B MoC; else Pohoda selling price
 * - tiers: B2B prices cached nightly; asked live (and cached) only when missing
 */
export const GET = async ({ url }) => {
	const rawCode = (url.searchParams.get('code') ?? '').trim();
	if (!rawCode) return json({ ok: false, error: 'Chybí kód produktu' }, { status: 400 });

	try {
		const localBc = await resolveBarcode(rawCode);
		const scanMultiplier = localBc?.multiplier ?? 1;
		const scanLabel = localBc?.label ?? null;

		let prod = localBc?.product ?? null;
		if (!prod) [prod] = await db.select().from(products).where(eq(products.code, rawCode)).limit(1);

		let b2bLive: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
		let tiers: B2bTiers | null = prod ? await getB2b(prod.code) : null;
		if (!tiers) {
			// not cached yet (new product or the nightly run hasn't happened): ask B2B now and keep the answer
			b2bLive = await fetchB2b(prod?.code ?? rawCode, 4000);
			if (!b2bLive && prod && prod.code !== rawCode) b2bLive = await fetchB2b(rawCode, 4000);
			if (b2bLive) {
				tiers = normalizeB2b(b2bLive);
				if (!prod && b2bLive.code) [prod] = await db.select().from(products).where(eq(products.code, String(b2bLive.code))).limit(1);
				await storeB2b(prod?.code ?? String(b2bLive.code ?? rawCode), b2bLive).catch(() => {});
			}
		}

		if (!prod && !b2bLive) {
			return json({ ok: false, unknownInMedusa: true, knownInWms: false, error: `Neznámý kód / EAN: ${rawCode}` }, { status: 404 });
		}

		const code = prod?.code ?? String(b2bLive?.code ?? rawCode);
		const [shop] = await db.select().from(shopItems).where(eq(shopItems.code, code)).limit(1);

		const vatRate = Number(prod?.vatRate || shop?.vatRate || b2bLive?.vat_rate || 12);
		const vatMult = 1 + vatRate / 100;
		const pohodaNoVat = Number(prod?.sellingPrice ?? 0);
		const pohodaWithVat = round2(pohodaNoVat * vatMult);

		let retailSource: 'eshop' | 'b2b' | 'pohoda' = 'pohoda';
		let mocWithVat = pohodaWithVat;
		let mocNoVat = pohodaNoVat;
		if (shop && shop.priceVat > 0) {
			retailSource = 'eshop';
			mocWithVat = shop.priceVat;
			mocNoVat = round2(shop.priceVat / vatMult);
		} else if (tiers && tiers.moc.with_vat > 0) {
			retailSource = 'b2b';
			mocWithVat = tiers.moc.with_vat;
			mocNoVat = tiers.moc.without_vat;
		}

		// Pohoda price differs from the e-shop (only meaningful when the e-shop has the product)
		const priceDiff = retailSource === 'eshop' && Math.abs(pohodaWithVat - mocWithVat) >= 0.5;
		const tier = (t: { with_vat: number; without_vat: number; label: string } | undefined, label: string) => ({
			with_vat: t?.with_vat || mocWithVat,
			without_vat: t?.without_vat || mocNoVat,
			label: t?.label || label
		});
		const hasImage = Boolean(shop?.imageUrl || tiers?.thumbnail);
		// "Nákupka" level (key 9): purchase price of the last receipt + VAT + markup; 0 = card has no purchase price
		const markup = await costMarkup();
		const nakupVat = prod ? costPriceWithVat({ purchasingPrice: prod.purchasingPrice, vatRate }, markup) : 0;

		return json({
			ok: true,
			code,
			barcode: String(b2bLive?.barcode || rawCode),
			title: String(b2bLive?.title || shop?.name || prod?.name || rawCode),
			variant_title: b2bLive?.variant_title ? String(b2bLive.variant_title) : null,
			full_name: String(b2bLive?.full_name || shop?.name || prod?.name || rawCode),
			// served by this server (cached on disk), so the scanner doesn't wait for the e-shop CDN
			thumbnail: hasImage ? `/api/thumb/${encodeURIComponent(code)}` : null,
			vat_rate: vatRate,
			package_qty: Math.max(1, Number(b2bLive?.package_qty ?? 1)),
			scan_multiplier: scanMultiplier,
			scan_label: scanLabel,
			stock_qty: prod?.stockQuantity ?? null,
			retail_source: retailSource,
			action_price_vat: shop?.actionPriceVat || 0,
			pohoda_selling_vat: pohodaWithVat,
			price_diff: priceDiff,
			b2b_updated: tiers ? true : false,
			tiers: {
				moc: { with_vat: mocWithVat, without_vat: mocNoVat, label: 'MoC (Doporučená)' },
				standard: { with_vat: tiers?.standard.with_vat || 0, without_vat: tiers?.standard.without_vat || 0, label: tiers?.standard.label || 'Standard' },
				silver: tier(tiers?.silver, 'Silver'),
				gold: tier(tiers?.gold, 'Gold'),
				plat: tier(tiers?.plat, 'Platinum'),
				nakup: { with_vat: nakupVat, without_vat: Math.round((nakupVat / vatMult) * 100) / 100, label: `Nákupka + ${markup} %` }
			}
		});
	} catch (e) {
		return json({ ok: false, error: 'Chyba ceníku: ' + (e as Error).message }, { status: 502 });
	}
};
