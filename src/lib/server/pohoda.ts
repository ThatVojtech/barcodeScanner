/**
 * Stormware Pohoda mServer XML client.
 * Pohoda requires Windows-1250 for both request and response -> iconv-lite.
 */
import iconv from 'iconv-lite';
import { XMLParser } from 'fast-xml-parser';
import { env } from '$env/dynamic/private';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from './db';
import { products, productBarcodes, orders, orderItems, posQueue, partners, receivingQueue } from './db/schema';
import { signature } from './auth';

const NS = {
	dat: 'http://www.stormware.cz/schema/version_2/data.xsd',
	typ: 'http://www.stormware.cz/schema/version_2/type.xsd',
	ftr: 'http://www.stormware.cz/schema/version_2/filter.xsd',
	lStk: 'http://www.stormware.cz/schema/version_2/list_stock.xsd',
	stk: 'http://www.stormware.cz/schema/version_2/stock.xsd',
	lst: 'http://www.stormware.cz/schema/version_2/list.xsd',
	ord: 'http://www.stormware.cz/schema/version_2/order.xsd',
	vyd: 'http://www.stormware.cz/schema/version_2/vydejka.xsd',
	pri: 'http://www.stormware.cz/schema/version_2/prijemka.xsd'
};

const ARRAYS = new Set(['responsePackItem', 'stock', 'order', 'orderItem']);
const parser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: '@_',
	removeNSPrefix: true,
	parseTagValue: false, // keep EANs / codes as strings (leading zeros!)
	trimValues: true,
	isArray: (name) => ARRAYS.has(name)
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const str = (v: any): string =>
	v == null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v).trim();
const num = (v: any): number => {
	const n = parseFloat(str(v).replace(',', '.'));
	return Number.isFinite(n) ? n : 0;
};
const esc = (s: string) =>
	s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const chunks = <T>(a: T[], n: number) =>
	Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const today = () => new Date().toISOString().slice(0, 10);

function envelope(id: string, inner: string) {
	const ns = Object.entries(NS)
		.map(([k, v]) => `xmlns:${k}="${v}"`)
		.join(' ');
	return `<?xml version="1.0" encoding="Windows-1250"?>
<dat:dataPack version="2.0" id="${id}" ico="${esc(env.POHODA_ICO ?? '')}" application="WMS" note="WMS middleware" ${ns}>
<dat:dataPackItem version="2.0" id="${id}-1">${inner}</dat:dataPackItem>
</dat:dataPack>`;
}

function sqlExcluded(col: string) {
	return sql.raw(`excluded.${col}`);
}

/** Fast health check whether Pohoda mServer is reachable */
export async function checkPohodaStatus(): Promise<boolean> {
	const xmlUrl = env.POHODA_MSERVER_URL || 'http://192.168.1.23:62563/xml';
	const statusUrl = xmlUrl.replace(/\/xml\/?$/, '/status');
	try {
		const res = await fetch(statusUrl, { signal: AbortSignal.timeout(3000) });
		return res.ok;
	} catch {
		return false;
	}
}

/** Low-level call: UTF-8 string -> win1250 -> mServer -> win1250 -> UTF-8 -> parsed object */
export async function pohodaRequest(xml: string): Promise<{ item: any; pack: any; raw: string }> {
	const url = env.POHODA_MSERVER_URL || 'http://192.168.1.23:62563/xml';
	const auth = iconv.encode(`${env.POHODA_USER ?? ''}:${env.POHODA_PASS ?? ''}`, 'win1250').toString('base64');
	const res = await fetch(url, {
		method: 'POST',
		headers: {
			'STW-Authorization': `Basic ${auth}`,
			'Content-Type': 'text/xml; charset=Windows-1250'
		},
		body: new Uint8Array(iconv.encode(xml, 'win1250')),
		signal: AbortSignal.timeout(Number(env.POHODA_TIMEOUT_MS || 180000))
	});
	const raw = iconv.decode(Buffer.from(await res.arrayBuffer()), 'win1250');
	if (!res.ok) throw new Error(`mServer HTTP ${res.status}: ${raw.slice(0, 500)}`);
	const pack = parser.parse(raw)?.responsePack;
	if (!pack) throw new Error('Neplatná odpověď mServeru: ' + raw.slice(0, 500));
	if (pack['@_state'] === 'error') throw new Error('Pohoda: ' + (pack['@_note'] ?? 'error'));
	const item = pack.responsePackItem?.[0];
	if (item?.['@_state'] === 'error') throw new Error('Pohoda: ' + (item['@_note'] ?? 'error'));
	return { item, pack, raw };
}

export async function fetchPohodaStockRowsFromXml(rawXml: string) {
	const pack = parser.parse(rawXml)?.responsePack;
	const item = pack?.responsePackItem?.[0];
	const stocks: any[] = item?.listStock?.stock ?? [];
	return stocks
		.map((s) => s.stockHeader)
		.filter((h) => h && str(h.id) && str(h.stockType) !== 'service')
		.map((h) => {
			const vatAttr = Number(h.sellingRateVAT?.['@_value'] ?? h.purchasingRateVAT?.['@_value']);
			const vatText = str(h.sellingRateVAT);
			const vatRate = Number.isFinite(vatAttr) && vatAttr > 0 ? vatAttr : vatText === 'high' ? 21 : vatText === 'low' ? 12 : 0;
			return {
				pohodaId: parseInt(str(h.id)),
				code: str(h.code),
				name: [str(h.name), str(h.nameComplement)].filter(Boolean).join(' – '),
				ean: str(h.EAN),
				producer: str(h.producer),
				purchasingPrice: num(h.purchasingPrice),
				weightedPurchasePrice: num(h.weightedPurchasePrice),
				sellingPrice: num(h.sellingPrice),
				vatRate,
				stockQuantity: Math.round(num(h.count)),
				reservedQuantity: Math.round(num(h.reservation ?? h.countReceivedOrders))
			};
		});
}

