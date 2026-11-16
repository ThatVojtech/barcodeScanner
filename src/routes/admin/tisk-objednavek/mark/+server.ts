import { json } from '@sveltejs/kit';
import { inArray, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { orders } from '$lib/server/db/schema';

/** POST { ids } – the print page says these orders went to the printer */
export const POST = async ({ request }) => {
	const b = await request.json().catch(() => ({}));
	const list = (Array.isArray(b?.ids) ? b.ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
	if (list.length) await db.update(orders).set({ printedAt: new Date(), printCount: sql`${orders.printCount} + 1` }).where(inArray(orders.id, list));
	return json({ ok: true, marked: list.length });
};
