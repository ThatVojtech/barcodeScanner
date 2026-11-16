/**
 * Orders are pulled from Pohoda by themselves (read only): every ORDERS_SYNC_MINUTES (default 5)
 * during the working day, so a picker doesn't have to tap "Obnovit". The button stays – both share
 * one run, so they never pull at the same time.
 */
import { env } from '$env/dynamic/private';
import { checkPohodaStatus, syncOpenOrdersFromPohoda } from './pohoda';

type Stats = Awaited<ReturnType<typeof syncOpenOrdersFromPohoda>>;
export type OrderSyncInfo = { at: string; ok: boolean; auto: boolean; error?: string; imported?: number; newOrders?: number };

const g = globalThis as unknown as { __wmsOrderSync?: { running: Promise<Stats> | null; last: OrderSyncInfo | null; timer?: ReturnType<typeof setInterval> } };
const st = (g.__wmsOrderSync ??= { running: null, last: null });

export const lastOrderSync = () => st.last;
export const orderSyncMinutes = () => Math.max(1, Number(env.ORDERS_SYNC_MINUTES) || 5);

/** pulls the open orders now; a pull already running is joined instead of starting another */
export function syncOrdersNow(auto = false): Promise<Stats> {
	st.running ??= syncOpenOrdersFromPohoda()
		.then((r) => {
			st.last = { at: new Date().toISOString(), ok: true, auto, imported: r.imported, newOrders: r.importedOrders.length };
			return r;
		})
		.catch((e) => {
			st.last = { at: new Date().toISOString(), ok: false, auto, error: (e as Error).message };
			throw e;
		})
		.finally(() => {
			st.running = null;
		});
	return st.running;
}

const pragueHour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Prague', hour: '2-digit', hour12: false }).format(new Date()));

export function startOrderSyncSchedule() {
	if (st.timer || env.ORDERS_SYNC_MINUTES === '0') return;
	const tick = async () => {
		try {
			const h = pragueHour();
			if (h < 6 || h >= 21) return; // nobody picks at night
			if (st.running) return;
			// just pulled (by hand or by the timer) – skip this round
			if (st.last && Date.now() - Date.parse(st.last.at) < (orderSyncMinutes() - 0.5) * 60e3) return;
			if (!(await checkPohodaStatus())) return;
			const r = await syncOrdersNow(true);
			if (r.importedOrders.length) console.log('[orders] auto:', r.importedOrders.length, 'new');
		} catch (e) {
			console.warn('[orders] auto sync failed:', (e as Error).message);
		}
	};
	setTimeout(tick, 60e3);
	st.timer = setInterval(tick, 60e3);
}