async function fetchPohodaStockRows() {
	const xml = envelope(
		'stk',
		`<lStk:listStockRequest version="2.0" stockVersion="2.0"><lStk:requestStock/></lStk:listStockRequest>`
	);
	const { raw } = await pohodaRequest(xml);
	return fetchPohodaStockRowsFromXml(raw);
}

export type StockDiffItem = {
	code: string;
	name: string;
	isNew: boolean;
	changes: string[];
};

/** Previews what would change when pulling stock from Pohoda -> Device without writing to DB */
export async function previewStockFromPohoda() {
	const remoteRows = await fetchPohodaStockRows();
	const localProducts = await db.select().from(products);
	const localByPohodaId = new Map(localProducts.map((p) => [p.pohodaId, p]));

	const diffs: StockDiffItem[] = [];
	for (const r of remoteRows) {
		const loc = localByPohodaId.get(r.pohodaId);
		if (!loc) {
			diffs.push({
				code: r.code,
				name: r.name,
				isNew: true,
				changes: [`Nový produkt (${r.stockQuantity} ks)${r.ean ? `, EAN: ${r.ean}` : ''}`]
			});
			continue;
		}
		const changes: string[] = [];
		if ((loc.pohodaEan ?? '') !== r.ean && r.ean) {
			changes.push(`EAN: ${loc.pohodaEan || 'žádný'} → ${r.ean}`);
		}
		if (loc.stockQuantity !== r.stockQuantity) {
			changes.push(`Sklad: ${loc.stockQuantity} → ${r.stockQuantity} ks`);
		}
		if (loc.name !== r.name) {
			changes.push(`Název upraven`);
		}
		if (changes.length > 0) {
			diffs.push({ code: r.code, name: r.name, isNew: false, changes });
		}
	}
	return { totalRemote: remoteRows.length, diffs };
}

/** Downloads stock cards -> upsert products, default EANs -> product_barcodes (multiplier 1) */
export async function syncStockFromPohoda(cachedRawXml?: string) {
	const rows = cachedRawXml ? await fetchPohodaStockRowsFromXml(cachedRawXml) : await fetchPohodaStockRows();
	const localProducts = await db.select().from(products);
	const localByPohodaId = new Map(localProducts.map((p) => [p.pohodaId, p]));

	const diffs: StockDiffItem[] = [];
	for (const r of rows) {
		const loc = localByPohodaId.get(r.pohodaId);
		if (!loc) {
			diffs.push({
				code: r.code,
				name: r.name,
				isNew: true,
				changes: [`Nový produkt (${r.stockQuantity} ks)${r.ean ? `, EAN: ${r.ean}` : ''}`]
			});
		} else {
			const changes: string[] = [];
			if ((loc.pohodaEan ?? '') !== r.ean && r.ean) {
				changes.push(`EAN: ${loc.pohodaEan || 'žádný'} → ${r.ean}`);
			}
			if (loc.stockQuantity !== r.stockQuantity) {
				changes.push(`Sklad: ${loc.stockQuantity} → ${r.stockQuantity} ks`);
			}
			if (changes.length > 0) diffs.push({ code: r.code, name: r.name, isNew: false, changes });
		}
	}

	let upserted = 0;
	let newBarcodes = 0;
	for (const chunk of chunks(rows, 500)) {
		const ret = await db
			.insert(products)
			.values(
				chunk.map(({ ean, producer: _prod, ...r }) => ({
					...r,
					pohodaEan: ean || null,
					updatedAt: new Date()
				}))
			)
			.onConflictDoUpdate({
				target: products.pohodaId,
				set: {
					code: sqlExcluded('code'),
					name: sqlExcluded('name'),
					pohodaEan: sqlExcluded('pohoda_ean'),
					purchasingPrice: sqlExcluded('purchasing_price'),
					weightedPurchasePrice: sqlExcluded('weighted_purchase_price'),
					sellingPrice: sqlExcluded('selling_price'),
					vatRate: sqlExcluded('vat_rate'),
					stockQuantity: sqlExcluded('stock_quantity'),
					reservedQuantity: sqlExcluded('reserved_quantity'),
					updatedAt: new Date()
				}
			})
			.returning({ id: products.id, pohodaId: products.pohodaId });
		upserted += ret.length;
		const idMap = new Map(ret.map((r) => [r.pohodaId, r.id]));
		const seen = new Set<string>();
		const bc = chunk
			.filter((r) => r.ean && !seen.has(r.ean) && seen.add(r.ean))
			.map((r) => ({
				barcode: r.ean,
				productId: idMap.get(r.pohodaId)!,
				multiplier: 1,
				label: 'Kus (Pohoda)',
				syncedToPohoda: true
			}));
		if (bc.length) {
			const ins = await db
				.insert(productBarcodes)
				.values(bc)
				.onConflictDoNothing()
				.returning({ id: productBarcodes.id });
			newBarcodes += ins.length;
		}
		const prodNames = [...new Set(chunk.map((r) => r.producer).filter(Boolean))];
		if (prodNames.length) {
			await db
				.insert(partners)
				.values(prodNames.map((name) => ({ name })))
				.onConflictDoNothing();
		}
	}
	return { received: rows.length, upserted, newBarcodes, diffs };
}

