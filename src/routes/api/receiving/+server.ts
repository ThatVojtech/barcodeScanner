import { json } from '@sveltejs/kit';
import { eq, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { products } from '$lib/server/db/schema';
import {
	createPrijemkaInPohoda,
	enqueuePrijemka,
	checkPohodaStatus,
	type ReceivingItem
} from '$lib/server/pohoda';

import { logActivity } from '$lib/server/auth';

export const POST = async ({ request, locals }) => {
	const operatorCode = locals.operator?.code ?? null;
	const t = Date.now();
	try {
		const b = await request.json();
		const partnerName = String(b.partnerName || '').trim() || 'Dodavatel';
		const note = b.note ? String(b.note).trim() : null;
		const queueOnly = Boolean(b.queueOnly);
		const items: ReceivingItem[] = Array.isArray(b.items)
			? b.items.map((i: Record<string, unknown>) => ({
					productId: Number(i.productId) || 0,
					code: String(i.code),
					name: String(i.name),
					qty: Math.max(1, Math.trunc(Number(i.qty) || 1)),
					purchasingPrice: Number(i.purchasingPrice) || 0,
					vatRate: Number(i.vatRate ?? 12)
				}))
			: [];

		if (!items.length) return json({ ok: false, error: 'Příjemka je prázdná' }, { status: 400 });

		// Update local stock cache immediately so the warehouse sees the newly received quantities
		for (const it of items) {
			if (it.productId > 0) {
				await db
					.update(products)
					.set({ stockQuantity: sql`${products.stockQuantity} + ${it.qty}` })
					.where(eq(products.id, it.productId));
			}
		}

		if (!queueOnly) {
			const online = await checkPohodaStatus();
			if (online) {
				try {
					const res = await createPrijemkaInPohoda({ partnerName, note, items, operatorCode });
					await logActivity(locals.operator, 'receiving', res.producedNumber || res.producedId || null, {
						partner: partnerName,
						pcs: items.reduce((s, i) => s + i.qty, 0),
						lines: items.length
					});
					return json({ ok: true, queued: false, ...res, ms: Date.now() - t });
				} catch {
					// Fallback to queue if mServer drops connection
				}
			}
		}

		const row = await enqueuePrijemka({ partnerName, note, items, operatorCode });
		await logActivity(locals.operator, 'receiving', `fronta #${row.id}`, {
			partner: partnerName,
			pcs: items.reduce((s, i) => s + i.qty, 0),
			lines: items.length,
			queued: true
		});
		return json({ ok: true, queued: true, queueId: row.id, ms: Date.now() - t });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 500 });
	}
};
