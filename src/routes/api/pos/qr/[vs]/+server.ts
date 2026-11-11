import { json } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { posPayments } from '$lib/server/db/schema';
import { findPayment, fioWaitMs, recentTransactions } from '$lib/server/fio';
import { logActivity } from '$lib/server/auth';

const CHECK_MINUTES = 20;
const FIRST_CHECK_AFTER_MS = 15_000;

const load = (vs: string) => db.select().from(posPayments).where(eq(posPayments.vs, vs)).limit(1).then((r) => r[0]);

/** Payment status; while waiting, looks for the transfer in the (cached) Fio movements */
/** ?now=1 = the cashier tapped "Zkontrolovat teď": skip the initial 15 s wait */
export const GET = async ({ params, url }) => {
	const p = await load(params.vs);
	if (!p) return json({ ok: false, error: 'Platba nenalezena' }, { status: 404 });

	const expired = p.status === 'waiting' && Date.now() - p.createdAt.getTime() > CHECK_MINUTES * 60e3;
	let status = p.status;
	let bankError: string | null = null;
	let checkedAt: Date | null = null;

	// Fio allows one request per 30 s – do not spend it before the customer can have paid
	const tooEarly = url.searchParams.get('now') !== '1' && Date.now() - p.createdAt.getTime() < FIRST_CHECK_AFTER_MS;

	if (p.status === 'waiting' && !expired && !tooEarly) {
		const tx = await findPayment(p.vs, p.amount, p.createdAt);
		const r = await recentTransactions(); // cached, no extra Fio call
		bankError = r.error;
		checkedAt = r.fetchedAt;
		if (tx) {
			await db
				.update(posPayments)
				.set({ status: 'paid', fioTxId: tx.id || null, paidAt: new Date() })
				.where(and(eq(posPayments.id, p.id), eq(posPayments.status, 'waiting')));
			status = 'paid';
		}
	}
	// seconds until Fio allows the next check (its limit: 1 request / 30 s)
	const nextCheckIn = Math.ceil(fioWaitMs() / 1000);
	return json({ ok: true, vs: p.vs, amount: p.amount, status, expired, bankError, checkedAt, nextCheckIn });
};

/** {action:'cancel'} or {action:'manual'} (cashier confirms the payment by hand) */
export const POST = async ({ params, request, locals }) => {
	const p = await load(params.vs);
	if (!p) return json({ ok: false, error: 'Platba nenalezena' }, { status: 404 });
	const { action } = await request.json().catch(() => ({}));

	if (action === 'cancel') {
		if (p.status !== 'waiting') return json({ ok: true, status: p.status });
		await db.update(posPayments).set({ status: 'cancelled' }).where(eq(posPayments.id, p.id));
		await logActivity(locals.operator, 'pos_qr_cancel', p.vs, { amount: p.amount });
		return json({ ok: true, status: 'cancelled' });
	}
	if (action === 'manual') {
		if (p.status === 'paid' || p.status === 'manual') return json({ ok: true, status: p.status });
		await db.update(posPayments).set({ status: 'manual', paidAt: new Date() }).where(eq(posPayments.id, p.id));
		await logActivity(locals.operator, 'pos_qr_manual', p.vs, { amount: p.amount, was: p.status });
		return json({ ok: true, status: 'manual' });
	}
	return json({ ok: false, error: 'Neznámá akce' }, { status: 400 });
};
