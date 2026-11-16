/** Browser side of "print on the office printer": fetch the orders' data, draw them, send the pages */
import { renderOrderPages } from './orderSheetRender';
import type { OrderSheet } from './orderSheetTypes';

export async function sendOrdersToPrinter(
	ids: number[],
	base: string,
	onProgress: (done: number, total: number, number?: string) => void
): Promise<{ sent: number; failed: string[] }> {
	const failed: string[] = [];
	let sent = 0;
	for (let i = 0; i < ids.length; i += 5) {
		const chunk = ids.slice(i, i + 5);
		let r: { ok: boolean; sheets?: OrderSheet[]; missing?: string[]; supplier?: string; supplierB2b?: string; error?: string };
		try {
			r = await (await fetch(`${base}?sheets=${chunk.join(',')}`)).json();
		} catch (e) {
			r = { ok: false, error: (e as Error).message };
		}
		if (!r.ok || !r.sheets) {
			failed.push(...chunk.map((id) => `#${id}: ${r.error ?? 'Pohoda neodpověděla'}`));
			continue;
		}
		failed.push(...(r.missing ?? []).map((n) => `${n}: v Pohodě není`));
		for (const s of r.sheets) {
			onProgress(sent + failed.length, ids.length, s.number);
			const pages = renderOrderPages(s, ((s.isB2b ? r.supplierB2b : r.supplier) ?? '').split('\n'));
			// let the screen update between orders (the scanner is slow)
			await new Promise((res) => setTimeout(res, 0));
			try {
				const q = await (
					await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'queue', orderId: s.id, pages }) })
				).json();
				if (q.ok) sent++;
				else failed.push(`${s.number}: ${q.error}`);
			} catch (e) {
				failed.push(`${s.number}: ${(e as Error).message}`);
			}
		}
	}
	onProgress(ids.length, ids.length);
	return { sent, failed };
}
