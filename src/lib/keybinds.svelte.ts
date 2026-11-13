import { browser } from '$app/environment';

export type PosAction =
	| 'tier_moc'
	| 'tier_silver'
	| 'tier_gold'
	| 'tier_plat'
	| 'tier_nakup'
	| 'qty_edit'
	| 'qty_inc'
	| 'qty_dec'
	| 'item_menu'
	| 'pay_cash'
	| 'pay_qr'
	| 'search_focus';

export const POS_ACTIONS: { id: PosAction; label: string; defaultKey: string }[] = [
	{ id: 'tier_moc', label: 'Hladina MoC (výchozí)', defaultKey: '1' },
	{ id: 'tier_silver', label: 'Hladina Silver', defaultKey: '2' },
	{ id: 'tier_gold', label: 'Hladina Gold', defaultKey: '3' },
	{ id: 'tier_plat', label: 'Hladina Platinum', defaultKey: '4' },
	{ id: 'tier_nakup', label: 'Nákupka + přirážka (sobě / fitko)', defaultKey: '9' },
	{ id: 'qty_edit', label: 'Zadat množství položky', defaultKey: '*' },
	{ id: 'qty_inc', label: 'Množství +1 ks', defaultKey: '6' },
	{ id: 'qty_dec', label: 'Množství −1 ks', defaultKey: '7' },
	{ id: 'item_menu', label: 'Detail / Individuální cena (⋯)', defaultKey: '5' },
	{ id: 'pay_cash', label: 'Platba Hotově', defaultKey: '8' },
	{ id: 'pay_qr', label: 'Platba QR / Karta', defaultKey: '' },
	{ id: 'search_focus', label: 'Hledat produkt ručně', defaultKey: '#' }
];

const STORAGE_KEY = 'wms_pos_keybinds_v1';

function defaultMap(): Record<PosAction, string> {
	return Object.fromEntries(POS_ACTIONS.map((a) => [a.id, a.defaultKey])) as Record<PosAction, string>;
}

function loadMap(): Record<PosAction, string> {
	if (!browser) return defaultMap();
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return defaultMap();
		const saved = JSON.parse(raw);
		// key 9 moved from "Platba QR" (same as 8) to the new "Nákupka" level
		if (!('tier_nakup' in saved)) {
			if (saved.pay_qr === '9') saved.pay_qr = '';
			saved.tier_nakup = Object.values(saved).includes('9') ? '' : '9';
		}
		return { ...defaultMap(), ...saved };
	} catch {
		return defaultMap();
	}
}

export const posKeybinds = $state<{ map: Record<PosAction, string> }>({
	map: loadMap()
});

export function setPosKeybind(action: PosAction, key: string) {
	// Remove key from any other action first so there are no conflicts
	for (const k of Object.keys(posKeybinds.map) as PosAction[]) {
		if (posKeybinds.map[k] === key) posKeybinds.map[k] = '';
	}
	posKeybinds.map[action] = key;
	if (browser) localStorage.setItem(STORAGE_KEY, JSON.stringify(posKeybinds.map));
}

export function resetPosKeybinds() {
	posKeybinds.map = defaultMap();
	if (browser) localStorage.setItem(STORAGE_KEY, JSON.stringify(posKeybinds.map));
}

export function matchPosAction(key: string): PosAction | null {
	for (const [action, boundKey] of Object.entries(posKeybinds.map) as [PosAction, string][]) {
		if (boundKey && boundKey.toLowerCase() === key.toLowerCase()) return action;
	}
	return null;
}
