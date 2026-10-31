import { sql } from 'drizzle-orm';
import { db } from '$lib/server/db';

/** Numeric, length 8/12/13/14 and correct GS1 check digit. */
export function isValidGtin(code: string): boolean {
	if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
	const digits = code.split('').map(Number);
	const check = digits.pop()!;
	// weights 3,1,3,1… from the right (excluding the check digit)
	let sum = 0;
	for (let i = digits.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += digits[i] * w;
	return (10 - (sum % 10)) % 10 === check;
}

/** Problem with the EAN format itself, or null when fine. */
function formatProblem(ean: string): string | null {
	if (!/^\d+$/.test(ean)) return 'Obsahuje nečíselné znaky';
	if (![8, 12, 13, 14].includes(ean.length)) return `Neobvyklá délka (${ean.length})`;
	if (!isValidGtin(ean)) return 'Neplatná kontrolní číslice';
	return null;
}

// db is typed as postgres-js, but PGlite returns { rows }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rowsOf = <T>(r: any): T[] => (Array.isArray(r) ? r : (r?.rows ?? []));

// Every per-piece EAN occurrence: Pohoda card EAN + scanner barcodes with multiplier 1.
// src: 'p' = products.pohoda_ean, 'b' = product_barcodes row (the one the scanner resolves to).
const OCC = sql`
	SELECT btrim(pohoda_ean) AS ean, id AS product_id, 'p' AS src
	FROM products WHERE pohoda_ean IS NOT NULL AND btrim(pohoda_ean) <> ''
	UNION ALL
	SELECT btrim(barcode), product_id, 'b' FROM product_barcodes WHERE multiplier = 1
`;

type OccRow = {
	ean: string;
	id: number;
	code: string;
	name: string;
	stock_quantity: number;
	src: string;
};

export type SuspiciousProduct = {
	id: number;
	code: string;
	name: string;
	stockQuantity: number;
	/** scanner resolves this EAN to this product */
	scanTarget: boolean;
};
export type SuspiciousGroup = { ean: string; reasons: string[]; products: SuspiciousProduct[] };

export async function suspiciousEans(): Promise<SuspiciousGroup[]> {
	const rows = rowsOf<OccRow>(
		await db.execute(sql`
			WITH occ AS (${OCC})
			SELECT o.ean, p.id, p.code, p.name, p.stock_quantity, o.src
			FROM occ o JOIN products p ON p.id = o.product_id
			WHERE lower(o.ean) <> lower(btrim(p.code))
		`)
	);

	const groups = new Map<string, Map<number, SuspiciousProduct>>();
	for (const r of rows) {
		let g = groups.get(r.ean);
		if (!g) groups.set(r.ean, (g = new Map()));
		const id = Number(r.id);
		const prev = g.get(id);
		if (prev) prev.scanTarget ||= r.src === 'b';
		else
			g.set(id, {
				id,
				code: r.code,
				name: r.name,
				stockQuantity: Number(r.stock_quantity) || 0,
				scanTarget: r.src === 'b'
			});
	}

	const out: SuspiciousGroup[] = [];
	for (const [ean, g] of groups) {
		const reasons: string[] = [];
		if (g.size > 1) reasons.push(`Sdílený s ${g.size} produkty`);
		const fp = formatProblem(ean);
		if (fp) reasons.push(fp);
		if (!reasons.length) continue;
		const products = [...g.values()].sort(
			(a, b) => Number(b.scanTarget) - Number(a.scanTarget) || a.code.localeCompare(b.code, 'cs')
		);
		out.push({ ean, reasons, products });
	}
	// shared first, then by stock
	const stock = (x: SuspiciousGroup) => x.products.reduce((s, p) => s + Math.max(0, p.stockQuantity), 0);
	return out.sort(
		(a, b) => b.products.length - a.products.length || stock(b) - stock(a) || a.ean.localeCompare(b.ean)
	);
}

/** Czech warnings about the per-piece EANs of one product (shown on the product info screen). */
export async function eanWarningsForProduct(productId: number): Promise<string[]> {
	const rows = rowsOf<{ ean: string; code: string | null; name: string | null; own_code: string }>(
		await db.execute(sql`
			WITH occ AS (${OCC}),
			mine AS (SELECT DISTINCT ean FROM occ WHERE product_id = ${productId})
			SELECT m.ean, p.code, p.name, (SELECT code FROM products WHERE id = ${productId}) AS own_code
			FROM mine m
			LEFT JOIN occ o ON o.ean = m.ean AND o.product_id <> ${productId}
			LEFT JOIN products p ON p.id = o.product_id
		`)
	);

	const byEan = new Map<string, Map<string, string>>();
	let ownCode = '';
	for (const r of rows) {
		ownCode = r.own_code ?? ownCode;
		let others = byEan.get(r.ean);
		if (!others) byEan.set(r.ean, (others = new Map()));
		if (r.code) others.set(r.code, `${r.code} ${r.name ?? ''}`.trim());
	}

	const warnings: string[] = [];
	for (const [ean, others] of byEan) {
		if (ean.toLowerCase() === ownCode.trim().toLowerCase()) continue;
		if (others.size) warnings.push(`EAN ${ean} sdílí s: ${[...others.values()].join(', ')}`);
		const fp = formatProblem(ean);
		if (fp) warnings.push(`EAN ${ean}: ${fp.charAt(0).toLowerCase() + fp.slice(1)}`);
	}
	return warnings;
}
