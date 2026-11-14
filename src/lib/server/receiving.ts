/**
 * Shared příjemka (receiving draft): created on one scanner, kept on the server, every scanner can
 * add to it at the same time. Nothing goes to Pohoda until it is finished; then it becomes a normal
 * příjemka in the queue (Synchronizace), exactly like a příjemka made on one scanner.
 *
 * Scanners send changes as operations with a unique id. An operation re-sent after a network drop is
 * applied only once, and "add" operations add to the quantity, so two scanners never overwrite each other.
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './db';
import { partners, products, receivingDraftItems, receivingDraftOps, receivingDrafts, receivingQueue } from './db/schema';
import { isPrijemkaSending } from './sending';
import { enqueuePrijemka, type ReceivingCurrency, type ReceivingItem } from './pohoda';
import { invalidateSearchIndex } from './search';
import type { Operator } from './auth';

export type DraftOp =
	/** qty is a change (+3 / -1); code and name are only for the scanner's own display */
	| { opId: string; type: 'add'; productId: number; code?: string; name?: string; qty: number; multiplier?: number }
	/** qty is the new total; 0 removes the line */
	| { opId: string; type: 'set'; productId: number; code?: string; name?: string; qty: number }
	| { opId: string; type: 'meta'; partnerName?: string; note?: string | null }
	/** new order of the lines (product codes, first = first on the příjemka); lines not listed go after */
	| { opId: string; type: 'order'; codes: string[] }
	/** expiry of a line ('YYYY-MM' / 'YYYY-MM-DD', '-' = none, null = unknown) and batch; batch undefined = keep */
	| { opId: string; type: 'expiry'; productId: number; expiry: string | null; batch?: string | null };

export class DraftError extends Error {
	constructor(
		message: string,
		public status = 400
	) {
		super(message);
	}
}

const who = (op: Operator | null) => op?.name ?? null;

export async function listOpenDrafts() {
	return db
		.select({
			id: receivingDrafts.id,
			partnerName: receivingDrafts.partnerName,
			note: receivingDrafts.note,
			createdBy: receivingDrafts.createdBy,
			createdAt: receivingDrafts.createdAt,
			updatedAt: receivingDrafts.updatedAt,
			lines: sql<number>`(SELECT count(*)::int FROM receiving_draft_items i WHERE i.draft_id = receiving_drafts.id)`,
			pcs: sql<number>`(SELECT coalesce(sum(i.qty), 0)::int FROM receiving_draft_items i WHERE i.draft_id = receiving_drafts.id)`
		})
		.from(receivingDrafts)
		.where(eq(receivingDrafts.status, 'open'))
		.orderBy(desc(receivingDrafts.updatedAt));
}

export async function createDraft(input: { partnerName?: string; note?: string | null }, op: Operator | null) {
	const [row] = await db
		.insert(receivingDrafts)
		.values({
			partnerName: (input.partnerName ?? '').trim(),
			note: input.note?.trim() || null,
			createdBy: who(op)
		})
		.returning();
	return row;
}

export async function getDraft(id: number) {
	const [draft] = await db.select().from(receivingDrafts).where(eq(receivingDrafts.id, id)).limit(1);
	if (!draft) return null;
	const items = await db
		.select()
		.from(receivingDraftItems)
		.where(eq(receivingDraftItems.draftId, id))
		.orderBy(receivingDraftItems.position, receivingDraftItems.id);
	return { draft, items };
}

const int = (v: unknown, min: number) => Math.max(min, Math.trunc(Number(v) || 0));

