import type { PayKind } from '$lib/payState';
import type { IconName } from './Icon.svelte';

/** How the payment state (payState) looks in the new UI: colour = meaning, solid = stop / check before packing. Labels stay in payState. */
export const PAY_UI: Record<PayKind, { tone: 'ok' | 'info' | 'danger' | 'warn'; icon: IconName; solid: boolean }> = {
	paid: { tone: 'ok', icon: 'check', solid: false },
	cod: { tone: 'ok', icon: 'check', solid: false },
	cash: { tone: 'ok', icon: 'store', solid: false },
	invoice: { tone: 'info', icon: 'doc', solid: false },
	unpaid: { tone: 'danger', icon: 'ban', solid: true },
	unknown: { tone: 'warn', icon: 'warn', solid: true }
};
