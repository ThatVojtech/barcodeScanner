import { fail } from '@sveltejs/kit';
import { eq, inArray } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { labels, products, shopItems } from '$lib/server/db/schema';
import {
	asLang,
	linksOf,
	confirmLinks,
	groupMates,
	importLabels,
	labelCounts,
	labelPrintSize,
	labelsDir,
	norm,
	parasToText,
	productLabelOverview,
	removeLink,
	setLink,
	suggestLinks,
	textToParas
} from '$lib/server/labels';

const PAGE = 30;
type Tab = 'products' | 'review' | 'confirmed' | 'unlinked' | 'all';
type Filter = 'none' | 'suggested' | 'confirmed' | 'all';

export const load = async ({ url }) => {
	const tab = (['products', 'review', 'confirmed', 'unlinked', 'all'].includes(url.searchParams.get('tab') ?? '') ? url.searchParams.get('tab') : 'products') as Tab;
	const q = (url.searchParams.get('q') ?? '').trim();
	const page = Math.max(0, Number(url.searchParams.get('p')) || 0);
	// CZ / SK: each language has its own labels and its own pairs with products
	const lang = asLang(url.searchParams.get('lang'));
	const labelLinks = linksOf(lang);
	const counts = await labelCounts(lang);

	if (tab === 'products') {
		const fq = url.searchParams.get('f');
		const f = (['none', 'suggested', 'confirmed', 'all'].includes(fq ?? '') ? fq : counts.suggested ? 'suggested' : 'none') as Filter;
		const groups = await productLabelOverview({ q, filter: f, lang });
		return {
			lang,
			tab,
			f,
			q,
			page,
			pages: Math.ceil(groups.length / 40),
			total: groups.length,
			counts,
			dir: labelsDir(),
			size: labelPrintSize(),
			labels: [],
			groups: groups.slice(page * 40, (page + 1) * 40)
		};
	}

	const [all, links] = await Promise.all([
		db.select().from(labels).where(eq(labels.lang, lang)),
		db
			.select({
				productId: labelLinks.productId,
				labelId: labelLinks.labelId,
				status: labelLinks.status,
				score: labelLinks.score,
				name: products.name,
				code: products.code,
				stock: products.stockQuantity,
				groupName: shopItems.groupName
			})
			.from(labelLinks)
			.innerJoin(products, eq(products.id, labelLinks.productId))
			.leftJoin(shopItems, eq(shopItems.code, products.code))
	]);
	const byLabel = new Map<number, typeof links>();
	for (const l of links) byLabel.set(l.labelId, [...(byLabel.get(l.labelId) ?? []), l]);

	const words = norm(q).split(' ').filter(Boolean);
	const hit = (l: (typeof all)[number]) => {
		if (!words.length) return true;
		const hay = norm(`${l.title} ${l.source} ${(byLabel.get(l.id) ?? []).map((x) => x.name).join(' ')}`);
		return words.every((w) => hay.includes(w));
	};
	const usable = (l: (typeof all)[number]) => !l.dup && !l.hidden;
	let list = all.filter((l) => {
		const ls = byLabel.get(l.id) ?? [];
		if (tab === 'review') return ls.some((x) => x.status === 'suggested');
		if (tab === 'confirmed') return ls.some((x) => x.status === 'confirmed');
		if (tab === 'unlinked') return usable(l) && !ls.length;
		return true;
	});
	list = list.filter(hit);
	// to review: the least sure first
	const minScore = (id: number) => Math.min(...(byLabel.get(id) ?? []).filter((x) => x.status === 'suggested').map((x) => x.score), 2);
	list.sort((a, b) => (tab === 'review' ? minScore(a.id) - minScore(b.id) : 0) || a.title.localeCompare(b.title, 'cs'));

	return {
		lang,
		tab,
		q,
		page,
		pages: Math.ceil(list.length / PAGE),
		total: list.length,
		f: null,
		groups: [],
		counts,
		dir: labelsDir(),
		size: labelPrintSize(),
		labels: list.slice(page * PAGE, (page + 1) * PAGE).map((l) => ({
			id: l.id,
			title: l.title,
			source: l.source,
			lang: l.lang,
			preferred: l.preferred,
			dup: l.dup,
			hidden: l.hidden,
			edited: l.edited,
			paras: l.paras,
			text: parasToText(l.paras),
			links: (byLabel.get(l.id) ?? [])
				.sort((a, b) => a.name.localeCompare(b.name, 'cs'))
				.map((x) => ({ productId: x.productId, name: x.name, code: x.code, stock: x.stock, status: x.status, score: x.score }))
		}))
	};
};

