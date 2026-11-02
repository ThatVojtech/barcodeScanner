import { sql } from 'drizzle-orm';
import { db } from '$lib/server/db';

// Products whose Pohoda selling price (with VAT) differs from the e-shop price by 0.50 Kč or more
export const load = async () => {
	const rows = await db.execute(sql`
		SELECT p.id, p.code, p.name, p.stock_quantity AS "stockQuantity",
		       round((p.selling_price * (1 + p.vat_rate / 100.0))::numeric, 2)::float AS "pohodaVat",
		       s.price_vat AS "shopVat", s.action_price_vat AS "actionVat",
		       (s.vat_rate <> 0 AND s.vat_rate <> p.vat_rate) AS "vatMismatch"
		FROM products p JOIN shop_items s ON s.code = p.code
		WHERE s.price_vat > 0
		  AND abs(p.selling_price * (1 + p.vat_rate / 100.0) - s.price_vat) >= 0.5
	`);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const items = ((rows as any).rows ?? rows) as {
		id: number;
		code: string;
		name: string;
		stockQuantity: number;
		pohodaVat: number;
		shopVat: number;
		actionVat: number;
		vatMismatch: boolean;
	}[];
	const withPct = items.map((i) => ({ ...i, pct: i.shopVat > 0 ? ((i.pohodaVat - i.shopVat) / i.shopVat) * 100 : 0 }));
	// in-stock first, then the biggest difference
	withPct.sort((a, b) => Number(b.stockQuantity > 0) - Number(a.stockQuantity > 0) || Math.abs(b.pct) - Math.abs(a.pct));
	return { items: withPct };
};
