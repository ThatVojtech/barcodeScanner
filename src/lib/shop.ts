/** Which e-shop an order came from – by its number: fit-house (retail) 8 digits, fitprosport (B2B) 6 digits */
export type Shop = 'fithouse' | 'fitprosport';
export function shopOf(orderNumber: string | null | undefined): Shop | null {
	const n = String(orderNumber ?? '').trim();
	if (/^\d{8}$/.test(n)) return 'fithouse';
	if (/^\d{6}$/.test(n)) return 'fitprosport';
	return null;
}
