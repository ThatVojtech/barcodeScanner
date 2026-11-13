import { eq } from 'drizzle-orm';
import { db } from './db';
import { appMeta } from './db/schema';

/**
 * "Nákupka" price level: purchase price from the stock card (last receipt, without VAT)
 * + VAT + a small markup (default 1 %), used at the pokladna (key 9) and for custom order prices.
 */
let markupCache: number | null = null;
export async function costMarkup() {
	if (markupCache !== null) return markupCache;
	const [row] = await db.select().from(appMeta).where(eq(appMeta.key, 'cost_markup')).limit(1);
	const v = row ? parseFloat(row.value) : 1;
	markupCache = Number.isFinite(v) ? v : 1;
	return markupCache;
}
export async function setCostMarkup(pct: number) {
	if (!Number.isFinite(pct) || pct < -50 || pct > 200) throw new Error('Přirážka musí být mezi −50 a 200 %');
	const value = String(Math.round(pct * 100) / 100);
	await db.insert(appMeta).values({ key: 'cost_markup', value }).onConflictDoUpdate({ target: appMeta.key, set: { value } });
	markupCache = parseFloat(value);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Purchase price with VAT (no markup); 0 when the card has no purchase price */
export const purchaseWithVat = (p: { purchasingPrice: number; vatRate: number }) =>
	p.purchasingPrice > 0 ? round2(p.purchasingPrice * (1 + p.vatRate / 100)) : 0;

/** Nákupka + markup, with VAT; 0 when the card has no purchase price */
export const costPriceWithVat = (p: { purchasingPrice: number; vatRate: number }, markupPct: number) =>
	p.purchasingPrice > 0 ? round2(p.purchasingPrice * (1 + p.vatRate / 100) * (1 + markupPct / 100)) : 0;
