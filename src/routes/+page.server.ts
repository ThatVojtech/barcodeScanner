import { and, count, eq, gte, ne } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { orders, posQueue, receivingDrafts } from '$lib/server/db/schema';
import { gymEnabled } from '$lib/server/gym/api';
import { pragueDate, pragueDay } from '$lib/server/shifts';

/**
 * Live numbers for the home screen – three small queries on our own database, never Pohoda
 * (the menu has to open at once, also when Pohoda or the internet is down).
 * A failed query only hides the numbers; the menu itself always loads.
 */
async function homeStats() {
	try {
		const today = pragueDay(new Date());
		const open = await db
			.select({
				status: orders.status,
				isB2b: orders.isB2b,
				orderDate: orders.orderDate,
				completedAt: orders.completedAt,
				printedAt: orders.printedAt,
				printSkip: orders.printSkip
			})
			.from(orders)
			.where(ne(orders.status, 'SYNCED_TO_POHODA'));
		// same meaning as the lists: "to pick" = not scanned through yet; scanned without "Dokončit" = unfinished
		const toPick = open.filter((o) => o.status === 'PENDING' || o.status === 'PICKING');
		const oldest = toPick.reduce<string | null>((m, o) => (o.orderDate && (!m || o.orderDate < m) ? o.orderDate : m), null);
		const [drafts] = await db.select({ n: count() }).from(receivingDrafts).where(eq(receivingDrafts.status, 'open'));
		const dayStart = pragueDate(today, '00:00');
		const [sales] = dayStart
			? await db
					.select({ n: count() })
					.from(posQueue)
					.where(and(eq(posQueue.paid, true), gte(posQueue.createdAt, dayStart)))
			: [{ n: 0 }];
		return {
			toPick: toPick.length,
			b2b: toPick.filter((o) => o.isB2b).length,
			unfinished: open.filter((o) => o.status === 'PICKED' && !o.completedAt).length,
			oldest,
			// the same rule as the "K tisku" list (orderSheet.printList)
			toPrint: open.filter((o) => !o.printSkip && (!o.printedAt || pragueDay(o.printedAt) !== today)).length,
			receivingOpen: drafts?.n ?? 0,
			salesToday: sales?.n ?? 0
		};
	} catch {
		return null;
	}
}

export const load = async ({ locals }) => ({
	canBank: Boolean(locals.operator?.canBank || locals.isAdmin),
	gym: gymEnabled(),
	stats: await homeStats()
});
