/**
 * Brand of a product (from its code prefix / name) and its colours on the warehouse map.
 * body = package colour, top = lid / band. Every brand gets its own combination.
 */

export type BrandColor = { key: string; name: string; body: number; top: number };

type Rule = { key: string; name: string; codes?: string[]; re?: RegExp; body: number; top?: number };

const C = {
	black: 0x1b1d21,
	gold: 0xc9a43a,
	yellow: 0xf5c400,
	orange: 0xf07c1e,
	extrifit: 0xea301e,
	crimson: 0x9e0f1c,
	white: 0xf2f2ee,
	red: 0xd42a2a,
	navy: 0x1f3d8a,
	green: 0x2f7d3a,
	purple: 0x7b2fa0,
	lime: 0x7fd13b,
	grey: 0x6b6f76,
	dark: 0x3a3f45,
	sky: 0x1f9fd6,
	pink: 0xe85aa0,
	teal: 0x12a39a,
	violet: 0x8a4fd6,
	olive: 0x5a7a2a,
	deepnavy: 0x0b2a5c,
	ice: 0x9fd6f5,
	brown: 0x8b5a2b,
	peanut: 0xc48a3a,
	rose: 0xf7b6d2,
	cyan: 0x4fb3e8
};

// The name rules come first (some prefixes are shared, e.g. ACC = Accurate+ and Arctic+)
const RULES: Rule[] = [
	{ key: 'arctic', name: 'Arctic+', re: /^arctic/i, codes: ['ACW'], body: C.cyan, top: C.white },
	{ key: 'kevin', name: 'Kevin Levrone', re: /kevin levrone/i, codes: ['KL', 'KLT'], body: C.black, top: C.gold },
	{ key: 'fa', name: 'Fitness Authority', re: /^(fa |fitness authority)/i, codes: ['FA', 'FAA', 'FAI'], body: C.yellow },
	{ key: 'extrifit', name: 'Extrifit', re: /^extrifit/i, codes: ['EX'], body: C.extrifit },
	{ key: 'fitboom', name: 'FitBoom', re: /^fitboom/i, codes: ['FB', 'FBC', 'FBLY'], body: C.black },
	{ key: 'accurate', name: 'Accurate+', re: /^accurate/i, codes: ['ACC', 'ACCB', 'ACCS', 'ACCW'], body: C.white },
	{ key: 'badass', name: 'BAD ASS', re: /^bad ass/i, codes: ['BA'], body: C.crimson, top: C.black },
	{ key: 'ostrovit', name: 'OstroVit', re: /^ostrovit/i, codes: ['OV'], body: C.white, top: C.black },
	{ key: 'amix', name: 'Amix', re: /^amix/i, codes: ['AM', 'AMX'], body: C.navy },
	{ key: 'biotech', name: 'BiotechUSA', re: /^biotech/i, codes: ['B'], body: C.white, top: C.red },
	{ key: 'skull', name: 'Skull Labs', re: /^skull/i, codes: ['SL'], body: C.grey, top: C.red },
	{ key: 'survival', name: 'Survival', re: /^survival/i, codes: ['SV'], body: C.green },
	{ key: 'czechvirus', name: 'Czech Virus', re: /^czech virus/i, codes: ['CV'], body: C.purple, top: C.lime },
	{ key: 'olimp', name: 'Olimp', re: /^olimp/i, codes: ['OL'], body: C.red, top: C.white },
	{ key: 'nuclear', name: 'Nuclear', re: /^nuclear/i, codes: ['NU'], body: C.dark, top: C.lime },
	{ key: 'nutrend', name: 'Nutrend', re: /^nutrend/i, codes: ['NUT'], body: C.sky },
	{ key: 'myprotein', name: 'MyProtein', re: /^myprotein/i, codes: ['MYP'], body: C.navy, top: C.white },
	{ key: 'probrands', name: 'ProBrands', re: /^probrands/i, codes: ['PB'], body: C.pink },
	{ key: 'vitarade', name: 'Vitarade', re: /^vitarade/i, codes: ['VIT'], body: C.teal },
	{ key: 'gamerize', name: 'Gamerize', re: /^gamerize/i, codes: ['GA'], body: C.violet },
	{ key: 'guarilla', name: 'Guarilla', re: /^guarilla/i, codes: ['GU'], body: C.olive },
	{ key: 'reflex', name: 'Reflex', re: /^reflex/i, codes: ['RE'], body: C.deepnavy, top: C.orange },
	{ key: 'nocco', name: 'NOCCO', re: /^nocco/i, codes: ['NO'], body: C.ice },
	{ key: 'fithouse', name: 'Fit-House', re: /^fit-house/i, codes: ['FHY'], body: C.orange, top: C.black },
	{ key: 'barebells', name: 'Barebells', re: /^barebells/i, body: C.brown, top: C.white },
	{ key: 'bigboy', name: 'BIG BOY', re: /^big boy/i, body: C.peanut, top: C.brown },
	{ key: 'yellow', name: 'yellowSPORT', re: /^yellow/i, codes: ['YS', 'YT', 'YST', 'YSTZ', 'YCB', 'YOGA', 'YW', 'YRT', 'YRTZ'], body: C.yellow, top: C.black },
	{ key: 'lionlab', name: 'Lionlab', re: /^lionlab/i, body: C.pink, top: C.black },
	{ key: 'ladylab', name: 'Ladylab', re: /^ladylab/i, codes: ['LL'], body: C.rose },
	{ key: 'chiefs', name: 'Chiefs', re: /^chiefs/i, codes: ['CHW'], body: C.teal, top: C.white },
	{ key: 'usn', name: 'USN', re: /^usn/i, codes: ['USN'], body: C.dark, top: C.red },
	{ key: 'vemoherb', name: 'Vemoherb', re: /^vemoherb/i, codes: ['VE'], body: C.green, top: C.white }
];

