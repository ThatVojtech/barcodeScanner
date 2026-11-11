/**
 * Comgate card terminal (Nexgo N5) through the CloudPOS REST API:
 * https://apidoc.comgate.cz/en/api/rest-terminal/
 *
 * - The server sends the amount and the order number; the terminal shows it to the customer.
 * - Comgate doesn't notify us about the result: the status is polled until it leaves PENDING.
 * - Comgate accepts requests only from the IP addresses allowed in its portal. The shop's
 *   connection also has IPv6, so requests always go out over IPv4 (the address allowed there).
 * - Every payment is stored in card_payments before it is sent, so none can get lost.
 */
import http from 'node:http';
import https from 'node:https';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import { db } from './db';
import { cardPayments } from './db/schema';

const BASE = () => (env.COMGATE_API_URL || 'https://payments.comgate.cz/v2.0/').replace(/\/?$/, '/');

export const comgateEnabled = () => Boolean(env.COMGATE_TERMINAL_LOGIN && env.COMGATE_TERMINAL_SECRET);

const ERRORS: Record<number, string> = {
	1100: 'neznámá chyba',
	1107: 'tuhle částku terminál nepodporuje',
	1200: 'chyba databáze Comgate',
	1301: 'Comgate nezná terminál (zkontroluj login v .env)',
	1309: 'špatná částka',
	1310: 'neznámá měna',
	1399: 'neočekávaná odpověď databáze Comgate',
	1400: 'chybný požadavek',
	1500: 'neočekávaná chyba Comgate'
};

