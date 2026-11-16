import { and, eq, gte, lt, type SQL } from 'drizzle-orm';
import { activityLog } from './db/schema';

export const ACTION_LABELS: Record<string, string> = {
	login: 'Přihlášení',
	shift_start: 'Příchod do práce',
	shift_end: 'Odchod z práce',
	shift_edit: 'Docházka upravena v adminu',
	invoice: 'Faktura z výdejky',
	labels_print: 'Tisk českých popisků',
	label_link: 'Popisek přiřazen k produktu',
	order_prices: 'Ceny objednávky na míru',
	logout: 'Odhlášení',
	pick_scan: 'Vychystávání – pípnutí',
	pick_fill: 'Vychystávání – doplnit vše',
	pick_reset: 'Vychystávání – vynulovat',
	pick_qty: 'Vychystávání – ruční počet',
	pick_remove: 'Vychystávání – vyřazení',
	pick_restore: 'Vychystávání – vrácení',
	pick_swap: 'Vychystávání – záměna',
	pick_revert: 'Vychystávání – zpět záměna',
	order_complete: 'Objednávka dokončena',
	order_reopen: 'Objednávka vrácena do vychystávání',
	prijemka_reopen: 'Příjemka vrácena k úpravě',
	receiving: 'Příjemka',
	pos_sale: 'Prodej (POS)',
	ean_add: 'EAN přidán',
	ean_edit: 'EAN upraven',
	ean_delete: 'EAN smazán',
	pohoda_push: 'Odeslání fronty do Pohody',
	pohoda_sync_orders: 'Stažení objednávek',
	orders_print_skip: 'Tisk objednávek – netisknout',
	pohoda_sync_stock: 'Stažení skladu',
	catalog_sync: 'Stažení ceníku (e-shop + B2B)',
	price_update: 'Prodejní cena přepsána v Pohodě',
	card_payment: 'Platba kartou (terminál)',
	card_closing: 'Uzávěrka terminálu',
	shipment_create: 'Zásilka vytvořena (štítek)',
	shipment_reprint: 'Štítek vytištěn znovu',
	shipment_cancel: 'Zásilka zrušena',
	gym_order: 'Fitko – objednávka (QR)',
	gym_cash: 'Fitko – hotově',
	order_done_manual: 'Objednávka uzavřena (výdejka ručně v Pohodě)'
};

/** Log filter from query params (?op=JN&action=pick_scan&from=2026-10-01&to=2026-10-30), default last 7 days */
export function logFilter(url: URL) {
	const op = url.searchParams.get('op') ?? '';
	const action = url.searchParams.get('action') ?? '';
	const from = url.searchParams.get('from') || new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
	const to = url.searchParams.get('to') || new Date().toISOString().slice(0, 10);
	const where: SQL[] = [
		gte(activityLog.createdAt, new Date(`${from}T00:00:00`)),
		lt(activityLog.createdAt, new Date(new Date(`${to}T00:00:00`).getTime() + 864e5))
	];
	if (op) where.push(eq(activityLog.operatorCode, op));
	if (action) where.push(eq(activityLog.action, action));
	return { op, action, from, to, where: and(...where) };
}

export const pragueTime = (d: Date) =>
	d.toLocaleString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