/** Lists changes on Device waiting to be pushed to Pohoda */
export async function getPendingChangesForPohoda() {
	const unsyncedBarcodes = await db.query.productBarcodes.findMany({
		where: and(eq(productBarcodes.syncedToPohoda, false), eq(productBarcodes.multiplier, 1)),
		with: { product: true },
		orderBy: productBarcodes.id
	});

	const dirtyProducts = await db.query.products.findMany({
		where: eq(products.eanDirty, true),
		with: { barcodes: true }
	});

	const pickedOrders = await db.query.orders.findMany({
		where: eq(orders.status, 'PICKED'),
		with: { items: { with: { product: true, originalProduct: true } } }
	});

	const queuedSales = await db
		.select()
		.from(posQueue)
		.where(eq(posQueue.syncedToPohoda, false))
		.orderBy(posQueue.id);

	const queuedPrijemky = await db
		.select()
		.from(receivingQueue)
		.where(eq(receivingQueue.syncedToPohoda, false))
		.orderBy(receivingQueue.id);

	const barcodeChanges = unsyncedBarcodes.map((b) => ({
		id: b.id,
		barcode: b.barcode,
		multiplier: b.multiplier,
		label: b.label,
		productId: b.productId,
		pohodaId: b.product.pohodaId,
		code: b.product.code,
		name: b.product.name,
		oldEan: b.product.pohodaEan
	}));

	const seenProductIds = new Set(barcodeChanges.map((b) => b.productId));
	for (const dp of dirtyProducts) {
		if (seenProductIds.has(dp.id)) continue;
		const fallbackBc = dp.barcodes.find((b) => b.multiplier === 1);
		barcodeChanges.push({
			id: -dp.id,
			barcode: fallbackBc?.barcode ?? '',
			multiplier: 1,
			label: fallbackBc ? 'Kus' : 'Odstraněno',
			productId: dp.id,
			pohodaId: dp.pohodaId,
			code: dp.code,
			name: dp.name,
			oldEan: dp.pohodaEan
		});
	}

	return {
		barcodes: barcodeChanges,
		posSales: queuedSales.map((s) => {
			let items: PosCheckoutItem[] = [];
			try {
				items = JSON.parse(s.itemsJson);
			} catch {}
			return {
				id: s.id,
				paymentMethod: s.paymentMethod as 'cash' | 'qr',
				tier: s.tier,
				operatorCode: s.operatorCode,
				totalWithVat: s.totalWithVat,
				createdAt: s.createdAt,
				items
			};
		}),
		pickedOrders: pickedOrders.map((o) => {
			const activeItems = o.items.filter((i) => !i.removed);
			const removedItems = o.items.filter((i) => i.removed);
			const swappedItems = activeItems.filter((i) => i.originalProduct != null);
			return {
				id: o.id,
				orderNumber: o.orderNumber,
				customerName: o.customerName,
				totalPcs: activeItems.reduce((s, i) => s + i.pickedQty, 0),
				removedDesc: removedItems.map((i) => (i.originalProduct ?? i.product).code),
				swappedDesc: swappedItems.map((i) => `${i.originalProduct!.code} → ${i.product.code}`)
			};
		}),
		prijemky: queuedPrijemky.map((p) => {
			let items: ReceivingItem[] = [];
			try {
				items = JSON.parse(p.itemsJson);
			} catch {}
			return {
				id: p.id,
				partnerName: p.partnerName,
				note: p.note,
				operatorCode: p.operatorCode,
				totalPcs: p.totalPcs,
				createdAt: p.createdAt,
				items
			};
		})
	};
}