type Reply = { http: number; data: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

function call(method: 'GET' | 'POST' | 'DELETE', path: string, body?: object, timeoutMs = 20000): Promise<Reply> {
	if (!comgateEnabled()) return Promise.reject(new Error('Comgate není nastavený (chybí COMGATE_TERMINAL_LOGIN / SECRET v .env)'));
	const url = new URL(path, BASE());
	const auth = Buffer.from(`${env.COMGATE_TERMINAL_LOGIN}:${env.COMGATE_TERMINAL_SECRET}`).toString('base64');
	const payload = body ? JSON.stringify(body) : undefined;
	const lib = url.protocol === 'http:' ? http : https;
	return new Promise((resolve, reject) => {
		const req = lib.request(
			url,
			{
				method,
				family: 4,
				timeout: timeoutMs,
				headers: {
					Authorization: `Basic ${auth}`,
					Accept: 'application/json',
					...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
				}
			},
			(res) => {
				let raw = '';
				res.setEncoding('utf8');
				res.on('data', (c) => (raw += c));
				res.on('end', () => {
					let data: unknown = null;
					try {
						data = raw ? JSON.parse(raw) : null;
					} catch {
						data = { message: raw.slice(0, 300) };
					}
					resolve({ http: res.statusCode ?? 0, data });
				});
			}
		);
		req.on('timeout', () => req.destroy(new Error('Comgate neodpovídá (timeout)')));
		req.on('error', (e) => reject(new Error(`Spojení s Comgate selhalo: ${e.message}`)));
		if (payload) req.write(payload);
		req.end();
	});
}

function failText(r: Reply) {
	const code = Number(r.data?.code);
	if (r.http === 401 || r.http === 403)
		return `Comgate odmítl přístup (HTTP ${r.http}) – zkontroluj login/heslo v .env a povolenou IP adresu v portálu`;
	const known = ERRORS[code];
	const msg = r.data?.message ? String(r.data.message) : '';
	return `Comgate: ${known ?? `chyba ${Number.isFinite(code) ? code : 'HTTP ' + r.http}`}${msg && msg !== 'OK' ? ` (${msg})` : ''}`;
}

// ---------- terminal

export async function terminalState(): Promise<{ status: string; raw: unknown }> {
	const r = await call('GET', 'terminal.json', undefined, 10000);
	if (r.http !== 200) throw new Error(failText(r));
	return { status: String(r.data?.status ?? 'UNKNOWN'), raw: r.data };
}

/** Daily batch closing. After it, payments can only be refunded, not reversed. */
export async function terminalClosing() {
	const r = await call('POST', 'terminalClosing.json', {}, 60000);
	if (r.http === 503) throw new Error(`Uzávěrka neproběhla: ${r.data?.message ?? 'terminál nedostupný'} – zkus to za chvíli`);
	if (r.http !== 200 || Number(r.data?.code) !== 0) throw new Error(failText(r));
	return r.data as { batchNumber: number; batchData: { curr: string; creditsAmount: number; creditsCount: number; debitsAmount: number; debitsCount: number }[] };
}

// ---------- payments

export type CardPayment = typeof cardPayments.$inferSelect;

/**
 * Sends a payment to the terminal.
 * @param amountKc amount in Kč (with haléře), it is sent in haléře
 * @param refId our number (order number) – shown in the Comgate portal and daily statement as "Client ID"
 */
export async function startCardPayment(opts: {
	amountKc: number;
	refId: string;
	saleId?: number | null;
	/** picking order paid at the counter */
	orderId?: number | null;
	operatorCode?: string | null;
}) {
	const price = Math.round(opts.amountKc * 100);
	if (!(price >= 100)) throw new Error('Nejmenší platba kartou je 1 Kč');
	if (price > 100_000_000) throw new Error('Částka je moc vysoká');

	// one sale / order = at most one live payment on the terminal
	const owner = opts.saleId ? eq(cardPayments.saleId, opts.saleId) : opts.orderId ? eq(cardPayments.orderId, opts.orderId) : null;
	if (owner) {
		const [live] = await db
			.select()
			.from(cardPayments)
			.where(and(owner, inArray(cardPayments.status, ['STARTING', 'PENDING', 'PAID', 'AUTHORIZED']), eq(cardPayments.reversed, false)))
			.orderBy(desc(cardPayments.id))
			.limit(1);
		if (live) {
			const fresh = await refreshCardPayment(live.id).catch(() => live);
			if (fresh.status === 'PAID' || fresh.status === 'PENDING' || fresh.status === 'AUTHORIZED') return fresh;
			if (fresh.status === 'STARTING') {
				// Comgate never answered that send; after 3 minutes a new attempt is allowed
				if (Date.now() - fresh.createdAt.getTime() < 180_000)
					throw new Error('Předchozí odeslání na terminál ještě nedopadlo – počkej chvíli a zkontroluj terminál');
				await db
					.update(cardPayments)
					.set({ status: 'UNKNOWN', error: 'Comgate neodpověděl – ověř v portálu Comgate, jestli neproběhla', updatedAt: new Date() })
					.where(eq(cardPayments.id, fresh.id));
			}
		}
	}

	const [row] = await db
		.insert(cardPayments)
		.values({ saleId: opts.saleId ?? null, orderId: opts.orderId ?? null, refId: opts.refId.slice(0, 64), price, operatorCode: opts.operatorCode ?? null })
		.returning();
	let r: Reply;
	try {
		r = await call('POST', 'terminalPayment.json', { price, curr: 'CZK', refId: opts.refId.slice(0, 64) });
	} catch (e) {
		// no answer: we don't know whether the terminal got it – the row stays STARTING
		await db.update(cardPayments).set({ error: (e as Error).message, updatedAt: new Date() }).where(eq(cardPayments.id, row.id));
		throw e;
	}
	if (r.http !== 200 || Number(r.data?.code) !== 0 || !r.data?.transId) {
		const err = failText(r);
		await db.update(cardPayments).set({ status: 'FAILED', error: err, updatedAt: new Date() }).where(eq(cardPayments.id, row.id));
		throw new Error(err);
	}
	const [saved] = await db
		.update(cardPayments)
		.set({ transId: String(r.data.transId), status: 'PENDING', updatedAt: new Date() })
		.where(eq(cardPayments.id, row.id))
		.returning();
	return saved;
}

/** Asks Comgate for the current status and stores it */
export async function refreshCardPayment(id: number): Promise<CardPayment> {
	const [p] = await db.select().from(cardPayments).where(eq(cardPayments.id, id)).limit(1);
	if (!p) throw new Error('Platba nenalezena');
	if (!p.transId) return p;
	const r = await call('GET', `terminalPayment/transId/${encodeURIComponent(p.transId)}.json`, undefined, 10000);
	if (r.http !== 200 || Number(r.data?.code) !== 0) throw new Error(failText(r));
	const d = r.data;
	const [saved] = await db
		.update(cardPayments)
		.set({
			status: String(d.status ?? p.status),
			reversed: d.reversed === true,
			cardNumber: d.cardNumber ? String(d.cardNumber).slice(0, 32) : p.cardNumber,
			error: d.paymentErrorReason ? String(d.paymentErrorReason) : null,
			updatedAt: new Date()
		})
		.where(eq(cardPayments.id, id))
		.returning();
	return saved;
}

/** Reverses a PAID payment (only before the daily closing; after it use a refund) */
export async function reverseCardPayment(id: number) {
	const [p] = await db.select().from(cardPayments).where(eq(cardPayments.id, id)).limit(1);
	if (!p?.transId) throw new Error('Platba nenalezena');
	if (p.reversed) throw new Error('Platba už je stornovaná');
	if (p.status !== 'PAID') throw new Error(`Stornovat jde jen zaplacenou platbu (teď ${p.status})`);
	const r = await call('DELETE', `terminalPayment/transId/${encodeURIComponent(p.transId)}.json`);
	if (r.http !== 200 || Number(r.data?.code) !== 0)
		throw new Error(Number(r.data?.code) === 1400 ? 'Platbu nejde stornovat (není zaplacená, nebo už proběhla uzávěrka – pak jen vratka)' : failText(r));
	return refreshCardPayment(id).catch(() => p);
}

export async function latestCardPayments(limit = 20) {
	return db.select().from(cardPayments).orderBy(desc(cardPayments.id)).limit(limit);
}

/** Paid, not reversed card payment of a pokladna sale (null = none) */
export async function paidCardPaymentForSale(saleId: number) {
	const [p] = await db
		.select()
		.from(cardPayments)
		.where(and(eq(cardPayments.saleId, saleId), eq(cardPayments.status, 'PAID'), eq(cardPayments.reversed, false)))
		.orderBy(desc(cardPayments.id))
		.limit(1);
	return p ?? null;
}

/** A payment of this sale that may still be on the terminal or already paid */
export async function liveCardPaymentForSale(saleId: number) {
	const [p] = await db
		.select()
		.from(cardPayments)
		.where(and(eq(cardPayments.saleId, saleId), inArray(cardPayments.status, ['STARTING', 'PENDING', 'PAID', 'AUTHORIZED']), eq(cardPayments.reversed, false)))
		.orderBy(desc(cardPayments.id))
		.limit(1);
	return p ?? null;
}

/** Latest card payment of a picking order that is running or paid (null = none) */
export async function cardPaymentForOrder(orderId: number) {
	const [p] = await db
		.select()
		.from(cardPayments)
		.where(and(eq(cardPayments.orderId, orderId), inArray(cardPayments.status, ['STARTING', 'PENDING', 'PAID', 'AUTHORIZED']), eq(cardPayments.reversed, false)))
		.orderBy(desc(cardPayments.id))
		.limit(1);
	return p ?? null;
}
