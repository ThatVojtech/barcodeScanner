import { json } from '@sveltejs/kit';
import {
	getPendingChangesForPohoda,
	pushBarcodesToPohoda,
	pushQueuedPosSalesToPohoda,
	pushQueuedPrijemkyToPohoda,
	dropQueuedPrijemka,
	cancelPosSale,
	completeOrderInPohoda, closeOrderDoneInPohoda } from '$lib/server/pohoda';
import { logActivity } from '$lib/server/auth';
import { reopenOrder } from '$lib/server/wms';
import { reopenQueuedPrijemka } from '$lib/server/receiving';

export const GET = async () => {
	try {
		return json({ ok: true, ...(await getPendingChangesForPohoda()) });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 500 });
	}
};

/**
 * Sends ONE kind of queued change, optionally only the given ids:
 * { kind: 'eans' | 'pos' | 'prijemky' | 'orders', ids?: number[], force?: boolean }
 * { kind: 'drop-prijemka', ids } removes waiting příjemky.
 * { kind: 'order-reopen' | 'prijemka-reopen', ids } takes them back out of the queue for editing.
 */
export const POST = async ({ request, locals }) => {
	const t = Date.now();
	const body = await request.json().catch(() => ({}));
	const kind = String(body?.kind ?? '');
	const ids: number[] | undefined = Array.isArray(body?.ids) ? body.ids.map(Number) : undefined;
	try {
		if (kind === 'eans') {
			const r = await pushBarcodesToPohoda(ids);
			await logActivity(locals.operator, 'pohoda_push', null, { eans: r.updated, failed: r.failed.length ? r.failed : undefined });
			return json({ ok: true, kind, changes: r.changes, failed: r.failed, ms: Date.now() - t });
		}
		if (kind === 'order-reopen' && ids?.length) {
			for (const id of ids) {
				const o = await reopenOrder(id);
				await logActivity(locals.operator, 'order_reopen', o.orderNumber, null);
			}
			return json({ ok: true, kind });
		}
		if (kind === 'prijemka-reopen' && ids?.length) {
			for (const id of ids) {
				const r = await reopenQueuedPrijemka(id);
				await logActivity(locals.operator, 'prijemka_reopen', r.partnerName, { queueId: id, draftId: r.draftId });
			}
			return json({ ok: true, kind });
		}
		if (kind === 'pos') {
			const r = await pushQueuedPosSalesToPohoda(ids);
			await logActivity(locals.operator, 'pohoda_push', null, { pos: r.map((x) => x.orderNumber || `#${x.id}`) });
			return json({ ok: true, kind, results: r, ms: Date.now() - t });
		}
		if (kind === 'pos-cancel' && ids?.length) {
			for (const id of ids) await cancelPosSale(id);
			await logActivity(locals.operator, 'pos_sale', ids.map((i) => `#${i}`).join(','), { step: 'cancelled' });
			return json({ ok: true, kind, results: [] });
		}
		if (kind === 'prijemky') {
			const r = await pushQueuedPrijemkyToPohoda(ids, Boolean(body?.force));
			await logActivity(locals.operator, 'pohoda_push', null, { prijemky: r.map((x) => x.docNumber || `#${x.id}`) });
			return json({ ok: true, kind, results: r, ms: Date.now() - t });
		}
		if (kind === 'drop-prijemka' && ids?.length) {
			for (const id of ids) await dropQueuedPrijemka(id);
			await logActivity(locals.operator, 'pohoda_push', null, { droppedPrijemky: ids });
			return json({ ok: true, kind });
		}
		if (kind === 'order-done' && ids?.length) {
			const results: { id: number; ok: boolean; vydejka?: string; warnings?: string[]; error?: string }[] = [];
			for (const id of ids) {
				try {
					const r = await closeOrderDoneInPohoda(id);
					results.push({ id, ok: true, vydejka: r.producedNumber, warnings: r.warnings });
				} catch (e) {
					results.push({ id, ok: false, error: (e as Error).message });
				}
			}
			await logActivity(locals.operator, 'order_done_manual', null, { orders: results });
			return json({ ok: true, kind: 'orders', results, ms: Date.now() - t });
		}
		if (kind === 'orders' && ids?.length) {
			const results: { id: number; ok: boolean; vydejka?: string; warnings?: string[]; error?: string }[] = [];
			for (const id of ids) {
				try {
					// Signature = whoever picked the order; falls back to the person sending it
					const r = await completeOrderInPohoda(id, locals.operator?.code);
					results.push({ id, ok: true, vydejka: r.producedNumber || r.producedId, warnings: r.warnings });
				} catch (e) {
					results.push({ id, ok: false, error: (e as Error).message });
				}
			}
			await logActivity(locals.operator, 'pohoda_push', null, { orders: results });
			return json({ ok: true, kind, results, ms: Date.now() - t });
		}
		return json({ ok: false, error: 'Neznámý typ odeslání' }, { status: 400 });
	} catch (e) {
		await logActivity(locals.operator, 'pohoda_push', null, { kind, error: (e as Error).message });
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