/** Pushes newly learned or removed EAN barcodes from Device -> Pohoda stock cards (<stk:EAN>) */
export async function pushBarcodesToPohoda(onlyIds?: number[]) {
	const pending = await getPendingChangesForPohoda();
	const list = onlyIds?.length
		? pending.barcodes.filter((b) => onlyIds.includes(b.id))
		: pending.barcodes;

	if (!list.length) return { updated: 0, changes: [] };

	const ns = Object.entries(NS)
		.map(([k, v]) => `xmlns:${k}="${v}"`)
		.join(' ');
	const packItems = list
		.map(
			(b, idx) => `<dat:dataPackItem version="2.0" id="ean-${idx + 1}">
	<stk:stock version="2.0">
		<stk:actionType>
			<stk:update>
				<ftr:filter>
					<ftr:id>${b.pohodaId}</ftr:id>
				</ftr:filter>
			</stk:update>
		</stk:actionType>
		<stk:stockHeader>
			<stk:EAN>${esc(b.barcode)}</stk:EAN>
		</stk:stockHeader>
	</stk:stock>
</dat:dataPackItem>`
		)
		.join('\n');

	const xml = `<?xml version="1.0" encoding="Windows-1250"?>
<dat:dataPack version="2.0" id="push-ean" ico="${esc(env.POHODA_ICO ?? '')}" application="WMS" note="WMS EAN sync" ${ns}>
${packItems}
</dat:dataPack>`;

	const { pack } = await pohodaRequest(xml);
	const respItems: any[] = pack.responsePackItem ?? [];
	const errs = respItems.filter((ri) => ri['@_state'] === 'error');
	if (errs.length > 0) {
		throw new Error('Pohoda odmítla zápis: ' + (errs[0]['@_note'] || JSON.stringify(errs[0])));
	}

	const posIds = list.filter((b) => b.id > 0).map((b) => b.id);
	if (posIds.length) {
		await db
			.update(productBarcodes)
			.set({ syncedToPohoda: true })
			.where(inArray(productBarcodes.id, posIds));
	}

	for (const b of list) {
		await db
			.update(products)
			.set({ pohodaEan: b.barcode || null, eanDirty: false })
			.where(eq(products.id, b.productId));
	}

	return {
		updated: list.length,
		changes: list.map((b) => ({
			code: b.code,
			name: b.name,
			oldEan: b.oldEan,
			newEan: b.barcode || '(odstraněno)',
			multiplier: b.multiplier
		}))
	};
}

function parseOrderIntNote(intNote: string) {
	const raw = intNote.trim();
	const isDoneInNote = /stav\s*=\s*(vy[rř][ií]zen|storn|odesl)/i.test(raw);
	let shoptetStatus = 'Nevyřízená';
	if (/stav\s*=\s*vy[rř]izuje/i.test(raw)) shoptetStatus = 'Vyřizuje se';
	else if (/stav\s*=\s*nevy[rř][ií]zen/i.test(raw)) shoptetStatus = 'Nevyřízená';
	else if (/B2B/i.test(raw)) shoptetStatus = 'Nevyřízená';

	let isPaid: boolean | null = null;
	if (/platba\s*=\s*ano/i.test(raw)) isPaid = true;
	else if (/platba\s*=\s*ne/i.test(raw)) isPaid = false;

	return { isDoneInNote, shoptetStatus, isPaid };
}

/** Downloads open (not executed) received orders -> orders + order_items */
export async function syncOpenOrdersFromPohoda(cachedRawXml?: string) {
	const days = Number(env.POHODA_ORDERS_DAYS || 500);
	const dateFrom = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
	let list: any[] = [];
	if (cachedRawXml) {
		const pack = parser.parse(cachedRawXml)?.responsePack;
		list = pack?.responsePackItem?.[0]?.listOrder?.order ?? [];
	} else {
		const xml = envelope(
			'ord',
			`<lst:listOrderRequest version="2.0" orderType="receivedOrder" orderVersion="2.0"><lst:requestOrder><ftr:filter><ftr:dateFrom>${dateFrom}</ftr:dateFrom></ftr:filter></lst:requestOrder></lst:listOrderRequest>`
		);
		const { item } = await pohodaRequest(xml);
		list = item?.listOrder?.order ?? [];
	}

	const all = await db.select({ id: products.id, pohodaId: products.pohodaId, code: products.code }).from(products);
	const byPohoda = new Map(all.map((p) => [p.pohodaId, p.id]));
	const byCode = new Map(all.map((p) => [p.code, p.id]));

	const stats = {
		received: list.length,
		imported: 0,
		skippedExecuted: 0,
		skippedLocked: 0,
		unknownItems: [] as string[],
		importedOrders: [] as { orderNumber: string; customerName: string; pcs: number }[]
	};
	for (const o of list) {
		const h = o.orderHeader;
		if (!h) continue;
		const orderDate = str(h.date);
		if (orderDate && orderDate < dateFrom) continue;

		const intNote = str(h.intNote);
		const { isDoneInNote, shoptetStatus, isPaid } = parseOrderIntNote(intNote);
		if (str(h.isExecuted) === 'true' || isDoneInNote) {
			stats.skippedExecuted++;
			continue;
		}
		const number = str(h.number?.numberRequested ?? h.number);
		const items: { productId: number; requestedQty: number }[] = [];
		for (const it of o.orderDetail?.orderItem ?? []) {
			const si = it.stockItem?.stockItem;
			if (!si) continue; // text-only line
			const pid = byPohoda.get(parseInt(str(si.id))) ?? byCode.get(str(si.ids));
			const qty = Math.round(num(it.quantity) - num(it.delivered));
			if (qty <= 0) continue;
			if (!pid) {
				stats.unknownItems.push(`${number}: ${str(si.ids) || str(it.text)}`);
				continue;
			}
			items.push({ productId: pid, requestedQty: qty });
		}
		if (!items.length) {
			stats.skippedExecuted++;
			continue;
		}
		const pohodaOrderId = parseInt(str(h.id));
		const existing = await db.query.orders.findFirst({ where: eq(orders.pohodaOrderId, pohodaOrderId) });
		if (existing && existing.status !== 'PENDING') {
			stats.skippedLocked++;
			continue;
		}
		const addr = h.partnerIdentity?.address ?? {};
		const customerName = [str(addr.company), str(addr.name)].filter(Boolean).join(' – ') || 'Zákazník';
		const customerIco = str(addr.ico) || null;
		const isB2b = Boolean(customerIco) || /B2B/i.test(intNote) || /B2B/i.test(str(h.text));
		const paymentType = str(h.paymentType?.ids ?? h.paymentType?.paymentType) || null;

		if (customerName && customerName !== 'Zákazník') {
			await db
				.insert(partners)
				.values({ name: str(addr.company) || str(addr.name), ico: customerIco, city: str(addr.city) || null })
				.onConflictDoNothing();
		}
		const isNew = !existing;
		await db.transaction(async (tx) => {
			const [ord] = await tx
				.insert(orders)
				.values({
					pohodaOrderId,
					orderNumber: number,
					customerName,
					customerIco,
					isB2b,
					orderDate: orderDate || null,
					intNote: intNote || null,
					shoptetStatus,
					isPaid,
					paymentType
				})
				.onConflictDoUpdate({
					target: orders.pohodaOrderId,
					set: {
						orderNumber: number,
						customerName,
						customerIco,
						isB2b,
						orderDate: orderDate || null,
						intNote: intNote || null,
						shoptetStatus,
						isPaid,
						paymentType
					}
				})
				.returning({ id: orders.id });
			await tx.delete(orderItems).where(eq(orderItems.orderId, ord.id));
			await tx.insert(orderItems).values(items.map((i) => ({ ...i, orderId: ord.id })));
		});
		stats.imported++;
		if (isNew) {
			stats.importedOrders.push({
				orderNumber: number,
				customerName,
				pcs: items.reduce((s, i) => s + i.requestedQty, 0)
			});
		}
	}
	return stats;
}

