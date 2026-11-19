/**
 * Czech product labels ("popisky") – the 6 × 6 cm stickers for products without a Czech label.
 * Imported from the Word / LibreOffice files in LABELS_DIR (default ~/Documents/popisy): only the text
 * (paragraphs with bold parts) is kept, so it can be edited in the admin; the label is drawn by the browser
 * (src/lib/labelRender.ts) and printed as a picture on the TJ45 by the print agent on the warehouse PC.
 * Pairing label ↔ product: an automatic suggestion (name words, brand, weight), checked in /admin/popisky.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import { db } from './db';
import { labelLinks, labelLinksSk, labels, products, shopItems } from './db/schema';
import { LABEL_SIZE, type LabelPara } from '$lib/labelRender';
import { labelPrinterDpi, queuePng } from './printing';

/** cz = Czech labels, sk = Slovak ones (each has its own pairing with products) */
export type Lang = 'cz' | 'sk';
export const asLang = (v: unknown): Lang => (v === 'sk' ? 'sk' : 'cz');
/** pairs table of the language (both tables have the same columns) */
export const linksOf = (lang: Lang) => (lang === 'sk' ? labelLinksSk : labelLinks) as unknown as typeof labelLinks;

export const labelsDir = () => env.LABELS_DIR || join(homedir(), 'Documents', 'popisy');

// ---------- reading .docx / .odt (both are zip files with XML inside)

/** One file from a zip archive (enough for Office files: stored or deflated entries) */
function unzipEntry(buf: Buffer, name: string): string | null {
	// end of central directory
	let eocd = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--)
		if (buf.readUInt32LE(i) === 0x06054b50) {
			eocd = i;
			break;
		}
	if (eocd < 0) return null;
	const count = buf.readUInt16LE(eocd + 10);
	let p = buf.readUInt32LE(eocd + 16);
	for (let n = 0; n < count && p + 46 <= buf.length; n++) {
		if (buf.readUInt32LE(p) !== 0x02014b50) return null;
		const method = buf.readUInt16LE(p + 10);
		const csize = buf.readUInt32LE(p + 20);
		const nameLen = buf.readUInt16LE(p + 28);
		const extraLen = buf.readUInt16LE(p + 30);
		const commentLen = buf.readUInt16LE(p + 32);
		const local = buf.readUInt32LE(p + 42);
		const entry = buf.toString('utf8', p + 46, p + 46 + nameLen);
		if (entry === name) {
			const lNameLen = buf.readUInt16LE(local + 26);
			const lExtraLen = buf.readUInt16LE(local + 28);
			const start = local + 30 + lNameLen + lExtraLen;
			const data = buf.subarray(start, start + csize);
			if (method === 0) return data.toString('utf8');
			if (method === 8) return inflateRawSync(data).toString('utf8');
			return null;
		}
		p += 46 + nameLen + extraLen + commentLen;
	}
	return null;
}

const decode = (s: string) =>
	s
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
		.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
		.replace(/&amp;/g, '&');

/** merges neighbouring parts with the same weight, tidies spaces */
function tidy(parts: { t: string; b: boolean }[]): LabelPara {
	const out: LabelPara = [];
	for (const p of parts) {
		const t = p.t.replace(/[\t ]/g, ' ');
		if (!t) continue;
		const last = out[out.length - 1];
		if (last && last.b === p.b) last.t += t;
		else out.push({ t, b: p.b });
	}
	for (const p of out) p.t = p.t.replace(/ {2,}/g, ' ');
	if (out.length) {
		out[0].t = out[0].t.trimStart();
		out[out.length - 1].t = out[out.length - 1].t.trimEnd();
	}
	return out.filter((p) => p.t);
}

function parseDocx(xml: string): LabelPara[] {
	const paras: LabelPara[] = [];
	for (const pm of xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
		const p = pm[0];
		const parts: { t: string; b: boolean }[] = [];
		for (const rm of p.matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)) {
			const r = rm[0];
			const rpr = r.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] ?? '';
			const b = /<w:b(?: w:val="(?:1|true|on)")?\/>/.test(rpr);
			let t = '';
			for (const x of r.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g)) t += x[1] !== undefined ? decode(x[1]) : ' ';
			parts.push({ t, b });
		}
		const para = tidy(parts);
		if (para.length) paras.push(para);
	}
	return paras;
}

