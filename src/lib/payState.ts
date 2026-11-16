/**
 * Can the order be packed? From the payment type and "platba=ANO/NE" that Shoptet writes into the
 * order in Pohoda (kept up to date by the automatic pull – also while the order is being picked).
 *   paid / cash on delivery / cash at the shop → ready;  B2B by bank transfer → invoice, ready;
 *   B2C transfer or online card not paid yet → NOT ready.
 */
export type PayKind = 'paid' | 'cod' | 'cash' | 'invoice' | 'unpaid' | 'unknown';

export function payState(o: { isPaid: boolean | null; paymentType: string | null; isB2b: boolean }) {
	const t = (o.paymentType ?? '').toLowerCase();
	const cod = /dob[ií]rk/.test(t);
	const cash = /hotov|prodejn|p[řr]i p[řr]evzet/.test(t);
	let kind: PayKind;
	if (o.isPaid === true) kind = 'paid';
	else if (cod) kind = 'cod';
	else if (cash) kind = 'cash';
	else if (o.isB2b) kind = 'invoice';
	else if (o.isPaid === false) kind = 'unpaid';
	else kind = 'unknown';
	return { kind, ready: kind !== 'unpaid' && kind !== 'unknown', ...PAY[kind] };
}

export const PAY: Record<PayKind, { icon: string; label: string; tone: string }> = {
	paid: { icon: '✅', label: 'Zaplaceno – balit', tone: 'bg-emerald-600 text-white' },
	cod: { icon: '💵', label: 'Dobírka – balit', tone: 'bg-emerald-600 text-white' },
	cash: { icon: '🏪', label: 'Platí na prodejně', tone: 'bg-teal-700 text-white' },
	invoice: { icon: '🧾', label: 'B2B na fakturu', tone: 'bg-blue-800 text-blue-100' },
	unpaid: { icon: '⛔', label: 'NEZAPLACENO – nebalit', tone: 'bg-red-600 text-white' },
	unknown: { icon: '❓', label: 'Platba neověřená', tone: 'bg-amber-600 text-black' }
};
