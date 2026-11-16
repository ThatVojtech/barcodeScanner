import { json } from '@sveltejs/kit';
import { inArray } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { orders } from '$lib/server/db/schema';
import { printList } from '$lib/server/orderSheet';
import { ordersAgentInfo, queueOrderPrint, sheetsFor } from '$lib/server/orderPrint';
import { logActivity } from '$lib/server/auth';

const idList = (v: unknown) =>
	(Array.isArray(v) ? v : String(v ?? '').split(','))
		.map(Number)
		.filter((n) => Number.isInteger(n) && n > 0);

/** GET – orders to print + the printer PC's state;  GET ?sheets=1,2 – their data for drawing */
export const GET = async ({ url }) => {
	const s = url.searchParams.get('sheets');
	try {
		if (s) return json({ ok: true, ...(await sheetsFor(idList(s))) });
		return json({ ok: true, list: await printList(), agent: ordersAgentInfo() });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};

/** POST { action: 'queue', orderId, pages } | { action: 'skip' | 'unskip', ids } */
export const POST = async ({ request, locals }) => {
	const b = await request.json().catch(() => ({}));
	try {
		if (b.action === 'queue') {
			const job = await queueOrderPrint(Number(b.orderId), b.pages, Number(b.copies) || 1);
			return json({ ok: true, job });
		}
		if (b.action === 'skip' || b.action === 'unskip') {
			const ids = idList(b.ids);
			if (ids.length) await db.update(orders).set({ printSkip: b.action === 'skip' }).where(inArray(orders.id, ids));
			await logActivity(locals.operator, 'orders_print_skip', null, { ids, skip: b.action === 'skip' });
			return json({ ok: true });
		}
		return json({ ok: false, error: 'Neznámá akce' }, { status: 400 });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 400 });
	}
};
