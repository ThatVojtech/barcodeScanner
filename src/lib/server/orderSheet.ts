/**
 * Printed order (A4, laid out like Shoptet's "Přehled objednávek"): everything read fresh from the
 * order in Pohoda (read only). Orders in EUR are printed in EUR.
 */
import { asc, eq } from 'drizzle-orm';
import { db } from './db';
import { appMeta, orders } from './db/schema';
import { fetchPohodaOrderRaw } from './pohoda';
import { pragueDay } from './shifts';

export type SheetLine = {
	text: string;
	note: string;
	code: string;
	qty: number;
	unit: string;
	/** without VAT, per piece, before / after the line discount */
	unitPrice: number;
	discount: number;
	unitAfter: number;
	/** line totals */
	base: number;
	vatRate: number;
	vat: number;
	total: number;
	isStock: boolean;
};
export type OrderSheet = {
	id: number;
	number: string;
	date: string;
	isB2b: boolean;
	currency: string;
	customer: { company: string; name: string; street: string; city: string; zip: string; country: string; ico: string; dic: string; email: string; phone: string };
	delivery: { company: string; name: string; street: string; city: string; zip: string; country: string } | null;
	payment: string;
	note: string;
	lines: SheetLine[];
	base: number;
	vat: number;
	round: number;
	toPay: number;
};

