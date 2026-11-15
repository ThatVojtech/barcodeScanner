import { and, eq, gte, isNull, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { printJobs, workShifts } from '$lib/server/db/schema';
import { pick } from '$lib/server/adminActions';
import { agentInfo, backupsInfo } from '$lib/server/adminData';
import { labelCounts } from '$lib/server/labels';
import { openShiftsNow, pragueHm } from '$lib/server/shifts';
import { comgateEnabled } from '$lib/server/comgate';
import { contactCount } from '$lib/server/contacts';

/** Přehled: the state of everything at a glance, details on the other admin pages */
export const load = async () => {
	const dayAgo = new Date(Date.now() - 864e5);
	const [labels, open, backups, failed, missing] = await Promise.all([
		labelCounts(),
		openShiftsNow(),
		backupsInfo(1),
		db
			.select({ n: sql<number>`count(*)::int` })
			.from(printJobs)
			.where(and(eq(printJobs.status, 'failed'), gte(printJobs.createdAt, dayAgo))),
		db
			.select({ n: sql<number>`count(*)::int` })
			.from(workShifts)
			.where(and(isNull(workShifts.endAt), sql`${workShifts.endKind} in ('pending','unknown')`))
	]);
	const last = backups.backups[0];
	return {
		atWork: open.map((r) => ({ name: r.name ?? r.s.operatorCode, start: pragueHm(r.s.startAt), minutes: Math.round((Date.now() - r.s.startAt.getTime()) / 60000) })),
		missingShifts: missing[0]?.n ?? 0,
		agent: agentInfo(),
		failedPrints: failed[0]?.n ?? 0,
		labels,
		backup: last ? { time: last.time, hoursAgo: Math.round((Date.now() - last.at) / 3600e3) } : null,
		backupCount: backups.backupCount,
		comgate: comgateEnabled(),
		contacts: await contactCount()
	};
};

// "Zálohovat teď" on the overview (also used by deploys) and the logout from the menu
export const actions = pick('backup', 'logout');
