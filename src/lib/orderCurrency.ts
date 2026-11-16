/**
 * Currency of the výdejka for an order: an order that is in EUR in Pohoda (Slovak e-shop) → EUR,
 * a parcel going to Slovakia → EUR (prices converted at the ČNB rate of the day), else CZK.
 * The picker can still switch it when finishing the order.
 */
export type DocCurrency = 'CZK' | 'EUR';

export function suggestCurrency(o: { currency?: string | null; country?: string | null }): { currency: DocCurrency; why: string } {
	if (o.currency === 'EUR') return { currency: 'EUR', why: 'objednávka je v Pohodě v eurech' };
	if ((o.country ?? '').toUpperCase() === 'SK') return { currency: 'EUR', why: 'doručení na Slovensko' };
	return { currency: 'CZK', why: o.currency && o.currency !== 'CZK' ? `objednávka je v ${o.currency} – výdejka jen v CZK/EUR` : 'česká objednávka' };
}
