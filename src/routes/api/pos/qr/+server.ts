import { json } from '@sveltejs/kit';
import { desc, eq, like } from 'drizzle-orm';
import QRCode from 'qrcode';
import { env } from '$env/dynamic/private';
import { db } from '$lib/server/db';
import { posPayments } from '$lib/server/db/schema';
import { pragueDate } from '$lib/server/fio';

const MSG = 'FIT PRO SPORT POKLADNA';

/** Next VS for today: '9' + YYMMDD + 3-digit counter (Prague date) */
async function nextVs() {
	const prefix = '9' + pragueDate(new Date()).slice(2).replaceAll('-', '');
	const [last] = await db
		.select({ vs: posPayments.vs })
		.from(posPayments)
		.where(like(posPayments.vs, `${prefix}%`))
		.orderBy(desc(posPayments.vs))
		.limit(1);
	const n = last ? Number(last.vs.slice(prefix.length)) + 1 : 1;
	if (n > 999) throw new Error('Vyčerpán denní počet QR plateb');
	return prefix + String(n).padStart(3, '0');
}

export const POST = async ({ request, locals }) => {
	const body = await request.json().catch(() => ({}));
	const amount = Math.round(Number(body?.amount) * 100) / 100;
	if (!Number.isFinite(amount) || amount <= 0 || amount > 9_999_999) {
		return json({ ok: false, error: 'Neplatná částka' }, { status: 400 });
	}
	const iban = (env.FIO_IBAN ?? '').replace(/\s/g, '');
	if (!iban) return json({ ok: false, error: 'FIO_IBAN není nastaven' }, { status: 500 });

	// VS = Pohoda order number when the order exists (preferred), else a generated one
	let vs = String(body?.vs ?? '').replace(/\D/g, '').slice(-10);
	if (vs) {
		const [existing] = await db.select().from(posPayments).where(eq(posPayments.vs, vs)).limit(1);
		if (!existing) {
			await db.insert(posPayments).values({ vs, amount, operatorCode: locals.operator?.code ?? null });
		} else if (existing.status !== 'paid' && existing.status !== 'manual') {
			await db
				.update(posPayments)
				.set({ amount, status: 'waiting', createdAt: new Date() })
				.where(eq(posPayments.id, existing.id));
		}
	}
	// Retry on a VS clash (two tills at once)
	for (let i = 0; i < 5 && !vs; i++) {
		try {
			const candidate = await nextVs();
			await db.insert(posPayments).values({ vs: candidate, amount, operatorCode: locals.operator?.code ?? null });
			vs = candidate;
		} catch (e) {
			if (i === 4 || (e as Error).message.startsWith('Vyčerpán')) {
				return json({ ok: false, error: (e as Error).message }, { status: 500 });
			}
		}
	}

	const spd = `SPD*1.0*ACC:${iban}*AM:${amount.toFixed(2)}*CC:CZK*X-VS:${vs}*MSG:${MSG}`;
	const qrSvg = await QRCode.toString(spd, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });
	return json({ ok: true, vs, amount, spd, qrSvg });
};
