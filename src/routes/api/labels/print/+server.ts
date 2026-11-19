import { json } from '@sveltejs/kit';
import { queueLabelPrints } from '$lib/server/labels';
import { cancelRef, refJobs } from '$lib/server/printing';
import { logActivity } from '$lib/server/auth';

/** Czech labels of one order are tagged so a second "Tisknout" (printer slow / off) doesn't print them all again */
const refOf = (order: unknown, lang: unknown) => {
	const o = String(order ?? '').trim().slice(0, 32);
	return o ? `${lang === 'sk' ? 'labels-sk' : 'labels'}:${o}` : null;
};
// two taps at the same moment: only the first one queues
const sending = new Set<string>();

/** ?order=261039 → how far the printing of that order's labels got (last hour) */
export const GET = async ({ url }) => {
	const ref = refOf(url.searchParams.get('order'), url.searchParams.get('lang'));
	if (!ref) return json({ ok: false, error: 'Chybí číslo objednávky' }, { status: 400 });
	return json({ ok: true, ...(await refJobs(ref)) });
};

/**
 * { items: [{ productId, labelId, copies, png }], order?, again? } → print jobs for the TJ45
 * { action: 'cancel', order } → stop the labels of that order that haven't started printing
 */
export const POST = async ({ request, locals }) => {
	const b = await request.json().catch(() => ({}));
	const ref = refOf(b.order, b.lang);
	if (b.action === 'cancel') {
		if (!ref) return json({ ok: false, error: 'Chybí číslo objednávky' }, { status: 400 });
		const n = await cancelRef(ref);
		await logActivity(locals.operator, 'labels_cancel', String(b.order), { jobs: n });
		return json({ ok: true, ...(await refJobs(ref)), cancelledJobs: n });
	}
	if (ref && sending.has(ref)) return json({ ok: false, error: 'Popisky se právě posílají – chvilku počkej' }, { status: 409 });
	if (ref) sending.add(ref);
	try {
		// the same order's labels sent within the last hour → ask first (they are probably still printing)
		if (ref && b.again !== true) {
			const st = await refJobs(ref);
			if (st.jobs && st.waiting + st.printing + st.done > 0) {
				const mins = st.lastAt ? Math.max(0, Math.round((Date.now() - new Date(st.lastAt).getTime()) / 60_000)) : 0;
				const what = b.lang === 'sk' ? 'Slovenské popisky' : 'Popisky';
				const error =
					st.waiting + st.printing > 0
						? `${what} k této objednávce se už tisknou (hotovo ${st.done} ks, čeká ${st.waiting + st.printing} ks). Tiskárna je jen pomalejší – nemačkej Tisknout znovu.`
						: `${what} k této objednávce už se vytiskly (${st.done} ks, před ${mins} min).`;
				return json({ ok: false, repeat: true, error, ...st }, { status: 409 });
			}
		}
		const n = await queueLabelPrints(Array.isArray(b.items) ? b.items : [], `${b.lang === 'sk' ? 'SK ' : ''}${locals.operator?.code ?? ''}`.trim(), ref ?? undefined);
		const copies = (b.items as { copies: number }[]).reduce((s, i) => s + Number(i.copies), 0);
		await logActivity(locals.operator, 'labels_print', String(b.order ?? ''), { labels: n, copies, lang: b.lang === 'sk' ? 'sk' : 'cz', again: b.again === true || undefined });
		return json({ ok: true, jobs: n, copies });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 400 });
	} finally {
		if (ref) sending.delete(ref);
	}
};
