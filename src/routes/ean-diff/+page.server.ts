import { sql } from 'drizzle-orm';
import { db } from '$lib/server/db';

// Products where the e-shop has a different EAN than the Pohoda card
export const load = async () => {
	const rows = await db.execute(sql`
		SELECT p.id, p.code, p.name, p.stock_quantity AS "stockQuantity",
		       p.pohoda_ean AS "pohodaEan", s.ean AS "shopEan",
		       EXISTS (SELECT 1 FROM product_barcodes b WHERE b.product_id = p.id AND b.barcode = s.ean) AS "knownToScanner",
		       (SELECT p2.code FROM product_barcodes b2 JOIN products p2 ON p2.id = b2.product_id
		         WHERE b2.barcode = s.ean AND b2.product_id <> p.id LIMIT 1) AS "otherProduct"
		FROM products p JOIN shop_items s ON s.code = p.code
		WHERE s.ean IS NOT NULL AND s.ean <> '' AND s.ean <> coalesce(p.pohoda_ean, '')
		ORDER BY (p.stock_quantity > 0) DESC, p.code
	`);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const items = ((rows as any).rows ?? rows) as {
		id: number;
		code: string;
		name: string;
		stockQuantity: number;
		pohodaEan: string | null;
		shopEan: string;
		knownToScanner: boolean;
		otherProduct: string | null;
	}[];
	return { items };
};