function parseOdt(xml: string): LabelPara[] {
	// bold automatic styles
	const bold = new Set<string>();
	for (const m of xml.matchAll(/<style:style style:name="([^"]+)"[^>]*>([\s\S]*?)<\/style:style>/g))
		if (/fo:font-weight="(bold|[6-9]00)"/.test(m[2])) bold.add(m[1]);
	const paras: LabelPara[] = [];
	for (const pm of xml.matchAll(/<text:(p|h)\b([^>]*)>([\s\S]*?)<\/text:\1>/g)) {
		const pStyle = pm[2].match(/text:style-name="([^"]+)"/)?.[1] ?? '';
		const pBold = bold.has(pStyle);
		const parts: { t: string; b: boolean }[] = [];
		const body = pm[3].replace(/<text:(tab|line-break)\/>/g, ' ').replace(/<text:s(?: text:c="(\d+)")?\/>/g, (_, n) => ' '.repeat(Number(n ?? 1)));
		let rest = body;
		const re = /<text:span\b([^>]*)>([\s\S]*?)<\/text:span>/g;
		let last = 0;
		for (const sm of body.matchAll(re)) {
			const before = body.slice(last, sm.index);
			if (before) parts.push({ t: decode(before.replace(/<[^>]+>/g, '')), b: pBold });
			const st = sm[1].match(/text:style-name="([^"]+)"/)?.[1] ?? '';
			parts.push({ t: decode(sm[2].replace(/<[^>]+>/g, '')), b: bold.has(st) || pBold });
			last = (sm.index ?? 0) + sm[0].length;
		}
		rest = body.slice(last);
		if (rest) parts.push({ t: decode(rest.replace(/<[^>]+>/g, '')), b: pBold });
		const para = tidy(parts);
		if (para.length) paras.push(para);
	}
	return paras;
}

export function readLabelFile(path: string): LabelPara[] | null {
	const buf = readFileSync(path);
	if (path.toLowerCase().endsWith('.docx')) {
		const xml = unzipEntry(buf, 'word/document.xml');
		return xml ? parseDocx(xml) : null;
	}
	if (path.toLowerCase().endsWith('.odt')) {
		const xml = unzipEntry(buf, 'content.xml');
		return xml ? parseOdt(xml) : null;
	}
	return null;
}

const paraText = (p: LabelPara) => p.map((x) => x.t).join('');

/** Slovak versions (SK folders, "(SK)" in the name) are kept but not paired */
function langOf(rel: string, title: string) {
	// uploaded in the admin: the folder says it (nahrane/SK/… = Slovak)
	if (rel.startsWith('nahrane/')) return rel.startsWith('nahrane/SK/') ? 'sk' : 'cz';
	const parts = rel.split('/');
	const file = parts[parts.length - 1];
	if (parts.some((d) => /^SK( |$)/i.test(d)) || /(^|[\s(_-])SK([\s)_.-]|$)/.test(file) || /^\(?SK\)/i.test(title)) return 'sk';
	return 'cz';
}

/** folders that are not labels: old versions, EAN pictures */
const SKIP_DIR = /^(stare|EANY ACURATTE)$/i;

function walk(dir: string, root: string, out: string[]) {
	for (const name of readdirSync(dir)) {
		if (name.startsWith('.') || name.startsWith('~$')) continue;
		const p = join(dir, name);
		const st = statSync(p);
		if (st.isDirectory()) {
			if (!SKIP_DIR.test(name)) walk(p, root, out);
		} else if (/\.(docx|odt)$/i.test(name)) out.push(p);
	}
}

