/**
 * GS1 barcodes (GS1 DataMatrix, GS1-128, GS1 QR): product GTIN + expiry, batch, count…
 * Element strings like "0108594000000013172703311" + GS + "0L2405", or the printed form "(01)…(17)…(10)…".
 * The scanner may send the group separator (GS, ASCII 29) or drop it – without it a variable field
 * (batch, serial…) is split by guessing and the result is marked as a guess.
 */
import { eanChecksumOk } from './ean';

const GS = '\u001d';

type AiDef = { name: string; len?: number; max?: number; kind?: 'date' | 'gtin' | 'int' | 'text' | 'kg' };
const AIS: Record<string, AiDef> = {
	'00': { name: 'SSCC (paleta/karton)', len: 18 },
	'01': { name: 'GTIN (EAN produktu)', len: 14, kind: 'gtin' },
	'02': { name: 'GTIN obsahu', len: 14, kind: 'gtin' },
	'10': { name: 'Šarže / LOT', max: 20, kind: 'text' },
	'11': { name: 'Datum výroby', len: 6, kind: 'date' },
	'12': { name: 'Datum splatnosti', len: 6, kind: 'date' },
	'13': { name: 'Datum balení', len: 6, kind: 'date' },
	'15': { name: 'Minimální trvanlivost (best before)', len: 6, kind: 'date' },
	'16': { name: 'Prodat do', len: 6, kind: 'date' },
	'17': { name: 'Datum spotřeby (expirace)', len: 6, kind: 'date' },
	'20': { name: 'Varianta', len: 2 },
	'21': { name: 'Sériové číslo', max: 20, kind: 'text' },
	'22': { name: 'Varianta spotřebního zboží', max: 20, kind: 'text' },
	'30': { name: 'Počet kusů', max: 8, kind: 'int' },
	'37': { name: 'Počet kusů v balení', max: 8, kind: 'int' },
	'240': { name: 'Doplňkové ID', max: 30, kind: 'text' },
	'241': { name: 'Číslo dílu zákazníka', max: 30, kind: 'text' },
	'250': { name: 'Sekundární sériové číslo', max: 30, kind: 'text' },
	'400': { name: 'Číslo objednávky', max: 30, kind: 'text' },
	'420': { name: 'PSČ doručení', max: 20, kind: 'text' }
};
for (let i = 90; i <= 99; i++) AIS[String(i)] = { name: `Interní údaj (${i})`, max: 90, kind: 'text' };

export type Gs1Field = { ai: string; name: string; value: string; text: string; guessed?: boolean };
export type Gs1 = {
	fields: Gs1Field[];
	/** 14-digit GTIN from (01) */
	gtin: string | null;
	/** the same as a 13-digit EAN when it starts with 0 (what the products have) */
	ean: string | null;
	expiry: string | null; // YYYY-MM-DD
	bestBefore: string | null;
	batch: string | null;
	count: number | null;
	/** text after the last understood field */
	rest: string;
	hadSeparator: boolean;
	guessed: boolean;
};

