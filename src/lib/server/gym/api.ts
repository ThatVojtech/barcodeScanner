/**
 * Gym backend (C# "Card Reader API", GYM_API_URL) with the service account GYM_ADMIN_USERNAME/PASSWORD.
 * Read-only use: is the card active, who is it, entries, passes, turnstile history.
 * Taken over from the gym-scanner test app.
 */
import { env } from '$env/dynamic/private';

export const gymEnabled = () =>
	env.GYM_ENABLED !== '0' && Boolean(env.GYM_ADMIN_USERNAME && env.GYM_ADMIN_PASSWORD && env.GYM_KIOSK_SECRET);

const apiBase = () => (env.GYM_API_URL || 'https://gym.pindej.cz/api').replace(/\/$/, '');

let cookie = '';
let loginPromise: Promise<string> | null = null;

async function login(): Promise<string> {
	const res = await fetch(`${apiBase()}/auth/login`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
		body: JSON.stringify({ username: env.GYM_ADMIN_USERNAME, password: env.GYM_ADMIN_PASSWORD }),
		signal: AbortSignal.timeout(20_000)
	});
	if (!res.ok) throw new Error(`Přihlášení do systému fitka selhalo (${res.status})`);
	cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
	return cookie;
}

async function ensureSession(force = false) {
	if (cookie && !force) return cookie;
	loginPromise ??= login().finally(() => (loginPromise = null));
	return loginPromise;
}

/** Authenticated request to the gym backend; re-logs in once on 401 */
export async function gymFetch(path: string, init: RequestInit = {}) {
	const url = `${apiBase()}/${path.replace(/^\//, '')}`;
	const go = async (c: string) =>
		fetch(url, { ...init, headers: { Accept: 'application/json', ...(init.headers || {}), cookie: c }, signal: init.signal ?? AbortSignal.timeout(20_000) });
	let res = await go(await ensureSession());
	if (res.status === 401) res = await go(await ensureSession(true));
	return res;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function checkActive(hex: string) {
	const res = await gymFetch(`Membership/checkactive/${encodeURIComponent(hex)}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: '""'
	});
	const body: any = await res.json().catch(() => null);
	if (!res.ok) return { active: false, customerId: undefined as number | undefined, validTo: undefined as string | undefined, source: undefined as string | undefined };
	return { active: true, customerId: body?.membership?.customerId as number | undefined, validTo: body?.membership?.validTo as string | undefined, source: body?.membership?.source as string | undefined };
}

export type GymCustomer = { id: number; firstName: string; lastName: string; email?: string; phoneNumber?: string; isStudent?: boolean };

export async function getCustomer(id: number): Promise<GymCustomer | null> {
	const res = await gymFetch(`Customer/get/${id}`);
	return res.ok ? ((await res.json()) as GymCustomer) : null;
}

export async function getAccessSummary(customerId: number) {
	const res = await gymFetch(`Membership/access-summary/${customerId}`);
	if (!res.ok) return null;
	const s: any = await res.json().catch(() => null);
	if (!s) return null;
	return {
		hasActiveMembership: !!s.hasActiveMembership,
		membershipValidTo: (s.membershipValidTo ?? null) as string | null, // dd/MM/yyyy
		activeEntryPasses: Number(s.activeEntryPasses ?? 0),
		remainingEntries: Number(s.remainingEntries ?? 0)
	};
}

export type EntryPass = { id: number; totalEntries: number; remainingEntries: number; purchasedAt: string; isActive: boolean };

export async function getEntryPasses(customerId: number): Promise<EntryPass[]> {
	const res = await gymFetch(`EntryPass/customer/${customerId}?pageNumber=1&pageSize=20`);
	if (!res.ok) return [];
	const body: any = await res.json().catch(() => []);
	return Array.isArray(body) ? body : (body?.items ?? []);
}

/** Last turnstile events of one card (the backend can't filter by card: newest 500, filtered here) */
export async function getRecentEntries(cardHex: string, limit = 5) {
	const res = await gymFetch('AccessLog/getall?pageNumber=1&pageSize=500');
	if (!res.ok) return [];
	const body: any = await res.json().catch(() => []);
	const rows: { eventDateTime: string; cardNumber: string; isSuccessful: boolean; reason: string | null }[] = Array.isArray(body) ? body : (body?.items ?? []);
	return rows
		.filter((r) => String(r.cardNumber).toLowerCase() === cardHex)
		.sort((a, b) => b.eventDateTime.localeCompare(a.eventDateTime))
		.slice(0, limit);
}

/** Is the card registered to anyone at all (the list has no owners), cached 60 s */
let cardsCache: { at: number; set: Set<string> } | null = null;
export async function isKnownCard(hex: string) {
	if (!cardsCache || Date.now() - cardsCache.at > 60_000) {
		const res = await gymFetch('Membership/getallcards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '""' });
		const rows: unknown = res.ok ? await res.json().catch(() => []) : [];
		cardsCache = { at: Date.now(), set: new Set((Array.isArray(rows) ? rows : []).map((r) => String(r).toLowerCase())) };
	}
	return cardsCache.set.has(hex);
}

export async function fetchAllCustomers(): Promise<GymCustomer[]> {
	const res = await gymFetch('Customer/getall?pageNumber=1&pageSize=5000', { signal: AbortSignal.timeout(60_000) });
	if (!res.ok) throw new Error(`Customer/getall ${res.status}`);
	const body: any = await res.json();
	return Array.isArray(body) ? body : (body?.items ?? body?.data ?? []);
}

export async function cardOfCustomer(customerId: number): Promise<string | null> {
	const res = await gymFetch(`Membership/getmembership/customerid/${customerId}`);
	if (!res.ok) return null;
	const m: any = await res.json().catch(() => null);
	const card = String(m?.cardNumber ?? '').toLowerCase();
	return /^[0-9a-f]{8}$/.test(card) ? card : null;
}