/** Applies scanner changes in one transaction; operations already applied are skipped */
export async function applyOps(draftId: number, ops: DraftOp[], op: Operator | null) {
	const by = who(op);
	return db.transaction(async (tx) => {
		const [draft] = await tx.select().from(receivingDrafts).where(eq(receivingDrafts.id, draftId)).limit(1);
		if (!draft) throw new DraftError('Příjemka nenalezena', 404);
		if (draft.status !== 'open') {
			throw new DraftError(draft.status === 'done' ? 'Příjemka už je dokončená' : 'Příjemka byla zrušena', 409);
		}
		let applied = 0;
		for (const o of ops) {
			const opId = String(o.opId || '').slice(0, 64);
			if (!opId) continue;
			const fresh = await tx
				.insert(receivingDraftOps)
				.values({ opId, draftId })
				.onConflictDoNothing()
				.returning({ opId: receivingDraftOps.opId });
			if (!fresh.length) continue; // already applied earlier
			applied++;

			if (o.type === 'meta') {
				const set: Partial<typeof receivingDrafts.$inferInsert> = {};
				if (o.partnerName !== undefined) set.partnerName = String(o.partnerName ?? '').trim();
				if (o.note !== undefined) set.note = o.note ? String(o.note).trim() || null : null;
				if (Object.keys(set).length) await tx.update(receivingDrafts).set(set).where(eq(receivingDrafts.id, draftId));
				continue;
			}

			if (o.type === 'order') {
				const codes = Array.isArray(o.codes) ? o.codes.map(String).slice(0, 2000) : [];
				const current = await tx
					.select({ id: receivingDraftItems.id, code: receivingDraftItems.code })
					.from(receivingDraftItems)
					.where(eq(receivingDraftItems.draftId, draftId))
					.orderBy(receivingDraftItems.position, receivingDraftItems.id);
				const listed = new Set(codes);
				const order = [
					...codes.map((c) => current.find((l) => l.code === c)).filter((l): l is (typeof current)[number] => Boolean(l)),
					...current.filter((l) => !listed.has(l.code)) // scanned meanwhile on another scanner
				];
				for (let i = 0; i < order.length; i++) {
					await tx.update(receivingDraftItems).set({ position: i + 1 }).where(eq(receivingDraftItems.id, order[i].id));
				}
				continue;
			}

			if (o.type === 'expiry') {
				const e = o.expiry == null ? null : String(o.expiry);
				if (e !== null && e !== '-' && !/^20\d\d-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/.test(e)) continue;
				const set: Partial<typeof receivingDraftItems.$inferInsert> = { expiry: e, lastBy: by, updatedAt: new Date() };
				if (o.batch !== undefined) set.batch = o.batch ? String(o.batch).trim().slice(0, 40) || null : null;
				await tx
					.update(receivingDraftItems)
					.set(set)
					.where(and(eq(receivingDraftItems.draftId, draftId), eq(receivingDraftItems.productId, int(o.productId, 0))));
				continue;
			}

			const productId = int(o.productId, 0);
			const [product] = productId
				? await tx.select().from(products).where(eq(products.id, productId)).limit(1)
				: [];
			if (!product) continue;
			const code = product.code;
			const lineWhere = and(eq(receivingDraftItems.draftId, draftId), eq(receivingDraftItems.code, code));
			const now = new Date();
			// a new line goes to the end of the příjemka
			const nextPosition = sql`(SELECT coalesce(max(position), 0) + 1 FROM receiving_draft_items WHERE draft_id = ${draftId})`;
			const line = {
				draftId,
				productId,
				code,
				name: product.name,
				purchasingPrice: product.purchasingPrice,
				vatRate: product.vatRate,
				lastBy: by,
				updatedAt: now
			};

			if (o.type === 'add') {
				// a change by +n / -n, so two scanners adding to the same line both count
				const delta = Math.trunc(Number(o.qty) || 0);
				if (delta > 0) {
					await tx
						.insert(receivingDraftItems)
						.values({ ...line, qty: delta, position: nextPosition, lastMultiplier: int(o.multiplier, 1) })
						.onConflictDoUpdate({
							target: [receivingDraftItems.draftId, receivingDraftItems.code],
							set: {
								qty: sql`${receivingDraftItems.qty} + ${delta}`,
								lastMultiplier: int(o.multiplier, 1),
								lastBy: by,
								updatedAt: now
							}
						});
				} else if (delta < 0) {
					await tx
						.update(receivingDraftItems)
						.set({ qty: sql`${receivingDraftItems.qty} + ${delta}`, lastBy: by, updatedAt: now })
						.where(lineWhere);
					await tx.delete(receivingDraftItems).where(and(lineWhere, sql`${receivingDraftItems.qty} <= 0`));
				}
			} else if (o.type === 'set') {
				const qty = int(o.qty, 0);
				if (qty <= 0) {
					await tx.delete(receivingDraftItems).where(lineWhere);
				} else {
					await tx
						.insert(receivingDraftItems)
						.values({ ...line, qty, position: nextPosition })
						.onConflictDoUpdate({
							target: [receivingDraftItems.draftId, receivingDraftItems.code],
							set: { qty, lastBy: by, updatedAt: now }
						});
				}
			}
		}
		if (applied) await tx.update(receivingDrafts).set({ updatedAt: new Date() }).where(eq(receivingDrafts.id, draftId));
		return { applied };
	});
}

