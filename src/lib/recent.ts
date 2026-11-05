/** Products recently scanned or picked on this scanner (newest first), for the "Naposledy" list */
const KEY = 'wms_recent_products_v1';
const MAX = 15;

export function recentCodes(): string[] {
	try {
		const v = JSON.parse(localStorage.getItem(KEY) || '[]');
		return Array.isArray(v) ? v.filter((c) => typeof c === 'string') : [];
	} catch {
		return [];
	}
}

export function rememberRecent(code: string) {
	if (!code) return;
	try {
		const list = [code, ...recentCodes().filter((c) => c !== code)].slice(0, MAX);
		localStorage.setItem(KEY, JSON.stringify(list));
	} catch {}
}
