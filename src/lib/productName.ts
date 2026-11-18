/**
 * Product names from Pohoda / the e-shop: "Kevin Levrone Gold Whey - 2000 g – Příchuť:Vanilla".
 * The variant (flavour, size…) is after the last " – "; shown big so flavours of one product differ at a glance.
 */
export function splitName(name: string): { base: string; variant: string } {
	const i = name.lastIndexOf(' – ');
	if (i <= 0) return { base: name, variant: '' };
	const variant = name
		.slice(i + 3)
		.trim()
		.replace(/^([^:]{1,20}):\s*/, '$1: ');
	return { base: name.slice(0, i).trim(), variant };
}
