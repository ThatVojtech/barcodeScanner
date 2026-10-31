import { json } from '@sveltejs/kit';
import { desc, like } from 'drizzle-orm';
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

	// Retry on a VS clash (two tills at once)
	let vs = '';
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
