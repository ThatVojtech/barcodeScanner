import { json } from '@sveltejs/kit';
import {
	getPendingChangesForPohoda,
	pushBarcodesToPohoda,
	pushQueuedPosSalesToPohoda,
	pushQueuedPrijemkyToPohoda,
	completeOrderInPohoda
} from '$lib/server/pohoda';
import { logActivity } from '$lib/server/auth';

export const GET = async () => {
	try {
		return json({ ok: true, ...(await getPendingChangesForPohoda()) });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 500 });
	}
};

export const POST = async ({ request, locals }) => {
	const t = Date.now();
	const done: Record<string, unknown> = {};
	try {
		const body = await request.json().catch(() => ({}));
		const ids = Array.isArray(body?.ids) ? body.ids.map(Number) : undefined;
		const bcRes = await pushBarcodesToPohoda(ids);
		done.eans = bcRes.updated;
		const posRes = await pushQueuedPosSalesToPohoda();
		done.pos = posRes.map((p) => p.orderNumber);
		const priRes = await pushQueuedPrijemkyToPohoda();
		done.prijemky = priRes.map((p) => p.docNumber);

		const pending = await getPendingChangesForPohoda();
		const pickedSynced: { orderNumber: string; producedId: string }[] = [];
		for (const o of pending.pickedOrders) {
			// Signature = whoever picked the order; falls back to the person pushing the queue
			const r = await completeOrderInPohoda(o.id, locals.operator?.code);
			pickedSynced.push({ orderNumber: o.orderNumber, producedId: r.producedId });
		}
		done.orders = pickedSynced.map((o) => o.orderNumber);
		await logActivity(locals.operator, 'pohoda_push', null, done);

		return json({
			ok: true,
			...bcRes,
			posSynced: posRes,
			prijemkySynced: priRes,
			pickedSynced,
			ms: Date.now() - t
		});
	} catch (e) {
		await logActivity(locals.operator, 'pohoda_push', null, { ...done, error: (e as Error).message });
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
