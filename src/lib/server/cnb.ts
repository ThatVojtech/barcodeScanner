/**
 * Daily exchange rates of the Czech National Bank (ČNB), used to prefill the rate of a foreign příjemka.
 * Fetched at most once an hour; when ČNB can't be reached, the last rates fetched are used.
 */
export type CnbRate = { code: string; name: string; amount: number; rate: number };

const URL = 'https://www.cnb.cz/cs/financni-trhy/devizovy-trh/kurzy-devizoveho-trhu/kurzy-devizoveho-trhu/denni_kurz.txt';
let cache: { at: number; date: string; rates: CnbRate[] } | null = null;

export function parseCnb(text: string) {
	const lines = text.trim().split(/\r?\n/);
	const date = lines[0]?.split(' ')[0] ?? '';
	const rates: CnbRate[] = [];
	for (const line of lines.slice(2)) {
		const [, name, amount, code, rate] = line.split('|');
		const r = Number(String(rate ?? '').replace(',', '.'));
		const a = Number(amount);
		if (code && r > 0 && a > 0) rates.push({ code: code.trim(), name: name.trim(), amount: a, rate: r });
	}
	return { date, rates };
}

export async function cnbRates(): Promise<{ date: string; rates: CnbRate[]; stale: boolean }> {
	if (cache && Date.now() - cache.at < 3600_000) return { date: cache.date, rates: cache.rates, stale: false };
	try {
		const res = await fetch(URL, { signal: AbortSignal.timeout(8000) });
		if (!res.ok) throw new Error(`ČNB ${res.status}`);
		const parsed = parseCnb(await res.text());
		if (!parsed.rates.length) throw new Error('ČNB: prázdný kurzovní lístek');
		cache = { at: Date.now(), ...parsed };
		return { ...parsed, stale: false };
	} catch (e) {
		console.warn('[cnb]', (e as Error).message);
		return cache ? { date: cache.date, rates: cache.rates, stale: true } : { date: '', rates: [], stale: true };
	}
}