/** Updates the order in Pohoda (intNote stav=Vyřizena + removed/swapped items) and creates a výdejka */
/** @param fallbackCode operator code used when the order has no stored picker (pickedBy) */
export async function completeOrderInPohoda(orderId: number, fallbackCode?: string | null) {
	const order = await db.query.orders.findFirst({
		where: eq(orders.id, orderId),
		with: { items: { with: { product: true, originalProduct: true }, orderBy: orderItems.id } }
	});
	if (!order) throw new Error('Objednávka nenalezena');
	if (order.status === 'SYNCED_TO_POHODA') throw new Error('Již odesláno do Pohody');

	const prevNote = (order.intNote || '').trim();
	let updatedNote = /stav\s*=/i.test(prevNote)
		? prevNote.replace(/stav\s*=\s*[^|]+/i, (m) => (m.endsWith(' ') ? 'stav=Vyřizena ' : 'stav=Vyřizena'))
		: prevNote
			? `${prevNote} | stav=Vyřizena`
			: 'stav=Vyřizena';

	const mods: string[] = [];
	for (const it of order.items) {
		if (it.removed) {
			mods.push(`vyřazeno ${(it.originalProduct ?? it.product).code}`);
		} else if (it.originalProduct) {
			mods.push(`záměna ${it.originalProduct.code}->${it.product.code}`);
		}
	}
	// Signature of the picker; existing parts like "stav=" / "platba=" stay untouched
	const picker = order.pickedBy || fallbackCode || null;
	if (!updatedNote.includes('WMS:')) {
		updatedNote += ` | WMS: ${[`vychystal=${signature(picker)}`, ...mods].join(', ')}`;
	}

	let newPohodaOrderId = order.pohodaOrderId;

	// Step 1: Update the order in Pohoda BEFORE creating vydejka (Pohoda order.xsd requires delete+add)
	try {
		const getOrdXml = envelope(
			`getord-${order.id}`,
			`<lst:listOrderRequest version="2.0" orderVersion="2.0" orderType="receivedOrder">
				<lst:requestOrder>
					<ftr:filter>
						<ftr:id>${order.pohodaOrderId}</ftr:id>
					</ftr:filter>
				</lst:requestOrder>
			</lst:listOrderRequest>`
		);
		const { raw } = await pohodaRequest(getOrdXml);
		const lstOrderMatch = raw.match(/<lst:order version="2\.0">([\s\S]*?)<\/lst:order>/);
		if (lstOrderMatch && !/<ord:linkedDocuments>/.test(lstOrderMatch[1])) {
			let inner = lstOrderMatch[1];

			// Strip export-only tags so inner becomes valid ord:order import XML
			inner = inner
				.replace(/<ord:id>\d+<\/ord:id>/g, '')
				.replace(/<ord:myIdentity>[\s\S]*?<\/ord:myIdentity>/g, '')
				.replace(/<ord:isDelivered>[\s\S]*?<\/ord:isDelivered>/g, '')
				.replace(/<ord:permanentDocument>[\s\S]*?<\/ord:permanentDocument>/g, '')
				.replace(/<ord:lock1>[\s\S]*?<\/ord:lock1>/g, '')
				.replace(/<ord:lock2>[\s\S]*?<\/ord:lock2>/g, '')
				.replace(/<ord:markRecord>[\s\S]*?<\/ord:markRecord>/g, '')
				.replace(/<ord:delivered>[^<]*<\/ord:delivered>/g, '')
				.replace(/<ord:rateVAT[^>]*>/g, '<ord:rateVAT>')
				.replace(/<ord:orderSummary>[\s\S]*?<\/ord:orderSummary>/g, '')
				.replace(/<ord:linkedDocuments>[\s\S]*?<\/ord:linkedDocuments>/g, '')
				.replace(
					/<typ:stockItem>[\s\S]*?<typ:ids>([^<]+)<\/typ:ids>[\s\S]*?<\/typ:stockItem>/g,
					'<typ:stockItem><typ:ids>$1</typ:ids></typ:stockItem>'
				)
				.replace(/<ord:isExecuted>false<\/ord:isExecuted>/, '<ord:isExecuted>true</ord:isExecuted>');

			if (/<ord:intNote>[\s\S]*?<\/ord:intNote>/.test(inner)) {
				inner = inner.replace(
					/<ord:intNote>[\s\S]*?<\/ord:intNote>/,
					`<ord:intNote>${esc(updatedNote)}</ord:intNote>`
				);
			} else {
				inner = inner.replace(
					/<\/ord:orderHeader>/,
					`<ord:intNote>${esc(updatedNote)}</ord:intNote></ord:orderHeader>`
				);
			}

			// Apply removed or swapped items inside <ord:orderDetail>
			const modQueue = order.items
				.filter((i) => i.removed || i.originalProduct != null)
				.map((i) => ({
					origCode: (i.originalProduct ?? i.product).code,
					removed: i.removed,
					newCode: i.product.code,
					newName: i.product.name,
					used: false
				}));

			if (modQueue.length > 0) {
				inner = inner.replace(/<ord:orderItem>([\s\S]*?)<\/ord:orderItem>/g, (fullItem, itemInner) => {
					const codeMatch =
						itemInner.match(/<ord:code>([^<]+)<\/ord:code>/) ??
						itemInner.match(/<typ:ids>([^<]+)<\/typ:ids>/);
					const itemCode = codeMatch?.[1]?.trim();
					if (!itemCode) return fullItem;
					const mod = modQueue.find((m) => !m.used && m.origCode === itemCode);
					if (!mod) return fullItem;
					mod.used = true;
					if (mod.removed) {
						return ''; // Delete item from Pohoda order
					}
					let updatedItem = itemInner
						.replace(/<ord:text>[\s\S]*?<\/ord:text>/, `<ord:text>${esc(mod.newName)}</ord:text>`)
						.replace(/<ord:code>[\s\S]*?<\/ord:code>/, `<ord:code>${esc(mod.newCode)}</ord:code>`)
						.replace(
							/<typ:stockItem><typ:ids>[^<]+<\/typ:ids><\/typ:stockItem>/,
							`<typ:stockItem><typ:ids>${esc(mod.newCode)}</typ:ids></typ:stockItem>`
						);
					if (/<ord:note>[\s\S]*?<\/ord:note>/.test(updatedItem)) {
						updatedItem = updatedItem.replace(
							/<ord:note>[\s\S]*?<\/ord:note>/,
							`<ord:note>${esc(`Zaměněno za ${mod.origCode}`)}</ord:note>`
						);
					}
					return `<ord:orderItem>${updatedItem}</ord:orderItem>`;
				});
			}

			const ns = Object.entries(NS)
				.map(([k, v]) => `xmlns:${k}="${v}"`)
				.join(' ');
			const replaceOrdXml = `<?xml version="1.0" encoding="Windows-1250"?>
<dat:dataPack version="2.0" id="ordupd-${order.id}" ico="${esc(env.POHODA_ICO ?? '')}" application="WMS" note="WMS order update" ${ns}>
	<dat:dataPackItem version="2.0" id="orddel-${order.id}">
		<ord:order version="2.0">
			<ord:actionType>
				<ord:delete>
					<ftr:filter agenda="prijate_objednavky">
						<ftr:id>${order.pohodaOrderId}</ftr:id>
					</ftr:filter>
				</ord:delete>
			</ord:actionType>
		</ord:order>
	</dat:dataPackItem>
	<dat:dataPackItem version="2.0" id="ordadd-${order.id}">
		<ord:order version="2.0">${inner}</ord:order>
	</dat:dataPackItem>
</dat:dataPack>`;
			const { pack } = await pohodaRequest(replaceOrdXml);
			const addResp = (pack?.responsePackItem ?? []).find((ri: any) => ri['@_id'] === `ordadd-${order.id}`);
			const newId = parseInt(str(addResp?.orderResponse?.producedDetails?.id));
			if (Number.isFinite(newId) && newId > 0) {
				newPohodaOrderId = newId;
			}
		}
	} catch (e) {
		console.warn('Pohoda order header/items update warning:', e);
	}

	// Step 2: Create Výdejka in Pohoda
	const activePickedItems = order.items.filter((i) => !i.removed && i.pickedQty > 0);
	let producedId = '';
	if (activePickedItems.length > 0) {
		const mode = env.POHODA_VYDEJKA_MODE || 'link';
		const links =
			mode === 'link'
				? `<vyd:links><typ:link><typ:sourceAgenda>receivedOrder</typ:sourceAgenda><typ:sourceDocument><typ:number>${esc(order.orderNumber)}</typ:number></typ:sourceDocument></typ:link></vyd:links>`
				: '';
		const items =
			mode === 'items'
				? activePickedItems
						.map(
							(i) =>
								`<vyd:vydejkaItem><vyd:quantity>${i.pickedQty}</vyd:quantity><vyd:stockItem><typ:stockItem><typ:ids>${esc(i.product.code)}</typ:ids></typ:stockItem></vyd:stockItem></vyd:vydejkaItem>`
						)
						.join('')
				: '';
		const xml = envelope(
			`vyd${order.id}`,
			`<vyd:vydejka version="2.0">${links}<vyd:vydejkaHeader><vyd:date>${today()}</vyd:date><vyd:text>${esc(`Výdej k obj. ${order.orderNumber} (WMS${picker ? ', ' + picker : ''})`)}</vyd:text><vyd:partnerIdentity><typ:address><typ:company>${esc(order.customerName)}</typ:company></typ:address></vyd:partnerIdentity></vyd:vydejkaHeader>${items ? `<vyd:vydejkaDetail>${items}</vyd:vydejkaDetail>` : ''}</vyd:vydejka>`
		);
		const { item } = await pohodaRequest(xml);
		producedId = str(item?.vydejkaResponse?.producedDetails?.id);
	}

	await db
		.update(orders)
		.set({
			pohodaOrderId: newPohodaOrderId,
			intNote: updatedNote,
			shoptetStatus: 'Vyřizena',
			status: 'SYNCED_TO_POHODA',
			pohodaNote: `Výdejka ID ${producedId || 'OK'} · stav=Vyřizena`
		})
		.where(eq(orders.id, orderId));
	return { producedId, updatedNote };
}