const COUNTRY: Record<string, string> = { CZ: 'Česká republika', SK: 'Slovensko', DE: 'Německo', AT: 'Rakousko', PL: 'Polsko', HU: 'Maďarsko' };
const dec = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const tag = (x: string, t: string) => dec(x.match(new RegExp(`<${t}(?:\\s[^>]*)?>([^<]*)</${t}>`))?.[1] ?? '').trim();
const block = (x: string, t: string) => x.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1] ?? '';
const num = (s: string) => {
	const n = parseFloat(s);
	return Number.isFinite(n) ? n : 0;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

function address(b: string) {
	const c = tag(b, 'typ:ids');
	return {
		company: tag(b, 'typ:company'),
		name: tag(b, 'typ:name'),
		street: [tag(b, 'typ:street'), tag(b, 'typ:number')].filter(Boolean).join(' '),
		city: tag(b, 'typ:city'),
		zip: tag(b, 'typ:zip'),
		country: COUNTRY[c] ?? c
	};
}

export function parseOrderSheet(id: number, isB2b: boolean, inner: string): OrderSheet {
	const head = block(inner, 'ord:orderHeader');
	const party = block(head, 'ord:partnerIdentity');
	const bill = block(party, 'typ:address');
	const ship = block(party, 'typ:shipToAddress');
	const sum = block(inner, 'ord:orderSummary');
	const sumForeign = block(sum, 'ord:foreignCurrency');
	const currency = tag(block(sumForeign, 'typ:currency'), 'typ:ids') || 'CZK';
	const foreign = currency !== 'CZK';
	const priceBlock = (x: string) => block(x, foreign ? 'ord:foreignCurrency' : 'ord:homeCurrency');

	const lines: SheetLine[] = [];
	for (const m of inner.matchAll(/<ord:orderItem>([\s\S]*?)<\/ord:orderItem>/g)) {
		const it = m[1];
		const qty = num(tag(it, 'ord:quantity'));
		const pb = priceBlock(it);
		const rate = num(it.match(/<ord:rateVAT value="([\d.]+)"/)?.[1] ?? '0');
		const discount = num(tag(it, 'ord:discountPercentage'));
		const payVat = tag(it, 'ord:payVAT') === 'true';
		const base = num(tag(pb, 'typ:price'));
		const vat = num(tag(pb, 'typ:priceVAT'));
		const total = num(tag(pb, 'typ:priceSum')) || base + vat;
		const unitAfter = qty ? base / qty : 0;
		const listed = num(tag(pb, 'typ:unitPrice'));
		const unitPrice = discount >= 100 ? (payVat ? listed / (1 + rate / 100) : listed) : discount > 0 ? unitAfter / (1 - discount / 100) : unitAfter;
		lines.push({
			text: tag(it, 'ord:text'),
			note: tag(it, 'ord:note'),
			code: tag(it, 'ord:code'),
			qty,
			unit: tag(it, 'ord:unit'),
			unitPrice: r2(unitPrice),
			discount,
			unitAfter: r2(unitAfter),
			base: r2(base),
			vatRate: rate,
			vat: r2(vat),
			total: r2(total),
			isStock: /<ord:stockItem>/.test(it)
		});
	}
	const base = r2(lines.reduce((s, l) => s + l.base, 0));
	const vat = r2(lines.reduce((s, l) => s + l.vat, 0));
	const round = num(tag(block(foreign ? sumForeign : block(sum, 'ord:homeCurrency'), 'typ:round'), 'typ:priceRound'));
	const delivery = ship ? address(ship) : null;
	const b = address(bill);
	return {
		id,
		number: tag(head, 'ord:numberOrder') || tag(block(head, 'ord:number'), 'typ:numberRequested'),
		date: tag(head, 'ord:date'),
		isB2b,
		currency,
		customer: {
			...b,
			ico: tag(bill, 'typ:ico'),
			dic: tag(bill, 'typ:dic'),
			email: tag(bill, 'typ:email') || tag(ship, 'typ:email'),
			phone: tag(bill, 'typ:mobilPhone') || tag(bill, 'typ:phone') || tag(ship, 'typ:mobilPhone') || tag(ship, 'typ:phone')
		},
		delivery: delivery && (delivery.street || delivery.name || delivery.company) ? delivery : null,
		payment: tag(block(head, 'ord:paymentType'), 'typ:ids'),
		note: tag(head, 'ord:note'),
		lines,
		base,
		vat,
		round,
		toPay: r2(lines.reduce((s, l) => s + l.total, 0) + round)
	};
}

/** the sheets of these WMS orders, in the given order; orders Pohoda doesn't know are reported */
export async function orderSheets(ids: number[]) {
	const sheets: OrderSheet[] = [];
	const missing: string[] = [];
	for (const id of ids) {
		const [o] = await db.select({ pohodaOrderId: orders.pohodaOrderId, orderNumber: orders.orderNumber, isB2b: orders.isB2b }).from(orders).where(eq(orders.id, id)).orderBy(asc(orders.id)).limit(1);
		if (!o) continue;
		const inner = await fetchPohodaOrderRaw(o.pohodaOrderId);
		if (!inner) missing.push(o.orderNumber);
		else sheets.push(parseOrderSheet(id, o.isB2b, inner));
	}
	return { sheets, missing };
}

/** the supplier box (first line bold) – editable on the print page */
export const SUPPLIER_DEFAULT = [
	'Fit pro sport s.r.o.',
	'Divadelní 758/27',
	'73701 Český Těšín',
	'Česká republika',
	'',
	'IČ (CIN): 08410976',
	'DIČ (VAT number): CZ08410976',
	'Spisová značka: C 79457 - Krajský soud v Ostravě',
	'',
	'Telefon: +420 737 517 112',
	'E-mail: info@fit-house.cz',
	'https://www.fit-house.cz'
].join('\n');

const supplierKey = (b2b: boolean) => (b2b ? 'order_print_supplier_b2b' : 'order_print_supplier');
export async function supplierText(b2b = false): Promise<string> {
	const [r] = await db.select().from(appMeta).where(eq(appMeta.key, supplierKey(b2b))).limit(1);
	if (r?.value) return r.value;
	// B2B without its own header uses the B2C one
	return b2b ? supplierText(false) : SUPPLIER_DEFAULT;
}
export async function setSupplierText(text: string, b2b = false) {
	const value = text.replace(/\r/g, '').trim().slice(0, 2000) || SUPPLIER_DEFAULT;
	await db.insert(appMeta).values({ key: supplierKey(b2b), value }).onConflictDoUpdate({ target: appMeta.key, set: { value } });
}

/** open orders (not sent to Pohoda yet) with their print state; "to print" = never printed, or printed on an earlier day and still open */
export async function printList() {
	const today = pragueDay(new Date());
	const rows = await db
		.select({
			id: orders.id,
			orderNumber: orders.orderNumber,
			customerName: orders.customerName,
			isB2b: orders.isB2b,
			status: orders.status,
			orderDate: orders.orderDate,
			extraLines: orders.extraLines,
			currency: orders.currency,
			printedAt: orders.printedAt,
			printCount: orders.printCount,
			printSkip: orders.printSkip
		})
		.from(orders);
	return rows
		.filter((r) => r.status !== 'SYNCED_TO_POHODA')
		.map((r) => {
			const printedDay = r.printedAt ? pragueDay(r.printedAt) : null;
			return {
				...r,
				printedAt: r.printedAt?.toISOString() ?? null,
				printedToday: printedDay === today,
				toPrint: !r.printSkip && printedDay !== today
			};
		})
		.sort((a, b) => (a.orderDate ?? '').localeCompare(b.orderDate ?? '') || a.orderNumber.localeCompare(b.orderNumber));
}
