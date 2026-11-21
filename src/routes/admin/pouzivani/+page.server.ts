import { and, gte, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { uiUsage } from '$lib/server/db/schema';

/** How the scanners are used: screen opens per operator, from where and how – to tune the home menu */
export const load = async ({ url }) => {
	const days = Math.min(365, Math.max(1, Number(url.searchParams.get('dni')) || 14));
	const since = new Date(Date.now() - days * 86_400_000);
	const rows = await db
		.select({
			op: uiUsage.operatorCode,
			path: uiUsage.path,
			from: uiUsage.fromPath,
			via: uiUsage.via,
			n: sql<number>`count(*)::int`
		})
		.from(uiUsage)
		.where(and(gte(uiUsage.createdAt, since)))
		.groupBy(uiUsage.operatorCode, uiUsage.path, uiUsage.fromPath, uiUsage.via);
	const [first] = await db.select({ at: sql<string | null>`min(${uiUsage.createdAt})` }).from(uiUsage);
	return { days, rows, since: since.toISOString(), trackingSince: first?.at ?? null };
};