const ids = (v: FormDataEntryValue | null) =>
	String(v ?? '')
		.split(',')
		.map(Number)
		.filter((n) => Number.isInteger(n) && n > 0);

export const actions = {
	import: async () => {
		try {
			const r = await importLabels();
			return {
				msg: `Načteno ${r.files} souborů: ${r.added} nových, ${r.updated} změněných${r.keptEdited ? `, ${r.keptEdited} ručně upravených ponecháno` : ''}${r.empty ? `, ${r.empty} bez textu přeskočeno` : ''}${r.failed.length ? `, ⚠ nejde přečíst: ${r.failed.slice(0, 5).join(', ')}` : ''}`
			};
		} catch (e) {
			return fail(500, { msg: `⚠ ${(e as Error).message}` });
		}
	},
	suggest: async ({ url }) => {
		const r = await suggestLinks(undefined, asLang(url.searchParams.get('lang')));
		return { msg: `Spárováno: ${r.added} nových návrhů (z ${r.products} produktů a ${r.labels} popisků). Potvrzené páry se nemění.` };
	},
	confirm: async ({ request, url }) => {
		const f = await request.formData();
		await confirmLinks(ids(f.get('products')), asLang(url.searchParams.get('lang')));
		return { msg: '✔ Potvrzeno' };
	},
	unlink: async ({ request, url }) => {
		const f = await request.formData();
		const lang = asLang(url.searchParams.get('lang'));
		for (const p of ids(f.get('products'))) await removeLink(p, lang);
		return { msg: 'Odebráno' };
	},
	link: async ({ request, url }) => {
		const f = await request.formData();
		const lang = asLang(url.searchParams.get('lang'));
		const labelId = Number(f.get('label'));
		const productId = Number(f.get('product'));
		if (!labelId || !productId) return fail(400, { msg: 'Vyber produkt' });
		const all = f.get('group') ? await groupMates(productId) : [productId];
		const [l] = await db.select({ lang: labels.lang }).from(labels).where(eq(labels.id, labelId)).limit(1);
		if (l?.lang !== lang) return fail(400, { msg: '⚠ Popisek je v jiném jazyce' });
		for (const p of all) await setLink(p, labelId, 'confirmed', lang);
		return { msg: `✔ Přiřazeno ${all.length} ${all.length === 1 ? 'produktu' : 'produktům'}` };
	},
	edit: async ({ request }) => {
		const f = await request.formData();
		const id = Number(f.get('label'));
		const paras = textToParas(String(f.get('text') ?? ''));
		if (!paras.length) return fail(400, { msg: 'Popisek nesmí být prázdný' });
		const title = paras[0].map((x) => x.t).join('').slice(0, 200);
		await db.update(labels).set({ paras, title, edited: true, updatedAt: new Date() }).where(eq(labels.id, id));
		return { msg: '✔ Text uložen' };
	},
	hide: async ({ request }) => {
		const f = await request.formData();
		const id = Number(f.get('label'));
		const [l] = await db.select({ hidden: labels.hidden, lang: labels.lang }).from(labels).where(eq(labels.id, id)).limit(1);
		if (!l) return fail(404, { msg: 'Nenalezeno' });
		await db.update(labels).set({ hidden: !l.hidden }).where(eq(labels.id, id));
		if (!l.hidden) {
			const t = linksOf(asLang(l.lang));
			const ls = await db.select({ p: t.productId }).from(t).where(eq(t.labelId, id));
			if (ls.length) await db.delete(t).where(inArray(t.productId, ls.map((x) => x.p)));
		}
		return { msg: l.hidden ? 'Popisek znovu zobrazen' : 'Popisek skryt (a jeho páry odebrány)' };
	}
};
