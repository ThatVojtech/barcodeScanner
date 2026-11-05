import { json } from '@sveltejs/kit';
import { desc } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { partners, receivingDrafts, receivingQueue } from '$lib/server/db/schema';
import { normalize } from '$lib/server/search';

/**
 * Supplier / customer picker. Companies come from the Pohoda address book (with IČO and address);
 * brands (producers from the stock sync) and names typed by hand are listed after them.
 * Empty query: suppliers used recently first. Search: every word must match (no diacritics), or IČO.
 */
export const GET = async ({ url }) => {
	const q = normalize(url.searchParams.get('q') ?? '');
	const all = await db.select().from(partners);
	const rank = (p: typeof partners.$inferSelect) => (p.pohodaId ? 0 : 1);
	const byName = (a: typeof partners.$inferSelect, b: typeof partners.$inferSelect) =>
		rank(a) - rank(b) || a.name.localeCompare(b.name, 'cs');
	const out = (list: typeof all) =>
		list.map((p) => ({ id: p.id, name: p.name, ico: p.ico, city: p.city, fromPohoda: Boolean(p.pohodaId) }));

	if (!q) {
		const used = [
			...(await db.select({ n: receivingDrafts.partnerName }).from(receivingDrafts).orderBy(desc(receivingDrafts.updatedAt)).limit(30)),
			...(await db.select({ n: receivingQueue.partnerName }).from(receivingQueue).orderBy(desc(receivingQueue.createdAt)).limit(30))
		].map((r) => r.n);
		const byExact = new Map(all.map((p) => [p.name, p]));
		const recent = [...new Set(used)].map((n) => byExact.get(n)).filter((p): p is (typeof all)[number] => Boolean(p)).slice(0, 8);
		const ids = new Set(recent.map((p) => p.id));
		return json(out([...recent, ...all.filter((p) => !ids.has(p.id)).sort(byName)].slice(0, 80)));
	}

	const words = q.split(' ').filter(Boolean);
	const found = all.filter((p) => {
		const hay = normalize([p.name, p.ico ?? '', p.city ?? ''].join(' '));
		return words.every((w) => hay.includes(w));
	});
	return json(out(found.sort(byName).slice(0, 60)));
};
