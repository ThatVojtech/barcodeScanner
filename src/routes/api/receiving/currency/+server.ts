import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { partners } from '$lib/server/db/schema';
import { cnbRates } from '$lib/server/cnb';

/**
 * For the "Dokončit příjemku" dialog: ČNB rates of today and what was chosen for this supplier last time.
 * Without a previous choice, a supplier whose DIČ isn't Czech is guessed as foreign.
 */
export const GET = async ({ url }) => {
	const name = (url.searchParams.get('partner') ?? '').trim();
	const [p] = name ? await db.select().from(partners).where(eq(partners.name, name)).limit(1) : [];
	const dic = (p?.dic ?? '').trim().toUpperCase();
	const guessForeign = Boolean(dic) && !dic.startsWith('CZ');
	const cnb = await cnbRates();
	return json({
		date: cnb.date,
		stale: cnb.stale,
		rates: cnb.rates,
		last: {
			foreignSupplier: p?.foreignSupplier ?? (guessForeign ? true : null),
			currency: p?.lastCurrency ?? (guessForeign ? 'EUR' : null),
			noVat: p?.lastNoVat ?? null
		}
	});
};
