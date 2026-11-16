/** Data for the admin pages (each page loads only what it shows) */
import { asc, desc, sql } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import { db } from './db';
import { activityLog, devices, operators } from './db/schema';
import { ACTION_LABELS, logFilter, pragueTime } from './activity';
import { backupDir, listBackups } from './backup';
import { latestJobs, printAgentSeen, strayLabelAgents } from './printing';
import { ordersAgentInfo } from './orderPrint';
import { contactCount } from './contacts';
import { comgateEnabled, latestCardPayments } from './comgate';

export const operatorList = () =>
	db
		.select({ id: operators.id, name: operators.name, code: operators.code, pin: operators.pin, active: operators.active, canBank: operators.canBank })
		.from(operators)
		.orderBy(desc(operators.active), asc(operators.name));

export async function deviceList() {
	const now = Date.now();
	return (await db.select().from(devices).orderBy(asc(devices.name))).map((d) => ({
		id: d.id,
		name: d.name,
		blocked: d.blocked,
		callMode: d.callMode,
		enrolled: Boolean(d.token),
		code: d.enrollCode && d.enrollExpires && d.enrollExpires.getTime() > now ? d.enrollCode : null,
		codeUntil: d.enrollExpires ? pragueTime(d.enrollExpires) : null,
		lastSeen: d.lastSeen ? pragueTime(d.lastSeen) : null
	}));
}

export function agentInfo() {
	const a = printAgentSeen();
	return a
		? {
				ago: Math.round((Date.now() - a.at.getTime()) / 1000),
				printer: a.printer,
				host: a.host,
				labelPrinter: a.labelPrinter ?? null,
				labelDpi: a.labelDpi ?? null,
				png: (a.caps ?? '').split(',').includes('png')
			}
		: null;
}

export async function printingInfo() {
	return { agent: agentInfo(), ordersAgent: ordersAgentInfo(), stray: strayLabelAgents(), jobs: (await latestJobs(15)).map((j) => ({ ...j, time: pragueTime(j.createdAt) })) };
}

export async function backupsInfo(limit = 10) {
	const backups = await listBackups();
	return {
		backups: backups.slice(0, limit).map((b) => ({ name: b.name, sizeMb: (b.size / 1048576).toFixed(1), time: pragueTime(b.createdAt), at: b.createdAt.getTime() })),
		backupCount: backups.length,
		backupDir: backupDir()
	};
}

export async function contactsInfo(origin: string) {
	return { count: await contactCount(), url: `${origin}/dav/`, user: 'wms', password: env.CARDDAV_PASSWORD ?? '' };
}

export async function comgateInfo() {
	return {
		enabled: comgateEnabled(),
		payments: comgateEnabled() ? (await latestCardPayments(15)).map((p) => ({ ...p, amount: p.price / 100, time: pragueTime(p.createdAt) })) : []
	};
}

export async function activityData(url: URL) {
	const f = logFilter(url);
	const [logs, summary, ops] = await Promise.all([
		db.select().from(activityLog).where(f.where).orderBy(desc(activityLog.id)).limit(500),
		db
			.select({ code: activityLog.operatorCode, action: activityLog.action, n: sql<number>`count(*)::int` })
			.from(activityLog)
			.where(f.where)
			.groupBy(activityLog.operatorCode, activityLog.action),
		operatorList()
	]);
	return {
		operators: ops,
		logs: logs.map((l) => ({ ...l, time: pragueTime(l.createdAt) })),
		summary,
		filter: { op: f.op, action: f.action, from: f.from, to: f.to },
		actionLabels: ACTION_LABELS
	};
}
