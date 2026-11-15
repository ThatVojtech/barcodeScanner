/**
 * Which carrier an order goes with – decided from its Doprava line (as Shoptet writes it into Pohoda):
 *   "GLS"                                              → GLS
 *   "Zásilkovna do 5 kg (pobočka Z-point) - 17681"     → Zásilkovna, výdejní místo 17681
 *   "Zásilkovna - Doručení na adresu - 106"            → Zásilkovna, na adresu (106 = Packeta carrier id)
 *   "Osobní odběr - Český Těšín"                       → no label at all
 *   anything else ("Geis"…)                            → no label from the WMS
 * The server checks this again before any label is made, so a wrong carrier's label can't be printed.
 */
export type Carrier =
	| { kind: 'gls'; text: string }
	| { kind: 'packeta'; text: string; addressId: number; home: boolean }
	| { kind: 'pickup'; text: string }
	| { kind: 'other'; text: string }
	| { kind: 'none'; text: '' }
	/** two different carriers in one order – a person must sort it out */
	| { kind: 'conflict'; text: string };

const PACKETA = /z[áa]silkovn|packeta|z-point|z-box/i;
const PICKUP = /osobn[íi] odb[ěe]r|vyzvednut[íi] na prodejn|na prodejn/i;
const GLS = /\bgls\b/i;
/** lines that are delivery-ish (the rest – payment, discount – are ignored) */
const DELIVERY_WORD = /doprav|doru[čc]en|odb[ěe]r|geis|\b(ppl|dpd|ups|dhl|fedex|wedo)\b|[čc]esk[áa] po[šs]ta|bal[íi]kovna|kur[ýy]r|intime/i;

export function carrierOfLine(text: string): Carrier | null {
	const t = text.trim();
	if (!t) return null;
	if (PACKETA.test(t)) {
		const id = Number(t.match(/-\s*(\d{1,7})\s*$/)?.[1] ?? 0);
		return { kind: 'packeta', text: t, addressId: id, home: /na adresu|domů|domu|\bHD\b/i.test(t) };
	}
	if (PICKUP.test(t)) return { kind: 'pickup', text: t };
	if (GLS.test(t)) return { kind: 'gls', text: t };
	if (DELIVERY_WORD.test(t)) return { kind: 'other', text: t };
	return null;
}

/** texts = the order's non-product lines (Doprava, payment, discount…) */
export function carrierOf(texts: string[]): Carrier {
	const found = texts.map(carrierOfLine).filter((c): c is Exclude<Carrier, { kind: 'none' }> => c !== null);
	if (!found.length) return { kind: 'none', text: '' };
	// GLS / Zásilkovna / osobní odběr decide; a vague "other" line only when nothing else is there
	const strong = found.filter((c) => c.kind !== 'other');
	const kinds = new Set(strong.map((c) => c.kind));
	if (kinds.size > 1) return { kind: 'conflict', text: strong.map((c) => c.text).join(' + ') };
	const p = strong.filter((c) => c.kind === 'packeta');
	if (p.length > 1 && new Set(p.map((c) => c.kind === 'packeta' && c.addressId)).size > 1)
		return { kind: 'conflict', text: p.map((c) => c.text).join(' + ') };
	return strong[0] ?? found[0];
}

export const carrierLabel = (c: Carrier) =>
	({
		gls: '🚚 GLS',
		packeta: c.kind === 'packeta' && c.home ? '📦 Zásilkovna na adresu' : '📦 Zásilkovna',
		pickup: '🏪 Osobní odběr',
		other: `🚛 ${c.text}`,
		none: 'bez dopravy',
		conflict: '⚠ dvě dopravy'
	})[c.kind];
