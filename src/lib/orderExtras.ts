/** Non-product order lines (Doprava, payment, discount) as the scanner shows them */
export type ExtraLine = { id: number; text: string; qty: number; price: number };

const PAYMENT = /převod|dobírk|dobirk|hotov|kart|platb|comgate|gopay|paypal|zálohov|qr/i;
const DISCOUNT = /sleva|kupón|kupon|voucher|dárkov/i;

export function extraKind(l: ExtraLine): 'payment' | 'discount' | 'delivery' {
	if (PAYMENT.test(l.text)) return 'payment';
	if (DISCOUNT.test(l.text) || l.price < 0) return 'discount';
	return 'delivery';
}

export const extraIcon = (l: ExtraLine) => ({ payment: '💳', discount: '🏷', delivery: '🚚' })[extraKind(l)];

export const extraPrice = (l: ExtraLine) => (l.price ? ` · ${Math.round(l.price * l.qty * 100) / 100} Kč` : '');

/** The delivery line(s), e.g. "GLS" */
export const deliveryOf = (lines: ExtraLine[] | null | undefined) =>
	(lines ?? []).filter((l) => extraKind(l) === 'delivery');
