import { json } from '@sveltejs/kit';
import { DraftError, finishDraft, parseCurrency } from '$lib/server/receiving';
import { logActivity } from '$lib/server/auth';

/** Finish: the draft becomes a příjemka in the queue (sent to Pohoda from Synchronizace) */
export const POST = async ({ params, locals, request }) => {
	const t = Date.now();
	try {
		const currency = parseCurrency(await request.json().catch(() => ({})));
		const r = await finishDraft(Number(params.id), locals.operator, currency);
		if (!r.already) {
			await logActivity(locals.operator, 'receiving', `fronta #${r.queueId}`, {
				draft: r.draft.id,
				partner: r.draft.partnerName,
				pcs: r.items.reduce((s, i) => s + i.qty, 0),
				lines: r.items.length,
				currency: currency.foreignSupplier ? `${currency.currency}${currency.rate ? ' ' + currency.rate : ''}` : 'CZ',
				noVat: Boolean(currency.noVat),
				queued: true
			});
		}
		return json({ ok: true, queued: true, queueId: r.queueId, already: r.already, ms: Date.now() - t });
	} catch (e) {
		const status = e instanceof DraftError ? e.status : 500;
		return json({ ok: false, error: (e as Error).message }, { status });
	}
};