/** Checks the currency chosen at "Dokončit" (Czech supplier = CZK, foreign = currency + rate) */
export function parseCurrency(body: unknown): ReceivingCurrency {
	const b = (body ?? {}) as Record<string, unknown>;
	if (b.foreignSupplier === undefined) throw new DraftError('Vyber, jestli je dodavatel tuzemský nebo zahraniční');
	const noVat = Boolean(b.noVat);
	if (!b.foreignSupplier) return { foreignSupplier: false, currency: null, rate: null, rateAmount: null, noVat };
	const currency = String(b.currency ?? '').trim().toUpperCase();
	if (!/^[A-Z]{3}$/.test(currency)) throw new DraftError('Vyber měnu');
	if (currency === 'CZK') return { foreignSupplier: true, currency: 'CZK', rate: null, rateAmount: null, noVat };
	const rate = Number(String(b.rate ?? '').replace(',', '.'));
	const rateAmount = Math.trunc(Number(b.rateAmount) || 1);
	if (!(rate > 0) || rate > 100000) throw new DraftError('Zadej platný kurz');
	if (rateAmount < 1 || rateAmount > 10000) throw new DraftError('Neplatné množství u kurzu');
	return { foreignSupplier: true, currency, rate: Math.round(rate * 10000) / 10000, rateAmount, noVat };
}

/**
 * Turns the draft into a příjemka in the queue (and adds the pieces to the local stock), in one
 * transaction. Finishing twice (two scanners, or a retry) creates only one příjemka.
 */
