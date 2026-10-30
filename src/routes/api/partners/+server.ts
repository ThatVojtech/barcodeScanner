import { json } from '@sveltejs/kit';
import { ilike, asc } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { partners } from '$lib/server/db/schema';

// Partners are filled by the Pohoda stock sync (producers) and the order sync (customers).
export const GET = async ({ url }) => {
	const q = (url.searchParams.get('q') ?? '').trim();
	if (!q) {
		return json(await db.select().from(partners).orderBy(asc(partners.name)).limit(60));
	}
	return json(
		await db
			.select()
			.from(partners)
			.where(ilike(partners.name, `%${q}%`))
			.orderBy(asc(partners.name))
			.limit(40)
	);
};
