/**
 * What may be saved as a product barcode (shared by the scanner screens and the server).
 * Only real EAN / UPC / GTIN-14 numbers: a manufacturer's QR code or a link must never end up in Pohoda.
 */
export const cleanCode = (c: string) => c.trim().replace(/\s+/g, '');

const LENGTHS = [8, 12, 13, 14];

/** Why this code cannot be an EAN, or null when it can */
export function eanProblem(raw: string): string | null {
	const c = cleanCode(raw);
	if (!c) return 'Prázdný kód';
	if (/^https?:|www\.|[/:?=&]/i.test(c)) return 'Tohle je QR kód / odkaz, ne EAN';
	if (!/^\d+$/.test(c)) return 'Tohle není EAN – EAN má jen číslice';
	if (!LENGTHS.includes(c.length))
		return `Tohle není EAN – má ${c.length} ${c.length >= 2 && c.length <= 4 ? 'číslice' : c.length === 1 ? 'číslici' : 'číslic'} (EAN jich má 8, 12, 13 nebo 14)`;
	return null;
}

/** GS1 check digit (last digit). A wrong one usually means a misread or a typo. */
export function eanChecksumOk(raw: string): boolean {
	const c = cleanCode(raw);
	if (!/^\d{8,14}$/.test(c)) return false;
	const digits = [...c].map(Number);
	const check = digits.pop()!;
	const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0);
	return (10 - (sum % 10)) % 10 === check;
}

export const CHECKSUM_MSG = 'Kontrolní číslice nesedí – kód se možná načetl špatně. Porovnej ho s číslem pod čárovým kódem.';

/** Default label for a barcode with this many pieces */
export const autoLabel = (multiplier: number) => (multiplier === 1 ? 'Kus' : `Krabice ${multiplier}ks`);
/** Labels the app made itself ("Kus", "Kus (Pohoda)", "Krabice 12ks") – safe to replace when the count changes */
export const isAutoLabel = (l: string | null | undefined) => !l || /^(kus\b|krabice\s*\d+\s*ks$)/i.test(l.trim());
