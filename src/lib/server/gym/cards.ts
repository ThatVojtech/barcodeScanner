/**
 * Card → member map. checkactive only names the member when access is active, so for the others we
 * list all gym customers and read each one's card (≈1 request per customer, 5 at a time), every 6 h.
 * Stored in gym_cards so a restart doesn't need a rebuild.
 */
import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { appMeta, gymCards } from '../db/schema';
import { cardOfCustomer, fetchAllCustomers, gymEnabled } from './api';

const EVERY = 6 * 3600e3;
let building: Promise<void> | null = null;
let lastInfo: { cards: number; customers: number; at: Date | null; error: string | null } = { cards: 0, customers: 0, at: null, error: null };
export const gymCardsInfo = () => ({ ...lastInfo, building: Boolean(building) });

export async function customerForCard(hex: string) {
	const [r] = await db.select().from(gymCards).where(eq(gymCards.card, hex)).limit(1);
	return r?.customerId ?? null;
}

/** A pairing we saw elsewhere (checkactive named the member) */
export async function rememberCard(hex: string, customerId: number) {
	await db
		.insert(gymCards)
		.values({ card: hex, customerId })
		.onConflictDoUpdate({ target: gymCards.card, set: { customerId, updatedAt: new Date() } });
}

export function rebuildGymCards() {
	building ??= (async () => {
		const t0 = Date.now();
		try {
			const all = await fetchAllCustomers();
			const found: { card: string; customerId: number }[] = [];
			const queue = [...all];
			const worker = async () => {
				for (let c = queue.shift(); c; c = queue.shift()) {
					const card = await cardOfCustomer(c.id).catch(() => null);
					if (card) found.push({ card, customerId: c.id });
				}
			};
			await Promise.all(Array.from({ length: 5 }, worker));
			await db.transaction(async (tx) => {
				await tx.delete(gymCards);
				for (let i = 0; i < found.length; i += 500) await tx.insert(gymCards).values(found.slice(i, i + 500)).onConflictDoNothing();
			});
			await db.insert(appMeta).values({ key: 'gym_cards_built', value: new Date().toISOString() }).onConflictDoUpdate({ target: appMeta.key, set: { value: new Date().toISOString() } });
			lastInfo = { cards: found.length, customers: all.length, at: new Date(), error: null };
			console.log(`[gym] cards rebuilt: ${all.length} customers, ${found.length} cards, ${Date.now() - t0} ms`);
		} catch (e) {
			lastInfo = { ...lastInfo, error: (e as Error).message };
			console.error('[gym] cards rebuild failed:', (e as Error).message);
		}
	})().finally(() => (building = null));
	return building;
}

export function startGymCards() {
	const g = globalThis as unknown as { __wmsGymTimer?: ReturnType<typeof setInterval> };
	if (g.__wmsGymTimer || !gymEnabled()) return;
	const tick = async () => {
		try {
			const [m] = await db.select().from(appMeta).where(eq(appMeta.key, 'gym_cards_built')).limit(1);
			const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(gymCards);
			lastInfo.cards = n;
			if (m) lastInfo.at = new Date(m.value);
			if (!m || Date.now() - new Date(m.value).getTime() > EVERY) await rebuildGymCards();
		} catch (e) {
			console.error('[gym]', (e as Error).message);
		}
	};
	setTimeout(tick, 20_000); // after the server has started
	g.__wmsGymTimer = setInterval(tick, 30 * 60e3);
}