export type PosCheckoutItem = {
	code: string;
	name: string;
	qty: number;
	unitPriceWithVat: number;
	vatRate: number;
};

/** Creates a receivedOrder in Pohoda from a POS sale */
export async function createPosOrderInPohoda(input: {
	paymentMethod: 'cash' | 'qr';
	tier: string;
	customerName?: string;
	items: PosCheckoutItem[];
	operatorCode?: string | null;
	/** original sale time (queued sales) */
	soldAt?: Date;
}) {
	if (!input.items.length) throw new Error('Košík je prázdný');
	const payLabel = input.paymentMethod === 'cash' ? 'Hotově' : 'QR / Kartou';
	const payType = input.paymentMethod === 'cash' ? 'cash' : 'draft';
	const customer = input.customerName?.trim() || 'Pokladna (Koncový zákazník)';

	const orderItemsXml = input.items
		.map((it) => {
			const rateVat = it.vatRate >= 20 ? 'high' : it.vatRate > 0 ? 'low' : 'none';
			return `<ord:orderItem>
				<ord:text>${esc(it.name)}</ord:text>
				<ord:quantity>${it.qty}</ord:quantity>
				<ord:unit>ks</ord:unit>
				<ord:payVAT>true</ord:payVAT>
				<ord:rateVAT>${rateVat}</ord:rateVAT>
				<ord:homeCurrency>
					<typ:unitPrice>${it.unitPriceWithVat.toFixed(2)}</typ:unitPrice>
				</ord:homeCurrency>
				<ord:code>${esc(it.code)}</ord:code>
				<ord:stockItem>
					<typ:stockItem>
						<typ:ids>${esc(it.code)}</typ:ids>
					</typ:stockItem>
				</ord:stockItem>
			</ord:orderItem>`;
		})
		.join('\n');

	const xml = envelope(
		`pos-${Date.now()}`,
		`<ord:order version="2.0">
			<ord:orderHeader>
				<ord:orderType>receivedOrder</ord:orderType>
				<ord:date>${today()}</ord:date>
				<ord:text>${esc(`Prodej na pokladně (${payLabel})`)}</ord:text>
				<ord:partnerIdentity>
					<typ:address>
						<typ:name>${esc(customer)}</typ:name>
					</typ:address>
				</ord:partnerIdentity>
				<ord:paymentType>
					<typ:paymentType>${payType}</typ:paymentType>
				</ord:paymentType>
				<ord:isExecuted>false</ord:isExecuted>
				<ord:intNote>${esc(`POS Chainway | Hladina: ${input.tier.toUpperCase()} | Platba: ${payLabel} | WMS: prodal=${signature(input.operatorCode, input.soldAt)}`)}</ord:intNote>
			</ord:orderHeader>
			<ord:orderDetail>
				${orderItemsXml}
			</ord:orderDetail>
		</ord:order>`
	);

	const { item } = await pohodaRequest(xml);
	const details = item?.orderResponse?.producedDetails;
	const producedId = str(details?.id);
	const producedNumber = str(details?.number);

	return { producedId, producedNumber };
}

