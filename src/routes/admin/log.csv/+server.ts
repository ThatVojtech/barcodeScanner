import { asc } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { activityLog } from '$lib/server/db/schema';
import { ACTION_LABELS, logFilter, pragueTime } from '$lib/server/activity';

const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** CSV export of the activity log (same filters as /admin); semicolon + BOM so Excel opens it correctly */
export const GET = async ({ url }) => {
	const f = logFilter(url);
	const rows = await db.select().from(activityLog).where(f.where).orderBy(asc(activityLog.id));
	const lines = [
		['Čas', 'Skladník', 'Akce', 'Kód akce', 'Objednávka / doklad', 'Detail'].map(cell).join(';'),
		...rows.map((r) =>
			[pragueTime(r.createdAt), r.operatorCode, ACTION_LABELS[r.action] ?? r.action, r.action, r.ref, r.details].map(cell).join(';')
		)
	];
	return new Response('﻿' + lines.join('\r\n'), {
		headers: {
			'content-type': 'text/csv; charset=utf-8',
			'content-disposition': `attachment; filename="wms-log-${f.from}_${f.to}.csv"`
		}
	});
};