const prefixOf = (code: string) => (code.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase();

/** Brand key + display name of a product */
export function brandOf(code: string, name: string): { key: string; name: string } {
	const n = name.trim();
	for (const r of RULES) if (r.re?.test(n)) return { key: r.key, name: r.name };
	const p = prefixOf(code);
	for (const r of RULES) if (r.codes?.includes(p)) return { key: r.key, name: r.name };
	const first = n.split(/\s+/)[0] || p || 'ostatni';
	return { key: 'x-' + first.toLowerCase(), name: first };
}

// combinations for brands without a fixed colour
const AUTO_BODIES = [0x3f6fb5, 0xb5473f, 0x3fa56b, 0x9c5fb5, 0xb59a3f, 0x3fa5a5, 0xb56f3f, 0x6f7fb5, 0x8fb53f, 0xb53f86, 0x5f5f5f, 0x2f4f6f];
const AUTO_TOPS = [null, C.white, C.black, C.gold];

/** Colours for a set of brands; fixed ones first, the rest get unused combinations in a stable order */
export function brandColors(brands: { key: string; name: string }[]): Record<string, BrandColor> {
	const out: Record<string, BrandColor> = {};
	const used = new Set<string>();
	for (const r of RULES) used.add(`${r.body}|${r.top ?? r.body}`);
	const fixed = new Map(RULES.map((r) => [r.key, r]));
	const rest: { key: string; name: string }[] = [];
	for (const b of brands) {
		if (out[b.key]) continue;
		const r = fixed.get(b.key);
		if (r) out[b.key] = { key: b.key, name: r.name, body: r.body, top: r.top ?? r.body };
		else if (!rest.some((x) => x.key === b.key)) rest.push(b);
	}
	rest.sort((a, b) => a.key.localeCompare(b.key));
	const combos: [number, number][] = [];
	for (const t of AUTO_TOPS) for (const b of AUTO_BODIES) combos.push([b, t ?? b]);
	let i = 0;
	for (const b of rest) {
		let combo = combos[i % combos.length];
		for (let k = 0; k < combos.length && used.has(`${combo[0]}|${combo[1]}`); k++) combo = combos[++i % combos.length];
		used.add(`${combo[0]}|${combo[1]}`);
		i++;
		out[b.key] = { key: b.key, name: b.name, body: combo[0], top: combo[1] };
	}
	return out;
}