export async function importLabels() {
	const root = labelsDir();
	const files: string[] = [];
	walk(root, root, files);
	const stats = { files: files.length, added: 0, updated: 0, keptEdited: 0, empty: 0, failed: [] as string[] };
	const existing = new Map((await db.select().from(labels)).map((l) => [l.source, l]));
	for (const f of files) {
		const rel = relative(root, f).split(sep).join('/');
		let paras: LabelPara[] | null;
		try {
			paras = readLabelFile(f);
		} catch (e) {
			stats.failed.push(`${rel}: ${(e as Error).message}`);
			continue;
		}
		if (!paras) {
			stats.failed.push(rel);
			continue;
		}
		const title = paras.length ? paraText(paras[0]).slice(0, 200) : '';
		if (!title || paras.reduce((s, p) => s + paraText(p).length, 0) < 20) {
			stats.empty++;
			continue;
		}
		const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
		const row = { source: rel, folder, lang: langOf(rel, title), preferred: rel.startsWith('BARCODE/') || rel.startsWith('nahrane/'), title, paras, updatedAt: new Date() };
		const old = existing.get(rel);
		if (!old) {
			await db.insert(labels).values(row);
			stats.added++;
		} else if (old.edited) {
			stats.keptEdited++;
		} else if (JSON.stringify(old.paras) !== JSON.stringify(paras) || old.lang !== row.lang) {
			await db.update(labels).set(row).where(eq(labels.id, old.id));
			stats.updated++;
		}
	}
	await markDuplicates();
	return stats;
}

/** the same label in several folders: the BARCODE one (else the newest) wins, the others are marked dup */
async function markDuplicates() {
	const all = await db.select({ id: labels.id, title: labels.title, lang: labels.lang, preferred: labels.preferred, paras: labels.paras }).from(labels);
	const best = new Map<string, (typeof all)[number]>();
	for (const l of all) {
		const k = `${l.lang}|${norm(l.title)}`;
		const b = best.get(k);
		if (!b || (l.preferred && !b.preferred) || (l.preferred === b.preferred && l.id > b.id)) best.set(k, l);
	}
	const winners = new Set([...best.values()].map((l) => l.id));
	const dups = all.filter((l) => !winners.has(l.id)).map((l) => l.id);
	await db.update(labels).set({ dup: false }).where(eq(labels.dup, true));
	if (dups.length) await db.update(labels).set({ dup: true }).where(inArray(labels.id, dups));
}

// ---------- pairing

export const norm = (s: string) =>
	s
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[®™©]/g, '')
		.replace(/(\d)[.,](\d)/g, '$1$2')
		.replace(/(\d+)\s*(g|gr|kg|ml|l)\b/g, (_, n, u) => (u === 'kg' ? `${Number(n) * 1000}g` : u === 'l' ? `${Number(n) * 1000}ml` : `${n}${u === 'gr' ? 'g' : u}`))
		.replace(/(\d+)\s*(tablet\w*|tbl|tabs?)\b/g, '$1tab')
		.replace(/(\d+)\s*(kaps\w*|caps\w*|kap)\b/g, '$1caps')
		.replace(/(\d+)\s*(pck|pack|pak|sacku|sacky|sacek|davek|davok|serv\w*)\b/g, '$1pck')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();

const STOP = new Set(
	'a s v z na do pro se cz sk the of and with g ml x doplnek doplnok stravy vyzivovy prichut prichute flavour flavor balen baleni balenie obsah etiketa ok vzorek new nova novy'.split(' ')
);
const tokens = (s: string) => norm(s).split(' ').filter((t) => t && !STOP.has(t) && !(t.length === 1 && !/\d/.test(t)));

