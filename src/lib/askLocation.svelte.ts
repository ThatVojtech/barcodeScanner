/**
 * "Kde je zboží?" – after a product without a position is scanned anywhere (picking, info, příjemka),
 * the position window opens over the page (rendered once in +layout.svelte). It can be skipped;
 * a skipped product isn't asked again for 20 s, so scanning several pieces in a row doesn't block.
 * Turned on/off in the admin (default on).
 */
type Product = { id: number; code: string; name: string };
type Placement = { location: string; unit: 'kus' | 'krabice' };

export const ask = $state<{ value: { product: Product; unit: 'kus' | 'krabice'; onchange?: (p: Placement[]) => void } | null }>({ value: null });

let enabled: boolean | null = null;
let enabledAt = 0;
const snoozed = new Map<number, number>();

async function isOn() {
	if (enabled === null || Date.now() - enabledAt > 60_000) {
		try {
			enabled = Boolean((await (await fetch('/api/locations/settings')).json()).ask);
		} catch {
			enabled ??= false;
		}
		enabledAt = Date.now();
	}
	return enabled;
}

/** Call after a successful product scan. known = positions the page already has (skips a request) */
export async function askIfNoLocation(product: Product, multiplier = 1, opts: { known?: Placement[]; onchange?: (p: Placement[]) => void } = {}) {
	if (ask.value || !(await isOn())) return;
	if (Date.now() - (snoozed.get(product.id) ?? 0) < 20_000) return;
	let have = opts.known;
	if (!have) {
		try {
			have = (await (await fetch(`/api/locations/product/${product.id}`)).json()).items;
		} catch {
			return;
		}
	}
	if (have && have.length) return;
	ask.value = { product, unit: multiplier > 1 ? 'krabice' : 'kus', onchange: opts.onchange };
}

export function closeAsk() {
	if (ask.value) snoozed.set(ask.value.product.id, Date.now());
	ask.value = null;
}
