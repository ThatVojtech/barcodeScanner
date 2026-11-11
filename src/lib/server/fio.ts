import { env } from '$env/dynamic/private';

/** One bank movement from the Fio API (fields may be null) */
export type FioTx = {
	id: string;
	date: string; // YYYY-MM-DD
	amount: number; // + incoming, - outgoing
	currency: string;
	counterAccount: string | null;
	bankCode: string | null;
	counterName: string | null;
	vs: string | null;
	ks: string | null;
	ss: string | null;
	userIdent: string | null;
	message: string | null;
	comment: string | null;
	type: string | null;
};

export type FioResult = { transactions: FioTx[]; fetchedAt: Date | null; error: string | null };

const DAYS = 30;
const MIN_INTERVAL = 31_000; // Fio: 1 request / 30 s per token

// Kept on globalThis so dev-server reloads don't reset the rate limit
type Cache = { txs: FioTx[]; fetchedAt: Date | null; error: string | null; lastAttempt: number; inflight: Promise<void> | null };
const g = globalThis as unknown as { __wmsFio?: Cache };
const cache: Cache = (g.__wmsFio ??= { txs: [], fetchedAt: null, error: null, lastAttempt: 0, inflight: null });

/** YYYY-MM-DD in Prague time */
export const pragueDate = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague' }).format(d);

type Col = { value?: unknown } | null | undefined;
const str = (c: Col) => (c?.value == null || c.value === '' ? null : String(c.value).trim());
const num = (c: Col) => {
	const n = Number(c?.value);
	return Number.isFinite(n) ? n : 0;
};

function parse(json: unknown): FioTx[] {
	const list = (json as { accountStatement?: { transactionList?: { transaction?: unknown } } })?.accountStatement
		?.transactionList?.transaction;
	if (!Array.isArray(list)) return [];
	return list.map((t: Record<string, Col>) => ({
		id: str(t.column22) ?? str(t.column17) ?? '',
		date: (str(t.column0) ?? '').slice(0, 10),
		amount: num(t.column1),
		currency: str(t.column14) ?? 'CZK',
		counterAccount: str(t.column2),
		bankCode: str(t.column3),
		counterName: str(t.column10),
		vs: str(t.column5),
		ks: str(t.column4),
		ss: str(t.column6),
		userIdent: str(t.column7),
		message: str(t.column16),
		comment: str(t.column25),
		type: str(t.column8)
	}));
}

async function refresh() {
	const token = env.FIO_TOKEN;
	if (!token) {
		cache.error = 'FIO_TOKEN není nastaven';
		return;
	}
	const now = new Date();
	const from = pragueDate(new Date(now.getTime() - DAYS * 864e5));
	const url = `https://fioapi.fio.cz/v1/rest/periods/${token}/${from}/${pragueDate(now)}/transactions.json`;
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
		if (res.status === 409) {
			// rate limit hit (maybe another client) - keep the stale data
			cache.error = cache.fetchedAt ? null : 'Fio: příliš častý dotaz, zkusím za chvíli';
			return;
		}
		if (!res.ok) {
			cache.error = `Fio API chyba ${res.status}`;
			return;
		}
		const txs = parse(await res.json());
		txs.sort((a, b) => (a.date === b.date ? Number(b.id) - Number(a.id) : b.date.localeCompare(a.date)));
		cache.txs = txs;
		cache.fetchedAt = new Date();
		cache.error = null;
	} catch (e) {
		// never include the URL (it contains the token)
		cache.error = 'Fio nedostupné: ' + ((e as Error).name === 'TimeoutError' ? 'timeout' : 'chyba spojení');
	}
}

/** Last 30 days of movements, newest first; hits Fio at most once per 31 s (shared cache) */
/** Milliseconds until Fio allows the next request (0 = now) */
export const fioWaitMs = () => Math.max(0, cache.lastAttempt + MIN_INTERVAL - Date.now());

export async function recentTransactions(): Promise<FioResult> {
	if (!cache.inflight && Date.now() - cache.lastAttempt >= MIN_INTERVAL) {
		cache.lastAttempt = Date.now();
		cache.inflight = refresh().finally(() => (cache.inflight = null));
	}
	if (cache.inflight) await cache.inflight;
	return { transactions: cache.txs, fetchedAt: cache.fetchedAt, error: cache.error };
}

const normVs = (v: string | null) => (v ?? '').replace(/^0+/, '');

/** Incoming CZK payment with this VS and amount (±0.01), booked on/after `since` */
export async function findPayment(vs: string, amount: number, since: Date) {
	const { transactions } = await recentTransactions();
	const day = pragueDate(since);
	const want = normVs(vs);
	return (
		transactions.find(
			(t) =>
				t.amount > 0 &&
				t.currency === 'CZK' &&
				normVs(t.vs) === want &&
				Math.abs(t.amount - amount) < 0.01 &&
				t.date >= day
		) ?? null
	);
}