/** Saves a POS sale into the local queue when Pohoda mServer is offline */
export async function enqueuePosOrder(input: {
	paymentMethod: 'cash' | 'qr';
	tier: string;
	items: PosCheckoutItem[];
	operatorCode?: string | null;
}) {
	const totalWithVat = input.items.reduce((s, i) => s + i.unitPriceWithVat * i.qty, 0);
	const [row] = await db
		.insert(posQueue)
		.values({
			paymentMethod: input.paymentMethod,
			tier: input.tier,
			operatorCode: input.operatorCode ?? null,
			totalWithVat,
			itemsJson: JSON.stringify(input.items),
			syncedToPohoda: false
		})
		.returning();
	return row;
}

/** Flushes all queued POS sales to Pohoda */
export async function pushQueuedPosSalesToPohoda() {
	const pending = await getPendingChangesForPohoda();
	const results: { id: number; orderNumber: string; totalWithVat: number }[] = [];
	for (const sale of pending.posSales) {
		const res = await createPosOrderInPohoda({
			paymentMethod: sale.paymentMethod,
			tier: sale.tier,
			items: sale.items,
			operatorCode: sale.operatorCode,
			soldAt: sale.createdAt
		});
		const numStr = res.producedNumber || res.producedId || 'OK';
		await db
			.update(posQueue)
			.set({ syncedToPohoda: true, pohodaOrderNumber: numStr })
			.where(eq(posQueue.id, sale.id));
		results.push({ id: sale.id, orderNumber: numStr, totalWithVat: sale.totalWithVat });
	}
	return results;
}

