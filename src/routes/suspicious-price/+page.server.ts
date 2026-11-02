import { gt } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { products } from '$lib/server/db/schema';

// In-stock products whose Pohoda purchase price can't be right. B2B builds its tier prices
// from this price, so a wrong one means wrong wholesale prices.
export const load = async () => {
	const rows = await db
		.select({
			id: products.id,
			code: products.code,
			name: products.name,
			purchasingPrice: products.purchasingPrice,
			weightedPurchasePrice: products.weightedPurchasePrice,
			stockQuantity: products.stockQuantity
		})
		.from(products)
		.where(gt(products.stockQuantity, 0));

	const items = rows
		.map((p) => {
			const buy = Number(p.purchasingPrice) || 0;
			const avg = Number(p.weightedPurchasePrice) || 0;
			const reasons: string[] = [];
			if (buy <= 0) reasons.push('Nákupka 0');
			else if (buy <= 1) reasons.push('Nákupka 1 Kč');
			else if (avg > 0 && buy < avg * 0.5) reasons.push(`Nákupka ${Math.round((buy / avg) * 100)} % vážené`);
			else if (avg > 0 && buy > avg * 2) reasons.push(`Nákupka ${Math.round((buy / avg) * 100)} % vážené`);
			return {
				...p,
				reasons,
				broken: buy <= 1,
				// stock value at the real (weighted) cost, used for sorting: biggest money first
				stockValue: p.stockQuantity * (avg || buy)
			};
		})
		.filter((p) => p.reasons.length > 0)
		.sort((a, b) => b.stockValue - a.stockValue);

	return { items };
};
