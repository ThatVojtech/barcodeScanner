import { count, max, eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { products, productBarcodes, orders } from '$lib/server/db/schema';
import { getPendingChangesForPohoda } from '$lib/server/pohoda';
import { getCatalogStatus } from '$lib/server/catalog';

export const load = async () => {
	const [p] = await db.select({ n: count(), last: max(products.updatedAt) }).from(products);
	const [b] = await db.select({ n: count() }).from(productBarcodes);
	const [o] = await db.select({ n: count() }).from(orders).where(eq(orders.status, 'PENDING'));
	const pendingToPohoda = await getPendingChangesForPohoda();
	return {
		catalog: await getCatalogStatus(),
		products: p.n,
		lastStockSync: p.last,
		barcodes: b.n,
		pendingOrders: o.n,
		pendingToPohoda
	};
};