export type ReceivingItem = {
	productId: number;
	code: string;
	name: string;
	qty: number;
	purchasingPrice: number;
	vatRate: number;
};

/** Creates a Příjemka (pri:prijemka) in Pohoda */
export async function createPrijemkaInPohoda(input: {
	partnerName: string;
	note?: string | null;
	items: ReceivingItem[];
	operatorCode?: string | null;
	/** original receiving time (queued příjemky) */
	receivedAt?: Date;
}) {
	if (!input.items.length) throw new Error('Příjemka neobsahuje žádné položky');
	const partner = input.partnerName.trim() || 'Dodavatel';
	const text = input.note?.trim()
		? `Příjem zboží – ${input.note.trim()}`
		: `Příjem zboží (${partner})`;

	const itemsXml = input.items
		.map((it) => {
			const rateVat = it.vatRate >= 20 ? 'high' : it.vatRate > 0 ? 'low' : 'none';
			return `<pri:prijemkaItem>
				<pri:text>${esc(it.name)}</pri:text>
				<pri:quantity>${it.qty}</pri:quantity>
				<pri:unit>ks</pri:unit>
				<pri:payVAT>false</pri:payVAT>
				<pri:rateVAT>${rateVat}</pri:rateVAT>
				<pri:homeCurrency>
					<typ:unitPrice>${Number(it.purchasingPrice || 0).toFixed(2)}</typ:unitPrice>
				</pri:homeCurrency>
				<pri:code>${esc(it.code)}</pri:code>
				<pri:stockItem>
					<typ:stockItem>
						<typ:ids>${esc(it.code)}</typ:ids>
					</typ:stockItem>
				</pri:stockItem>
			</pri:prijemkaItem>`;
		})
		.join('\n');

	const xml = envelope(
		`pri-${Date.now()}`,
		`<pri:prijemka version="2.0">
			<pri:prijemkaHeader>
				<pri:date>${today()}</pri:date>
				<pri:text>${esc(text)}</pri:text>
				<pri:partnerIdentity>
					<typ:address>
						<typ:company>${esc(partner)}</typ:company>
					</typ:address>
				</pri:partnerIdentity>
				<pri:intNote>${esc(`Naskenováno přes WMS čtečku${input.note ? ' | ' + input.note : ''} | WMS: přijal=${signature(input.operatorCode, input.receivedAt)}`)}</pri:intNote>
			</pri:prijemkaHeader>
			<pri:prijemkaDetail>
				${itemsXml}
			</pri:prijemkaDetail>
		</pri:prijemka>`
	);

	const { item } = await pohodaRequest(xml);
	const details = item?.prijemkaResponse?.producedDetails;
	const producedId = str(details?.id);
	const producedNumber = str(details?.number);

	return { producedId, producedNumber };
}

/** Saves a Příjemka into the local queue when Pohoda is offline (or for later sync) */
export async function enqueuePrijemka(input: {
	partnerName: string;
	note?: string | null;
	items: ReceivingItem[];
	operatorCode?: string | null;
}) {
	const totalPcs = input.items.reduce((s, i) => s + i.qty, 0);
	if (input.partnerName.trim()) {
		await db
			.insert(partners)
			.values({ name: input.partnerName.trim() })
			.onConflictDoNothing();
	}
	const [row] = await db
		.insert(receivingQueue)
		.values({
			partnerName: input.partnerName.trim() || 'Dodavatel',
			note: input.note?.trim() || null,
			operatorCode: input.operatorCode ?? null,
			totalPcs,
			itemsJson: JSON.stringify(input.items),
			syncedToPohoda: false
		})
		.returning();
	return row;
}

/** Flushes all queued Příjemky to Pohoda */
export async function pushQueuedPrijemkyToPohoda() {
	const pending = await getPendingChangesForPohoda();
	const results: { id: number; partnerName: string; docNumber: string; totalPcs: number }[] = [];
	for (const p of pending.prijemky) {
		const res = await createPrijemkaInPohoda({
			partnerName: p.partnerName,
			note: p.note,
			items: p.items,
			operatorCode: p.operatorCode,
			receivedAt: p.createdAt
		});
		const numStr = res.producedNumber || res.producedId || 'OK';
		await db
			.update(receivingQueue)
			.set({ syncedToPohoda: true, pohodaDocNumber: numStr })
			.where(eq(receivingQueue.id, p.id));
		results.push({ id: p.id, partnerName: p.partnerName, docNumber: numStr, totalPcs: p.totalPcs });
	}
	return results;
}

