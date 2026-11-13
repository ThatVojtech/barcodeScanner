import { json } from '@sveltejs/kit';
import { INVOICE_SERIES, createInvoiceFromVydejka, listForInvoicing, suggestInvoiceSeries, type InvoiceSeries } from '$lib/server/pohoda';
import { logActivity } from '$lib/server/auth';

/** Finished orders + POS sales with their výdejka and invoice */
export const GET = async ({ url }) => {
	// ?suggest=order-12 → series to preselect (reads the order's customer from Pohoda)
	const sg = url.searchParams.get('suggest');
	if (sg) {
		const [kind, id] = sg.split('-');
		try {
			const r = await suggestInvoiceSeries({ kind: kind === 'pos' ? 'pos' : 'order', id: Number(id) });
			return json({ ok: true, ...r, series_list: INVOICE_SERIES });
		} catch (e) {
			return json({ ok: false, error: (e as Error).message, series_list: INVOICE_SERIES });
		}
	}
	const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days') || 45)));
	return json({ ok: true, rows: await listForInvoicing(days) });
};

/** { kind: 'order' | 'pos', id } → issued invoice from the výdejka (manual button) */
export const POST = async ({ request, locals }) => {
	const body = await request.json().catch(() => ({}));
	const kind = body?.kind === 'pos' ? 'pos' : body?.kind === 'order' ? 'order' : null;
	const id = Number(body?.id);
	if (!kind || !id) return json({ ok: false, error: 'Chybí doklad' }, { status: 400 });
	try {
		const series = String(body?.series ?? '') as InvoiceSeries;
		const r = await createInvoiceFromVydejka({ kind, id }, series);
		await logActivity(locals.operator, 'invoice', r.invoiceNumber, { kind, id, series, already: r.already, warnings: r.warnings.length ? r.warnings : undefined });
		return json({ ok: true, ...r });
	} catch (e) {
		await logActivity(locals.operator, 'invoice', null, { kind, id, error: (e as Error).message });
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