/** brand per top folder of the labels (product names in Pohoda use these words) */
const BRANDS: [RegExp, string[]][] = [
	[/fitboom|fit boom/i, ['fitboom']],
	[/levrone|^kl\b/i, ['levrone', 'kevin']],
	[/fitness authority|^fa\b/i, ['fitness', 'authority', 'fa']],
	[/olimp/i, ['olimp']],
	[/ostrovit/i, ['ostrovit']],
	[/skull/i, ['skull']],
	[/bad ass/i, ['bad', 'ass', 'badass']],
	[/nuclear/i, ['nuclear']],
	[/dy nutrition|dorian/i, ['dorian', 'yates', 'dy']]
];
function brandOf(folder: string, title: string): string[] | null {
	const top = folder.replace(/^BARCODE\//, '').split('/')[0];
	for (const [re, words] of BRANDS) if (re.test(top)) return words;
	for (const [re, words] of BRANDS) if (re.test(title)) return words;
	return null;
}
const sizeTokens = (ts: string[]) => ts.filter((t) => /^\d+(g|ml|tab|caps|pck)$/.test(t));

type Cand = { id: number; tokens: string[]; brand: string[] | null; sizes: string[]; preferred: boolean };

/** How well a label fits a product name: 0…1 (brand must match when the label has one) */
function scoreLabel(pt: string[], pSet: Set<string>, pSizes: string[], c: Cand, idf: Map<string, number>) {
	if (c.brand && !c.brand.some((w) => pSet.has(w))) return 0;
	const lt = c.tokens.filter((t) => !c.brand?.includes(t) && !/^\d+(g|ml|tab|caps|pck)$/.test(t));
	const words = pt.filter((t) => !c.brand?.includes(t) && !/^\d+(g|ml|tab|caps|pck)$/.test(t) && !/^\d+$/.test(t));
	if (!lt.length || !words.length) return 0;
	const w = (t: string) => idf.get(t) ?? 3;
	const lCov = lt.filter((t) => pSet.has(t)).reduce((s, t) => s + w(t), 0) / lt.reduce((s, t) => s + w(t), 0);
	const pCov = words.filter((t) => c.tokens.includes(t)).reduce((s, t) => s + w(t), 0) / words.reduce((s, t) => s + w(t), 0);
	let score = 0.6 * lCov + 0.4 * pCov;
	if (pSizes.length && c.sizes.length) score *= c.sizes.some((s) => pSizes.includes(s)) ? 1.08 : 0.6;
	if (c.preferred) score *= 1.02;
	return Math.min(1, score);
}

/** Best label for a product name; score 0…1 */
function bestLabel(name: string, cands: Cand[], idf: Map<string, number>) {
	const pt = [...new Set(tokens(name))];
	const pSizes = sizeTokens(pt);
	const pSet = new Set(pt);
	let best: { id: number; score: number } | null = null;
	let second = 0;
	for (const c of cands) {
		const score = scoreLabel(pt, pSet, pSizes, c, idf);
		if (!score) continue;
		if (!best || score > best.score) {
			second = best?.score ?? second;
			best = { id: c.id, score };
		} else if (score > second) second = score;
	}
	return best ? { ...best, margin: best.score - second } : null;
}

/** usable (that language, not duplicate, not hidden) labels as pairing candidates + word weights */
async function candidates(lang: Lang = 'cz') {
	const ls = await db.select().from(labels).where(and(eq(labels.lang, lang), eq(labels.dup, false), eq(labels.hidden, false)));
	const cands: (Cand & { title: string; folder: string; source: string; paras: LabelPara[] })[] = ls.map((l) => {
		const file = l.source.split('/').pop()!.replace(/\.(docx|odt|txt)$/i, '').replace(/_/g, ' ');
		const t = [...new Set([...tokens(l.title), ...tokens(file)])];
		return { id: l.id, tokens: t, brand: brandOf(l.folder, l.title), sizes: sizeTokens(t), preferred: l.preferred, title: l.title, folder: l.folder, source: l.source, paras: l.paras };
	});
	const df = new Map<string, number>();
	for (const c of cands) for (const t of new Set(c.tokens)) df.set(t, (df.get(t) ?? 0) + 1);
	const idf = new Map([...df].map(([t, n]) => [t, Math.log(1 + cands.length / n)]));
	return { cands, idf };
}

/**
 * Labels to choose from for a product: the best fitting first (when no search text), or the ones matching
 * the search words. Used by the "Změnit popisek" picker (scanner and admin).
 */
export async function rankLabels(opts: { productId?: number | null; q?: string; limit?: number; lang?: Lang }) {
	const { cands, idf } = await candidates(opts.lang ?? 'cz');
	const limit = opts.limit ?? 40;
	const words = norm(opts.q ?? '').split(' ').filter(Boolean);
	const out = (c: (typeof cands)[number], score: number) => ({ id: c.id, title: c.title, folder: c.folder, source: c.source, paras: c.paras, score: Math.round(score * 100) / 100 });
	let base = '';
	if (opts.productId) {
		const [r] = await db
			.select({ name: products.name, groupName: shopItems.groupName })
			.from(products)
			.leftJoin(shopItems, eq(shopItems.code, products.code))
			.where(eq(products.id, opts.productId))
			.limit(1);
		if (r) base = (r.groupName || r.name).replace(/\s+[–-]\s+Příchuť:.*$/i, '');
	}
	const pt = [...new Set(tokens(base))];
	const pSet = new Set(pt);
	const pSizes = sizeTokens(pt);
	const scored = cands.map((c) => ({ c, s: base ? scoreLabel(pt, pSet, pSizes, c, idf) : 0 }));
	let list = scored;
	if (words.length) list = scored.filter(({ c }) => {
		const hay = norm(`${c.title} ${c.source}`);
		return words.every((w) => hay.includes(w));
	});
	list.sort((a, b) => b.s - a.s || a.c.title.localeCompare(b.c.title, 'cs'));
	return list.slice(0, limit).map(({ c, s }) => out(c, s));
}

/** product rows with the e-shop product name (without the flavour) */
async function productRows() {
	const rows = await db
		.select({ id: products.id, name: products.name, code: products.code, groupName: shopItems.groupName, variantLabel: shopItems.variantLabel })
		.from(products)
		.leftJoin(shopItems, eq(shopItems.code, products.code));
	return rows.map((r) => ({ ...r, base: (r.groupName || r.name).replace(/\s+[–-]\s+Příchuť:.*$/i, '') }));
}

/** Suggests labels for products that have none yet (never touches confirmed or manually set pairs) */
export async function suggestLinks(minScore = 0.62, lang: Lang = 'cz') {
	const { cands, idf } = await candidates(lang);
	const t = linksOf(lang);
	const linked = new Set((await db.select({ p: t.productId }).from(t)).map((r) => r.p));
	const rows = await productRows();
	const memo = new Map<string, ReturnType<typeof bestLabel>>();
	let added = 0;
	for (const r of rows) {
		if (linked.has(r.id)) continue;
		if (!memo.has(r.base)) memo.set(r.base, bestLabel(r.base, cands, idf));
		const b = memo.get(r.base);
		if (!b || b.score < minScore) continue;
		await db.insert(t).values({ productId: r.id, labelId: b.id, score: Math.round(b.score * 100) / 100, status: 'suggested' }).onConflictDoNothing();
		added++;
	}
	return { added, products: rows.length, labels: cands.length };
}

// ---------- links

export async function setLink(productId: number, labelId: number, status: 'suggested' | 'confirmed' = 'confirmed', lang: Lang = 'cz') {
	const t = linksOf(lang);
	await db
		.insert(t)
		.values({ productId, labelId, status, score: 1 })
		.onConflictDoUpdate({ target: t.productId, set: { labelId, status, updatedAt: new Date() } });
}
export async function confirmLinks(productIds: number[], lang: Lang = 'cz') {
	const t = linksOf(lang);
	if (productIds.length) await db.update(t).set({ status: 'confirmed', updatedAt: new Date() }).where(inArray(t.productId, productIds));
}
export async function removeLink(productId: number, lang: Lang = 'cz') {
	const t = linksOf(lang);
	await db.delete(t).where(eq(t.productId, productId));
}

/** All flavours of the product's e-shop group (for "the same label for all flavours") */
export async function groupMates(productId: number) {
	const [p] = await db.select({ code: products.code }).from(products).where(eq(products.id, productId)).limit(1);
	if (!p) return [productId];
	const [s] = await db.select({ g: shopItems.groupId }).from(shopItems).where(eq(shopItems.code, p.code)).limit(1);
	if (!s?.g) return [productId];
	const rows = await db
		.select({ id: products.id })
		.from(products)
		.innerJoin(shopItems, eq(shopItems.code, products.code))
		.where(eq(shopItems.groupId, s.g));
	return rows.map((r) => r.id);
}

/** Labels for the products of an order (picking) */
export async function labelsForProducts(productIds: number[], lang: Lang = 'cz') {
	if (!productIds.length) return [];
	const t = linksOf(lang);
	return db
		.select({ productId: t.productId, status: t.status, labelId: labels.id, title: labels.title, paras: labels.paras })
		.from(t)
		.innerJoin(labels, eq(labels.id, t.labelId))
		.where(inArray(t.productId, productIds));
}

export async function labelCounts(lang: Lang = 'cz') {
	const t = linksOf(lang);
	const [r] = await db
		.select({
			labels: sql<number>`count(*) filter (where ${labels.lang} = ${lang} and not ${labels.dup} and not ${labels.hidden})::int`,
			all: sql<number>`count(*)::int`
		})
		.from(labels);
	const [k] = await db
		.select({
			suggested: sql<number>`count(*) filter (where ${t.status} = 'suggested')::int`,
			confirmed: sql<number>`count(*) filter (where ${t.status} = 'confirmed')::int`
		})
		.from(t);
	return { ...r, ...k };
}

/** "**Složení:** text" (one paragraph per line) ↔ paragraphs */
export function parasToText(paras: LabelPara[]) {
	return paras.map((p) => p.map((x) => (x.b ? `**${x.t}**` : x.t)).join('')).join('\n');
}
export function textToParas(text: string): LabelPara[] {
	return text
		.split(/\r?\n/)
		.map((line) => {
			const out: LabelPara = [];
			line.split(/(\*\*[^*]+\*\*)/).forEach((s) => {
				if (!s) return;
				if (s.startsWith('**') && s.endsWith('**') && s.length > 4) out.push({ t: s.slice(2, -2), b: true });
				else out.push({ t: s, b: false });
			});
			return out;
		})
		.filter((p) => p.some((x) => x.t.trim()));
}

// ---------- printing


export const labelPrintSize = () => ({ ...LABEL_SIZE, dpi: labelPrinterDpi() });

/**
 * Queues printed labels: one job per label with its number of copies. The picture comes from the
 * browser (the same as the preview); the server checks it is the product's label and a sane PNG.
 */
export async function queueLabelPrints(items: { productId?: number; labelId: number; copies: number; png: string }[], who: string, ref?: string) {
	const ids = [...new Set(items.map((i) => Number(i.labelId)))].filter(Number.isFinite);
	if (!ids.length) throw new Error('Nic k tisku');
	const found = new Map((await db.select({ id: labels.id, title: labels.title }).from(labels).where(inArray(labels.id, ids))).map((l) => [l.id, l]));
	const size = labelPrintSize();
	const jobs = [];
	for (const it of items) {
		const l = found.get(Number(it.labelId));
		if (!l) throw new Error('Popisek nenalezen – obnov stránku');
		const copies = Math.trunc(Number(it.copies));
		if (!(copies >= 1 && copies <= 500)) throw new Error(`Počet kusů musí být 1–500 (${l.title})`);
		const png = String(it.png ?? '');
		if (png.length > 3_000_000 || !png.startsWith('iVBORw0KGgo')) throw new Error('Obrázek štítku je poškozený – obnov stránku');
		jobs.push(await queuePng(`Popisek ${l.title.slice(0, 60)} ×${copies}${who ? ` (${who})` : ''}`, { png, wMm: size.wMm, hMm: size.hMm, copies }, ref));
	}
	return jobs.length;
}

// ---------- new labels from the admin


const safeName = (n: string) =>
	n
		.normalize('NFC')
		.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
		.slice(0, 120);

/** Uploaded Word / LibreOffice file → saved to LABELS_DIR/nahrane/ and imported as a label */
export async function addUploadedLabel(fileName: string, data: Buffer, lang: Lang = 'cz') {
	if (!/\.(docx|odt)$/i.test(fileName)) throw new Error('Nahraj soubor .docx (Word) nebo .odt (LibreOffice)');
	if (data.length > 10 * 1024 * 1024) throw new Error('Soubor je moc velký');
	// Slovak ones go to nahrane/SK (the import then knows the language from the folder)
	const sub = lang === 'sk' ? 'nahrane/SK' : 'nahrane';
	const dir = join(labelsDir(), ...sub.split('/'));
	mkdirSync(dir, { recursive: true });
	let name = safeName(fileName);
	for (let i = 2; existsSync(join(dir, name)); i++) name = safeName(fileName).replace(/(\.\w+)$/, ` (${i})$1`);
	const path = join(dir, name);
	writeFileSync(path, data);
	const paras = readLabelFile(path);
	if (!paras || !paras.length) throw new Error('V souboru není žádný text');
	const title = paraText(paras[0]).slice(0, 200);
	const [l] = await db
		.insert(labels)
		.values({ source: `${sub}/${name}`, folder: sub, lang, preferred: true, title, paras })
		.returning();
	return l;
}

/** Label written in the admin (no file); never touched by an import */
export async function addTextLabel(text: string, lang: Lang = 'cz') {
	const paras = textToParas(text);
	if (!paras.length) throw new Error('Napiš text popisku – první řádek je název');
	const title = paraText(paras[0]).slice(0, 200);
	const [l] = await db
		.insert(labels)
		.values({ source: `vlastni/${Date.now()}-${safeName(title).slice(0, 60)}`, folder: 'vlastni', lang, preferred: true, edited: true, title, paras })
		.returning();
	return l;
}

// ---------- admin: by products

export type ProductLabelRow = {
	key: string;
	name: string;
	variants: { id: number; code: string; name: string; label: string | null; stock: number; labelId: number | null; labelTitle: string | null; status: string | null; score: number | null }[];
	stock: number;
};

/** Products grouped like the e-shop (all flavours of one product together) with their labels */
export async function productLabelOverview(opts: { q: string; filter: 'none' | 'suggested' | 'confirmed' | 'all'; lang?: Lang }) {
	const t = linksOf(opts.lang ?? 'cz');
	const rows = await db
		.select({
			id: products.id,
			code: products.code,
			name: products.name,
			stock: products.stockQuantity,
			groupId: shopItems.groupId,
			groupName: shopItems.groupName,
			variantLabel: shopItems.variantLabel,
			visible: shopItems.visible,
			labelId: t.labelId,
			status: t.status,
			score: t.score,
			labelTitle: labels.title
		})
		.from(products)
		.leftJoin(shopItems, eq(shopItems.code, products.code))
		.leftJoin(t, eq(t.productId, products.id))
		.leftJoin(labels, eq(labels.id, t.labelId));
	const words = norm(opts.q).split(' ').filter(Boolean);
	const groups = new Map<string, ProductLabelRow>();
	for (const r of rows) {
		const key = r.groupId ? `g${r.groupId}` : `p${r.id}`;
		const g = groups.get(key) ?? { key, name: (r.groupName || r.name).replace(/\s+[–-]\s+Příchuť:.*$/i, ''), variants: [], stock: 0 };
		g.variants.push({ id: r.id, code: r.code, name: r.name, label: r.variantLabel, stock: r.stock, labelId: r.labelId, labelTitle: r.labelTitle, status: r.status, score: r.score });
		g.stock += Math.max(0, r.stock);
		groups.set(key, g);
	}
	let list = [...groups.values()];
	if (words.length) list = list.filter((g) => words.every((w) => norm(`${g.name} ${g.variants.map((v) => `${v.code} ${v.labelTitle ?? ''}`).join(' ')}`).includes(w)));
	if (opts.filter === 'none') list = list.filter((g) => g.stock > 0 && g.variants.some((v) => !v.labelId));
	if (opts.filter === 'suggested') list = list.filter((g) => g.variants.some((v) => v.status === 'suggested'));
	if (opts.filter === 'confirmed') list = list.filter((g) => g.variants.some((v) => v.status === 'confirmed'));
	list.sort((a, b) => b.stock - a.stock || a.name.localeCompare(b.name, 'cs'));
	for (const g of list) g.variants.sort((a, b) => (a.label ?? a.name).localeCompare(b.label ?? b.name, 'cs'));
	return list;
}

/** Link (or remove with labelId null) for products – optionally all flavours of the e-shop product */
export async function relink(productId: number, labelId: number | null, wholeGroup: boolean, lang: Lang = 'cz') {
	if (labelId) {
		// a label of the other language must not get into this language's pairs
		const [l] = await db.select({ lang: labels.lang }).from(labels).where(eq(labels.id, labelId)).limit(1);
		if (!l) throw new Error('Popisek nenalezen');
		if (l.lang !== lang) throw new Error(lang === 'sk' ? 'To není slovenský popisek' : 'To není český popisek');
	}
	const ids = wholeGroup ? await groupMates(productId) : [productId];
	for (const p of ids) {
		if (labelId) await setLink(p, labelId, 'confirmed', lang);
		else await removeLink(p, lang);
	}
	return ids.length;
}