export async function finishDraft(draftId: number, op: Operator | null, currency: ReceivingCurrency) {
	const result = await db.transaction(async (tx) => {
		const [draft] = await tx.select().from(receivingDrafts).where(eq(receivingDrafts.id, draftId)).limit(1);
		if (!draft) throw new DraftError('Příjemka nenalezena', 404);
		if (draft.status === 'done') return { already: true, queueId: draft.queueId, draft, items: [] as ReceivingItem[] };
		if (draft.status !== 'open') throw new DraftError('Příjemka byla zrušena', 409);
		if (!draft.partnerName.trim()) throw new DraftError('Vyber dodavatele');

		const lines = await tx
			.select()
			.from(receivingDraftItems)
			.where(eq(receivingDraftItems.draftId, draftId))
			.orderBy(receivingDraftItems.position, receivingDraftItems.id);
		const items: ReceivingItem[] = lines
			.filter((l) => l.qty > 0)
			.map((l) => ({
				productId: l.productId,
				code: l.code,
				name: l.name,
				qty: l.qty,
				purchasingPrice: l.purchasingPrice,
				vatRate: l.vatRate
			}));
		if (!items.length) throw new DraftError('Příjemka je prázdná');

		// local stock shows the received pieces right away (Pohoda gets them when the queue is sent)
		const ids = items.map((i) => i.productId).filter((id) => id > 0);
		const existing = new Set(
			ids.length ? (await tx.select({ id: products.id }).from(products).where(inArray(products.id, ids))).map((r) => r.id) : []
		);
		for (const it of items) {
			if (existing.has(it.productId)) {
				await tx
					.update(products)
					.set({ stockQuantity: sql`${products.stockQuantity} + ${it.qty}` })
					.where(eq(products.id, it.productId));
			}
		}

		const row = await enqueuePrijemka(
			{ partnerName: draft.partnerName, note: draft.note, items, operatorCode: op?.code ?? null, currency },
			tx
		);
		// remembered for this supplier, prefilled next time
		await tx
			.update(partners)
			.set({
				foreignSupplier: currency.foreignSupplier,
				lastCurrency: currency.foreignSupplier ? currency.currency : 'CZK',
				lastNoVat: Boolean(currency.noVat)
			})
			.where(eq(partners.name, draft.partnerName.trim()));
		await tx
			.update(receivingDrafts)
			.set({ status: 'done', queueId: row.id, finishedBy: who(op), finishedAt: new Date(), updatedAt: new Date() })
			.where(eq(receivingDrafts.id, draftId));
		return { already: false, queueId: row.id, draft, items };
	});
	invalidateSearchIndex();
	return result;
}

/**
 * Takes a finished příjemka back out of the queue and opens it again for editing (with all its lines).
 * The pieces added to the scanner's stock at "Dokončit" are taken off again.
 */
export async function reopenQueuedPrijemka(queueId: number) {
	if (isPrijemkaSending(queueId)) throw new DraftError('Příjemka se právě odesílá do Pohody – počkej, až doběhne', 409);
	const result = await db.transaction(async (tx) => {
		const [q] = await tx.select().from(receivingQueue).where(eq(receivingQueue.id, queueId)).limit(1);
		if (!q) throw new DraftError('Příjemka už ve frontě není', 404);
		if (q.syncedToPohoda) throw new DraftError('Příjemka už je v Pohodě – oprav ji tam', 409);
		if (q.uncertain)
			throw new DraftError('Minulé odeslání skončilo bez odpovědi – nejdřív v Pohodě zkontroluj, jestli příjemka nevznikla', 409);
		const [draft] = await tx
			.select()
			.from(receivingDrafts)
			.where(and(eq(receivingDrafts.queueId, queueId), eq(receivingDrafts.status, 'done')))
			.limit(1);
		if (!draft) throw new DraftError('Tahle příjemka je ze starší verze aplikace a nejde vrátit k úpravě', 409);

		let items: ReceivingItem[] = [];
		try {
			items = JSON.parse(q.itemsJson);
		} catch {}
		for (const it of items) {
			if (it.productId > 0)
				await tx
					.update(products)
					.set({ stockQuantity: sql`${products.stockQuantity} - ${it.qty}` })
					.where(eq(products.id, it.productId));
		}
		await tx.delete(receivingQueue).where(eq(receivingQueue.id, queueId));
		await tx
			.update(receivingDrafts)
			.set({ status: 'open', queueId: null, finishedBy: null, finishedAt: null, updatedAt: new Date() })
			.where(eq(receivingDrafts.id, draft.id));
		return { draftId: draft.id, partnerName: draft.partnerName };
	});
	invalidateSearchIndex();
	return result;
}

export async function cancelDraft(draftId: number, op: Operator | null) {
	const [row] = await db
		.update(receivingDrafts)
		.set({ status: 'cancelled', finishedBy: who(op), finishedAt: new Date(), updatedAt: new Date() })
		.where(and(eq(receivingDrafts.id, draftId), eq(receivingDrafts.status, 'open')))
		.returning();
	if (!row) throw new DraftError('Příjemku nejde zrušit (už je dokončená nebo zrušená)', 409);
	return row;
}
