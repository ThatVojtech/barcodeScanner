/**
 * "Kde je moje objednávka?" – every order and parcel of the last weeks with one simple stage.
 * Parcels come from three places: labels made in the WMS (shipments), the MyGLS list (also parcels
 * made outside the WMS – ClientReference = order number) and numbers typed / scanned by hand
 * (Zásilkovna has no list, so its packets made outside the WMS can only be added that way).
 * Statuses are read from the carriers (read only) and cached; nothing is ever written to Pohoda.
 */
import { and, desc, eq, gte, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import { db } from './db';
import { orders, parcels, shipments } from './db/schema';
import { glsEnabled, glsParcelList, glsTracking } from './gls';
import { packetaEnabled, packetIdOf, packetTracking } from './packeta';
import { carrierOf, carrierLabel } from '$lib/carrier';
import { FINAL, STAGES, stageOf, parcelGuess, type Delivery, type DeliveryParcel, type Stage } from '$lib/tracking';

const DAY = 864e5;
const norm = (s: string) =>
	s
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase();

/** labels made in the WMS → parcels (cheap, runs on every refresh) */
async function syncShipments() {
	const rows = await db
		.select({ carrier: shipments.carrier, number: shipments.parcelNumber, status: shipments.status, orderNumber: orders.orderNumber, name: orders.customerName, cod: shipments.cod, at: shipments.createdAt })
		.from(shipments)
		.innerJoin(orders, eq(orders.id, shipments.orderId))
		.where(gte(shipments.createdAt, new Date(Date.now() - 60 * DAY)));
	for (const r of rows) {
		for (const number of String(r.number ?? '').split(/[,\s]+/).filter(Boolean)) {
			const n = r.carrier === 'PACKETA' ? number.toUpperCase() : number;
			await db
				.insert(parcels)
				.values({ carrier: r.carrier, number: n, orderNumber: r.orderNumber, name: r.name, cod: r.cod, source: 'wms', createdAt: r.at })
				.onConflictDoNothing();
			if (r.status === 'cancelled')
				await db.update(parcels).set({ stage: 'cancelled', statusText: 'Zásilka zrušena ve WMS' }).where(and(eq(parcels.carrier, r.carrier), eq(parcels.number, n)));
		}
	}
}

let lastGlsList = 0;
/** the MyGLS list of the last 3 weeks (at most every 10 minutes) */
async function syncGlsList(force = false) {
	if (!glsEnabled() || (!force && Date.now() - lastGlsList < 10 * 60_000)) return;
	lastGlsList = Date.now();
	const seen = new Map<string, Awaited<ReturnType<typeof glsParcelList>>[number]>();
	const now = Date.now() + 60_000;
	for (let i = 0; i < 3; i++) {
		for (const p of await glsParcelList(new Date(now - (i + 1) * 7 * DAY), new Date(now - i * 7 * DAY))) seen.set(p.number, p);
	}
	const list = [...seen.values()];
	for (let i = 0; i < list.length; i += 200) {
		await db
			.insert(parcels)
			.values(
				list.slice(i, i + 200).map((p) => ({
					carrier: 'GLS',
					number: p.number,
					orderNumber: p.reference || null,
					name: p.name,
					city: p.city,
					cod: p.cod,
					source: 'gls-list',
					createdAt: p.printedAt ?? new Date()
				}))
			)
			.onConflictDoUpdate({
				target: [parcels.carrier, parcels.number],
				set: {
					orderNumber: sql`coalesce(${parcels.orderNumber}, excluded.order_number)`,
					name: sql`case when ${parcels.name} = '' then excluded.name else ${parcels.name} end`,
					city: sql`case when ${parcels.city} = '' then excluded.city else ${parcels.city} end`,
					cod: sql`case when ${parcels.cod} = 0 then excluded.cod else ${parcels.cod} end`
				}
			});
	}
}

type ParcelRow = typeof parcels.$inferSelect;

/** asks the carrier where the parcel is (read only) and stores it */
async function refreshParcel(p: ParcelRow) {
	try {
		let events: { at: string; code: string; text: string; place: string }[];
		let storedUntil: string | null = null;
		let reference = '';
		let returning = false;
		if (p.carrier === 'GLS') {
			const r = await glsTracking(p.number);
			events = r.events;
			reference = r.reference;
		} else {
			const r = await packetTracking(packetIdOf(p.number));
			events = r.events;
			storedUntil = r.storedUntil;
			returning = r.returning;
		}
		let stage: Stage = p.stage === 'cancelled' ? 'cancelled' : events.length ? stageOf(p.carrier, events) : 'label';
		if (returning && !FINAL.includes(stage)) stage = 'returned';
		const last = events[0];
		const set = {
			stage,
			statusText: last?.text ?? null,
			statusAt: last?.at && !isNaN(Date.parse(last.at)) ? new Date(last.at) : null,
			history: events,
			storedUntil,
			error: null,
			checkedAt: new Date(),
			...(reference && !p.orderNumber ? { orderNumber: reference } : {})
		};
		await db.update(parcels).set(set).where(eq(parcels.id, p.id));
		return { ...p, ...set };
	} catch (e) {
		const set = { error: (e as Error).message.slice(0, 300), checkedAt: new Date() };
		await db.update(parcels).set(set).where(eq(parcels.id, p.id));
		return { ...p, ...set };
	}
}

async function inBatches<T>(items: T[], n: number, f: (x: T) => Promise<unknown>) {
	for (let i = 0; i < items.length; i += n) await Promise.all(items.slice(i, i + n).map(f));
}

/** parcels still on the way, not checked for a while (15 min; older label-only ones once an hour) */
async function refreshStale(max = 250) {
	const now = Date.now();
	const rows = await db
		.select()
		.from(parcels)
		.where(
			and(
				notInArray(parcels.stage, FINAL),
				gte(parcels.createdAt, new Date(now - 45 * DAY)),
				or(isNull(parcels.checkedAt), lt(parcels.checkedAt, new Date(now - 15 * 60_000)))
			)
		)
		.orderBy(sql`${parcels.checkedAt} asc nulls first`)
		.limit(max * 2);
	const due = rows
		.filter((p) => (p.carrier === 'GLS' ? glsEnabled() : packetaEnabled()))
		.filter((p) => !p.checkedAt || p.stage !== 'label' || now - p.createdAt.getTime() < 2 * DAY || now - p.checkedAt.getTime() > 60 * 60_000)
		.slice(0, max);
	await inBatches(due, 8, refreshParcel);
	return due.length;
}

let running: Promise<{ checked: number; error: string | null }> | null = null;
/** brings everything up to date; parallel calls share one run */
export function refreshDeliveries(force = false) {
	running ??= (async () => {
		let error: string | null = null;
		try {
			await syncShipments();
			try {
				await syncGlsList(force);
			} catch (e) {
				error = (e as Error).message;
			}
			return { checked: await refreshStale(), error };
		} finally {
			running = null;
		}
	})();
	return running;
}

const pubParcel = (p: ParcelRow, withHistory = false): DeliveryParcel => ({
	id: p.id,
	carrier: p.carrier,
	number: p.number,
	stage: p.stage as Stage,
	statusText: p.statusText,
	statusAt: p.statusAt?.toISOString() ?? null,
	storedUntil: p.storedUntil,
	cod: p.cod,
	error: p.error,
	checkedAt: p.checkedAt?.toISOString() ?? null,
	...(withHistory ? { history: p.history ?? [] } : {})
});

type OrderRow = { id: number; orderNumber: string; customerName: string; status: string; extraLines: { text: string }[] | null; createdAt: Date; completedAt: Date | null };

function build(o: OrderRow | null, ps: ParcelRow[], withHistory = false): Delivery {
	let live = ps.filter((p) => p.stage !== 'cancelled');
	// a label that never left (reprint, spare) doesn't hold back the parcels that are moving
	const moving = live.filter((p) => p.stage !== 'label');
	if (moving.length) live = moving;
	const c = carrierOf((o?.extraLines ?? []).map((l) => l.text));
	let stage: Stage;
	let note = '';
	if (live.length) {
		// several packages: the one furthest behind tells the truth
		stage = live.map((p) => p.stage as Stage).sort((a, b) => STAGES[a].step - STAGES[b].step)[0];
		if (live.some((p) => p.stage === 'problem')) stage = 'problem';
	} else if (!o) stage = ps.length ? 'cancelled' : 'packed';
	else if (o.status === 'PENDING') stage = 'waiting';
	else if (o.status === 'PICKING') stage = 'picking';
	else {
		stage = 'packed';
		if (c.kind === 'pickup') note = 'Osobní odběr – připraveno na prodejně';
		else if (c.kind === 'packeta') note = 'Štítek Zásilkovny nebyl ve WMS – napípni číslo zásilky';
		else if (c.kind === 'gls') note = 'GLS štítek zatím nenalezen';
	}
	return {
		key: o ? `o${o.id}` : `p${ps[0]?.id}`,
		orderId: o?.id ?? null,
		orderNumber: o?.orderNumber ?? ps[0]?.orderNumber ?? '',
		name: o?.customerName || ps.find((p) => p.name)?.name || '',
		city: ps.find((p) => p.city)?.city ?? '',
		orderStatus: o?.status ?? null,
		carrier: o ? carrierLabel(c) : ps[0]?.carrier === 'GLS' ? '🚚 GLS' : '📦 Zásilkovna',
		carrierKind: o ? c.kind : ps[0]?.carrier === 'GLS' ? 'gls' : 'packeta',
		date: (o?.createdAt ?? ps[0]?.createdAt ?? new Date()).toISOString(),
		stage,
		note,
		parcels: ps.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map((p) => pubParcel(p, withHistory))
	};
}

const orderCols = {
	id: orders.id,
	orderNumber: orders.orderNumber,
	customerName: orders.customerName,
	status: orders.status,
	extraLines: orders.extraLines,
	createdAt: orders.createdAt,
	completedAt: orders.completedAt
};

/**
 * No query: what is still on its way (not delivered). With a query (name, order number, city,
 * parcel number): everything of the last 90 days that matches.
 */
export async function deliveryList(q = '') {
	const words = norm(q.trim()).split(/\s+/).filter(Boolean);
	const since = new Date(Date.now() - (words.length ? 90 : 45) * DAY);
	const [os, ps] = await Promise.all([
		db
			.select(orderCols)
			.from(orders)
			.where(or(gte(orders.createdAt, since), notInArray(orders.status, ['SYNCED_TO_POHODA'])))
			.orderBy(desc(orders.createdAt)),
		db.select().from(parcels).where(gte(parcels.createdAt, since))
	]);
	const byNumber = new Map<string, ParcelRow[]>();
	for (const p of ps) if (p.orderNumber) byNumber.set(p.orderNumber, [...(byNumber.get(p.orderNumber) ?? []), p]);
	const used = new Set<number>();
	const out: Delivery[] = [];
	for (const o of os) {
		const mine = byNumber.get(o.orderNumber) ?? [];
		mine.forEach((p) => used.add(p.id));
		out.push(build(o as OrderRow, mine));
	}
	// parcels without an order in the WMS (older, or made elsewhere) – one row per order number
	const loose = new Map<string, ParcelRow[]>();
	for (const p of ps) if (!used.has(p.id)) loose.set(p.orderNumber || `#${p.id}`, [...(loose.get(p.orderNumber || `#${p.id}`) ?? []), p]);
	for (const list of loose.values()) out.push(build(null, list));

	const counts: Partial<Record<Stage, number>> = {};
	let list: Delivery[];
	if (words.length) {
		list = out.filter((d) => {
			const hay = norm(`${d.orderNumber} ${d.name} ${d.city} ${d.parcels.map((p) => p.number).join(' ')}`);
			return words.every((w) => hay.includes(w));
		});
	} else {
		const stale = Date.now() - 10 * DAY;
		list = out.filter(
			(d) =>
				!FINAL.includes(d.stage) &&
				// picked long ago with no parcel we know of – most likely delivered long ago
				!(d.stage === 'packed' && !d.parcels.length && Date.parse(d.date) < stale) &&
				// a label printed over a week ago that GLS / Zásilkovna never got – not used
				!(d.stage === 'label' && Date.parse(d.date) < Date.now() - 7 * DAY)
		);
	}
	for (const d of list) counts[d.stage] = (counts[d.stage] ?? 0) + 1;
	list.sort((a, b) => b.date.localeCompare(a.date));
	return { list: list.slice(0, 300), total: list.length, counts };
}

/** one order / parcel with the full history; its parcels are asked again if not checked in the last minute */
export async function deliveryDetail(by: { orderNumber?: string; parcelId?: number }) {
	let ps: ParcelRow[] = [];
	let orderNumber = by.orderNumber ?? '';
	if (by.parcelId) {
		const [p] = await db.select().from(parcels).where(eq(parcels.id, by.parcelId)).limit(1);
		if (!p) return null;
		orderNumber = p.orderNumber ?? '';
		if (!orderNumber) ps = [p];
	}
	if (orderNumber) ps = await db.select().from(parcels).where(eq(parcels.orderNumber, orderNumber));
	const [o] = orderNumber ? await db.select(orderCols).from(orders).where(eq(orders.orderNumber, orderNumber)).orderBy(desc(orders.id)).limit(1) : [];
	if (!o && !ps.length) return null;
	const fresh = await Promise.all(
		ps.map((p) =>
			p.stage !== 'cancelled' && (!p.checkedAt || Date.now() - p.checkedAt.getTime() > 60_000) && (p.carrier === 'GLS' ? glsEnabled() : packetaEnabled())
				? refreshParcel(p)
				: p
		)
	);
	return build((o as OrderRow) ?? null, fresh, true);
}

/**
 * A parcel number typed or scanned by hand: found in our list, or asked at the carrier
 * (digits → GLS first, then Zásilkovna; "Z…" → Zásilkovna) and remembered, optionally for an order.
 */
export async function trackNumber(raw: string, orderNumber?: string) {
	const g = parcelGuess(raw);
	if (!g) return { ok: false as const, error: 'Tohle nevypadá jako číslo zásilky (GLS = 10–11 číslic, Zásilkovna = Z a 10 číslic)' };
	const tries: { carrier: 'GLS' | 'PACKETA'; number: string }[] = [];
	if (g.carrier === 'PACKETA') tries.push({ carrier: 'PACKETA', number: g.number });
	else {
		tries.push({ carrier: 'GLS', number: g.number });
		// the GLS barcode has a check digit at the end
		if (g.number.length === 11) tries.push({ carrier: 'GLS', number: g.number.slice(0, 10) });
		if (g.number.length === 10) tries.push({ carrier: 'PACKETA', number: `Z${g.number}` });
	}
	for (const t of tries) {
		const [known] = await db.select().from(parcels).where(and(eq(parcels.carrier, t.carrier), eq(parcels.number, t.number))).limit(1);
		if (known) {
			if (orderNumber && known.orderNumber !== orderNumber) await db.update(parcels).set({ orderNumber }).where(eq(parcels.id, known.id));
			return { ok: true as const, parcelId: known.id };
		}
	}
	const errors: string[] = [];
	for (const t of tries) {
		if (t.carrier === 'GLS' ? !glsEnabled() : !packetaEnabled()) continue;
		try {
			const r = t.carrier === 'GLS' ? await glsTracking(t.number) : await packetTracking(packetIdOf(t.number));
			if (!r.events.length) {
				errors.push(`${t.carrier === 'GLS' ? 'GLS' : 'Zásilkovna'}: zásilku nezná`);
				continue;
			}
			const ref = 'reference' in r ? r.reference : '';
			const [row] = await db
				.insert(parcels)
				.values({ carrier: t.carrier, number: t.number, orderNumber: orderNumber || ref || null, source: 'manual' })
				.onConflictDoNothing()
				.returning();
			const [p] = row ? [row] : await db.select().from(parcels).where(and(eq(parcels.carrier, t.carrier), eq(parcels.number, t.number))).limit(1);
			await refreshParcel(p);
			return { ok: true as const, parcelId: p.id };
		} catch (e) {
			errors.push(`${t.carrier === 'GLS' ? 'GLS' : 'Zásilkovna'}: ${(e as Error).message}`);
		}
	}
	return { ok: false as const, error: `Zásilka ${g.number} nenalezena${errors.length ? ` (${errors.join('; ')})` : ''}` };
}

/** for the order page: stage of its parcels without asking the carriers */
export async function orderParcels(orderNumber: string) {
	return (await db.select().from(parcels).where(eq(parcels.orderNumber, orderNumber))).map((p) => pubParcel(p));
}

