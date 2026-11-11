/**
 * gymhouse kiosk API (gym.fithouse.cz/api/kiosk/*, header x-kiosk-secret): tariffs, orders, QR payments,
 * cash. gymhouse owns the orders and pairs the transfers on the gym's own Fio account
 * (not the shop's account the pokladna uses).
 */
import { env } from '$env/dynamic/private';

const base = () => (env.GYMHOUSE_URL || 'https://gym.fithouse.cz').replace(/\/$/, '');

export class GymhouseError extends Error {
	constructor(message: string, public status: number) {
		super(message);
	}
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
	const res = await fetch(`${base()}/api/kiosk/${path.replace(/^\//, '')}`, {
		...init,
		headers: { Accept: 'application/json', 'x-kiosk-secret': env.GYM_KIOSK_SECRET ?? '', ...(init.headers || {}) },
		signal: init.signal ?? AbortSignal.timeout(20_000)
	});
	const body: any = await res.json().catch(() => ({}));
	if (!res.ok || body?.success === false) throw new GymhouseError(body?.error ?? `gym web ${res.status}`, res.status === 200 ? 502 : res.status);
	return body as T;
}

export type Tariff = { id: string; name: string; priceReal: number; priceStudent: number; kind: 'entries' | 'membership' | 'other' };

let tariffCache: { at: number; tariffs: Tariff[] } | null = null;
export async function getTariffs() {
	if (tariffCache && Date.now() - tariffCache.at < 5 * 60_000) return tariffCache.tariffs;
	const r = await call<{ tariffs: Tariff[] }>('tariffs');
	tariffCache = { at: Date.now(), tariffs: r.tariffs };
	return r.tariffs;
}

export type GymOrder = { vs: string; amount: number; product: string; productId: string; spayd: string; message: string; qrCode: string };
export type GymOrderStatus = {
	vs: string;
	customerId: number;
	product: string;
	expectedAmount: number;
	paidAmount: number;
	status: 'PENDING' | 'PARTIALLY_PAID' | 'PAID' | 'CANCELLED';
	createdAt: string;
	updatedAt: string;
};

export const createOrder = (customerId: number, productId: string, isStudent: boolean) =>
	call<{ order: GymOrder }>('orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customerId, productId, isStudent }) });

/** sync = ask gymhouse to pull fresh payments from Fio first; qr = include the QR again */
export function getOrder(vs: string, opts: { sync?: boolean; qr?: boolean } = {}) {
	const q = new URLSearchParams();
	if (opts.sync) q.set('sync', '1');
	if (opts.qr) q.set('qr', '1');
	return call<{ order: GymOrderStatus; qr: { spayd: string; qrCode: string; message: string } | null; synced: any }>(`orders/${encodeURIComponent(vs)}?${q}`, {
		signal: AbortSignal.timeout(opts.sync ? 40_000 : 20_000)
	});
}

export const payCash = (vs: string, operator: string) =>
	call<{ order: GymOrderStatus }>(`orders/${encodeURIComponent(vs)}/cash`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ operator }),
		signal: AbortSignal.timeout(40_000)
	});

export const getCustomerOrders = (customerId: number) => call<{ open: GymOrderStatus[]; orders: GymOrderStatus[] }>(`customers/${customerId}/orders`);
