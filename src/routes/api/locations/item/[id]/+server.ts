import { json } from '@sveltejs/kit';
import { movePlacement, placementsOf, productsAt, removePlacement } from '$lib/server/locations';
import { logActivity } from '$lib/server/auth';
import { db } from '$lib/server/db';
import { products } from '$lib/server/db/schema';
import { eq } from 'drizzle-orm';

const codeOf = async (productId: number) =>
	(await db.select({ code: products.code }).from(products).where(eq(products.id, productId)).limit(1))[0]?.code;

/** Take a product off a position */
export const DELETE = async ({ params, locals }) => {
	const row = await removePlacement(Number(params.id));
	if (!row) return json({ ok: false, message: 'Už tam není' });
	await logActivity(locals.operator, 'loc_remove', row.location, { product: await codeOf(row.productId), unit: row.unit });
	return json({ ok: true, items: await productsAt(row.location), placements: await placementsOf(row.productId) });
};

/** Move to another position: { location } */
export const PATCH = async ({ params, request, locals }) => {
	const b = await request.json().catch(() => ({}));
	try {
		const { row, from } = await movePlacement(Number(params.id), String(b.location ?? ''), locals.operator?.code);
		const to = String(b.location).toUpperCase();
		await logActivity(locals.operator, 'loc_move', to, { product: await codeOf(row.productId), unit: row.unit, from });
		return json({ ok: true, placements: await placementsOf(row.productId) });
	} catch (e) {
		return json({ ok: false, message: (e as Error).message });
	}
};