/** YYMMDD -> YYYY-MM-DD (DD 00 = end of month), null if not a date */
export function gs1Date(v: string): string | null {
	if (!/^\d{6}$/.test(v)) return null;
	const y = 2000 + Number(v.slice(0, 2));
	const m = Number(v.slice(2, 4));
	let d = Number(v.slice(4, 6));
	if (m < 1 || m > 12) return null;
	const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
	if (d === 0) d = last;
	if (d > last) return null;
	return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
const czDate = (iso: string, wholeMonth: boolean) => {
	const [y, m, d] = iso.split('-');
	return wholeMonth ? `${m}/${y}` : `${Number(d)}. ${Number(m)}. ${y}`;
};

function aiAt(s: string, i: number): string | null {
	for (const n of [2, 3, 4]) {
		const k = s.slice(i, i + n);
		if (AIS[k]) return k;
		// 310x–369x: measures with x decimals (net weight in kg etc.)
		if (n === 4 && /^3[1-6]\d\d$/.test(k)) return k;
	}
	return null;
}

/** Fixed-length part that parses completely to the end (used to find where a variable field ends) */
function parsesToEnd(s: string): boolean {
	let i = 0;
	while (i < s.length) {
		const ai = aiAt(s, i);
		const def = ai ? AIS[ai] : null;
		if (!ai || !def?.len) return false;
		const v = s.slice(i + ai.length, i + ai.length + def.len);
		if (v.length !== def.len) return false;
		if (def.kind === 'date' && !gs1Date(v)) return false;
		if (def.kind === 'gtin' && !eanChecksumOk(v)) return false;
		i += ai.length + def.len;
	}
	return true;
}

/** Brackets "(01)…(17)…" -> element string with GS after variable fields */
function fromBrackets(s: string): string | null {
	const parts = [...s.matchAll(/\((\d{2,4})\)([^(]*)/g)];
	if (!parts.length || parts.map((p) => p[0]).join('') !== s) return null;
	return parts.map(([, ai, v]) => ai + v.trim() + (AIS[ai]?.len ? '' : GS)).join('');
}

/** null when the code isn't GS1 (a plain EAN, a link, anything else) */
export function parseGs1(raw: string): Gs1 | null {
	let s = raw.replace(/[\r\n]+$/, '');
	// symbology identifier the scanner may put in front: ]d2 DataMatrix, ]C1 GS1-128, ]Q3 QR, ]e0 DataBar
	const sym = s.match(/^\](d2|C1|Q3|e0|J1)/);
	if (sym) s = s.slice(3);
	if (s.startsWith('(')) {
		const b = fromBrackets(s.replace(/\s+/g, ''));
		if (!b) return null;
		s = b;
	}
	if (s.startsWith(GS)) s = s.slice(1);
	const hadSeparator = s.includes(GS);
	// must start with a known AI; a bare 8–14 digit EAN is not GS1
	if (!sym && /^\d{8,14}$/.test(s)) return null;
	if (!aiAt(s, 0)) return null;

	const fields: Gs1Field[] = [];
	let i = 0;
	let guessed = false;
	while (i < s.length) {
		if (s[i] === GS) {
			i++;
			continue;
		}
		const ai = aiAt(s, i);
		if (!ai) break;
		const def: AiDef = AIS[ai] ?? { name: `Míra (${ai})`, len: 6, kind: 'kg' };
		const start = i + ai.length;
		let value: string;
		let fieldGuessed = false;
		if (def.len) {
			value = s.slice(start, start + def.len);
			if (value.length !== def.len || value.includes(GS)) break;
			i = start + def.len;
		} else {
			const gs = s.indexOf(GS, start);
			let end = gs >= 0 ? gs : s.length;
			if (gs < 0) {
				// no separator: the field may still be followed by fixed fields (e.g. batch then expiry)
				for (let j = start + 1; j < s.length; j++)
					if (parsesToEnd(s.slice(j))) {
						end = j;
						fieldGuessed = guessed = true;
						break;
					}
			}
			end = Math.min(end, start + (def.max ?? 30));
			value = s.slice(start, end);
			i = end;
		}
		let text = value;
		if (def.kind === 'date') {
			const iso = gs1Date(value);
			if (!iso) break;
			text = czDate(iso, value.endsWith('00'));
		} else if (def.kind === 'gtin') {
			text = value + (eanChecksumOk(value) ? '' : ' ⚠ kontrolní číslice nesedí');
		} else if (def.kind === 'int') {
			text = String(Number(value));
		} else if (/^3[1-6]\d\d$/.test(ai)) {
			const dec = Number(ai[3]);
			text = (Number(value) / 10 ** dec).toLocaleString('cs-CZ');
		}
		fields.push({ ai, name: def.name, value, text, guessed: fieldGuessed || undefined });
	}
	if (!fields.length) return null;

	const get = (ai: string) => fields.find((f) => f.ai === ai)?.value ?? null;
	const gtin = get('01') ?? get('02');
	const cnt = get('37') ?? get('30');
	return {
		fields,
		gtin,
		ean: gtin && gtin.startsWith('0') ? gtin.slice(1) : gtin,
		expiry: get('17') ? gs1Date(get('17')!) : null,
		bestBefore: get('15') ? gs1Date(get('15')!) : null,
		batch: get('10'),
		count: cnt ? Number(cnt) : null,
		rest: s.slice(i).split(GS).join('⟨GS⟩'),
		hadSeparator,
		guessed
	};
}

/** Raw scanned text with control characters made visible (for the test panel) */
export const showRaw = (raw: string) =>
	raw.replace(/[\u0000-\u001f\u007f]/g, (c) => (c === GS ? '⟨GS⟩' : `⟨${c.charCodeAt(0)}⟩`));
