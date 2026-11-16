/**
 * Draws a printed order (A4, same layout as the browser print page / Shoptet) on canvases, page by
 * page, for the print agent on the office PC (it prints the pictures 1:1 on A4). Runs in the browser.
 */
import { code128B } from './code128';
import type { OrderSheet } from './orderSheetTypes';

const A4 = { w: 210, h: 297 };
const FONT = 'Arial, Helvetica, sans-serif';

const money = (n: number, cur: string) =>
	`${n.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur === 'CZK' ? 'Kč' : cur === 'EUR' ? '€' : cur}`;
const czDate = (iso: string) => (iso ? new Date(iso + 'T12:00:00').toLocaleDateString('cs-CZ') : '');

/** one order → PNG pages (base64 without the data: prefix) */
export function renderOrderPages(s: OrderSheet, supplier: string[], dpi = 200): string[] {
	const mm = dpi / 25.4;
	const pt = dpi / 72;
	const W = Math.round(A4.w * mm);
	const H = Math.round(A4.h * mm);
	const ML = 8 * mm;
	const MR = W - 8 * mm;
	const BOTTOM = H - 10 * mm;
	const pages: HTMLCanvasElement[] = [];
	let c!: CanvasRenderingContext2D;

	const font = (size: number, bold = false) => (c.font = `${bold ? 'bold ' : ''}${size * pt}px ${FONT}`);
	const text = (t: string, x: number, y: number, align: CanvasTextAlign = 'left') => {
		c.textAlign = align;
		c.fillText(t, x, y);
	};
	const line = (x1: number, y1: number, x2: number, y2: number, w = 1) => {
		c.lineWidth = Math.max(1, w * (dpi / 150));
		c.beginPath();
		c.moveTo(x1, y1);
		c.lineTo(x2, y2);
		c.stroke();
	};
	const wrap = (t: string, width: number) => {
		const out: string[] = [];
		for (const para of t.split('\n')) {
			let cur = '';
			for (const word of para.split(/\s+/).filter(Boolean)) {
				const next = cur ? `${cur} ${word}` : word;
				if (c.measureText(next).width <= width || !cur) cur = next;
				else {
					out.push(cur);
					cur = word;
				}
			}
			out.push(cur);
		}
		return out;
	};
	const newPage = () => {
		const cv = document.createElement('canvas');
		cv.width = W;
		cv.height = H;
		c = cv.getContext('2d')!;
		c.fillStyle = '#fff';
		c.fillRect(0, 0, W, H);
		c.fillStyle = '#000';
		c.strokeStyle = '#000';
		c.textBaseline = 'alphabetic';
		pages.push(cv);
	};

	// ---------- page 1 header
	newPage();
	let y = 10 * mm;
	font(10.5, true);
	text(supplier[0] ?? '', ML, y + 5 * mm);
	text(`Objednávka č. ${s.number}`, ML + (MR - ML) * 0.36, y + 5 * mm);
	// barcode, right aligned
	const bars = code128B(s.number);
	const mod = 0.33 * mm;
	const bw = bars.reduce((a, b) => a + b, 0) * mod;
	let bx = MR - bw;
	bars.forEach((n, i) => {
		if (i % 2 === 0) c.fillRect(bx, y, n * mod, 9 * mm);
		bx += n * mod;
	});
	y += 12 * mm;
	const boxTop = y;
	line(ML, boxTop, MR, boxTop);
	const mid = ML + (MR - ML) / 2;
	const pad = 3 * mm;
	const lh = (size: number) => size * pt * 1.25;

	// left: supplier
	let ly = boxTop + pad + lh(8);
	font(8);
	text('Dodavatel:', ML + pad, ly);
	supplier.forEach((l, i) => {
		if (!l.trim()) {
			ly += 3 * mm;
			return;
		}
		font(9.5, i < 4);
		ly += lh(9.5);
		text(l, ML + pad, ly);
	});
	ly += 3 * mm + lh(9.5);
	font(9.5);
	text(`Datum vystavení: ${new Date().toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' })}`, ML + pad, ly);
	ly += pad;

	// right: order no. + customer box + delivery address
	let ry = boxTop + pad + lh(8.5);
	font(8.5);
	text(`Objednávka č.: ${s.number}`, mid + pad, ry);
	text(`Ze dne: ${czDate(s.date)}`, MR - pad, ry, 'right');
	ry += 2.5 * mm;
	const custTop = ry;
	ry += lh(8);
	font(8);
	text('Příjemce:', mid + pad, ry);
	const cu = s.customer;
	font(9.5, true);
	for (const l of [cu.company, cu.name, cu.street, `${cu.zip} ${cu.city}`.trim(), cu.country].filter(Boolean)) {
		for (const w of wrap(l, MR - mid - 2 * pad)) {
			ry += lh(9.5);
			text(w, mid + pad, ry);
		}
	}
	font(9);
	if (cu.ico) {
		ry += 2 * mm + lh(9);
		text(`IČ: ${cu.ico}${cu.dic ? ` · DIČ: ${cu.dic}` : ''}`, mid + pad, ry);
	}
	ry += 2 * mm;
	font(8.5);
	if (cu.email) {
		ry += lh(8.5);
		text(`E-mail: ${cu.email}`, mid + pad, ry);
	}
	if (cu.phone) {
		ry += lh(8.5);
		text(`Telefon: ${cu.phone}`, mid + pad, ry);
	}
	ry += 2 * mm;
	c.lineWidth = 2 * (dpi / 150);
	c.strokeRect(mid, custTop, MR - mid, ry - custTop);
	ry += lh(8) + 1 * mm;
	font(8);
	text('Doručovací adresa:', mid + pad, ry);
	if (s.delivery) {
		font(9);
		const dl = s.delivery;
		for (const l of [dl.company, dl.name, dl.street, `${dl.zip} ${dl.city}`.trim(), dl.country].filter(Boolean)) {
			ry += lh(9);
			text(l, mid + pad, ry);
		}
	}
	ry += pad;
	const headBottom = Math.max(ly, ry);
	line(mid, boxTop, mid, headBottom);
	line(ML, headBottom, MR, headBottom);
	y = headBottom;

	// ---------- table
	const widths = [33, 7, 10, 6, 10, 9, 6, 8, 11];
	const heads = ['Položky dodávky', 'Množství', 'Cena za m. j.', 'Sleva', 'Cena po slevě', 'Cena', 'DPH %', 'DPH', 'Celková cena vč. DPH'];
	const colX: number[] = [];
	let acc = ML;
	for (const w of widths) {
		colX.push(acc);
		acc += ((MR - ML) * w) / 100;
	}
	const colR = (i: number) => (i + 1 < colX.length ? colX[i + 1] : MR) - 1.5 * mm;
	const cellW = (i: number) => colR(i) - colX[i] - 1.5 * mm;
	const tableHead = () => {
		font(8.5, true);
		const wrapped = heads.map((h, i) => wrap(h, cellW(i) + (i === 0 ? 0 : 1.5 * mm)));
		const rows = Math.max(...wrapped.map((w) => w.length));
		const h = rows * lh(8.5) + 2.4 * mm;
		wrapped.forEach((w, i) => {
			w.forEach((t, k) => {
				const yy = y + 1.2 * mm + (rows - w.length + k + 1) * lh(8.5) - 0.3 * lh(8.5);
				if (i === 0) text(t, colX[0] + 1.5 * mm, yy);
				else text(t, colR(i), yy, 'right');
			});
		});
		y += h;
		line(ML, y, MR, y);
	};
	const boxSides = (top: number, bottom: number) => {
		line(ML, top, ML, bottom);
		line(MR, top, MR, bottom);
	};
	let pageBoxTop = boxTop;
	const continuePage = () => {
		boxSides(pageBoxTop, y);
		line(ML, y, MR, y);
		newPage();
		y = 10 * mm;
		font(9.5, true);
		text(`Objednávka č. ${s.number} – pokračování (strana ${pages.length})`, ML, y + 4 * mm);
		y += 7 * mm;
		pageBoxTop = y;
		line(ML, y, MR, y);
		tableHead();
	};
	tableHead();

	const cur = s.currency;
	const rowFont = 8.5;
	for (const l of s.lines) {
		font(rowFont);
		const nameLines = [
			...wrap(l.text, cellW(0)),
			...(l.note ? wrap(`Varianta: ${l.note}`, cellW(0)) : []),
			...(l.code && l.isStock ? [`Kód: ${l.code}`] : [])
		];
		const h = nameLines.length * lh(rowFont) + 2 * mm;
		if (y + h > BOTTOM - 25 * mm) continuePage();
		font(rowFont);
		const base = y + 1 * mm + lh(rowFont) * 0.85;
		nameLines.forEach((t, k) => text(t, colX[0] + 1.5 * mm, base + k * lh(rowFont)));
		const cells = [
			`${l.qty.toLocaleString('cs-CZ')}${l.unit ? ` ${l.unit}` : ''}`,
			money(l.unitPrice, cur),
			`${l.discount.toLocaleString('cs-CZ')} %`,
			money(l.unitAfter, cur),
			money(l.base, cur),
			`${l.vatRate} %`,
			money(l.vat, cur),
			money(l.total, cur)
		];
		cells.forEach((t, i) => text(t, colR(i + 1), base, 'right'));
		y += h;
	}
	// summary
	if (y + 30 * mm > BOTTOM) continuePage();
	line(ML, y, MR, y);
	font(rowFont);
	let base = y + 1 * mm + lh(rowFont) * 0.85;
	text('Shrnutí', colX[0] + 1.5 * mm, base);
	text(money(s.base, cur), colR(5), base, 'right');
	text(money(s.vat, cur), colR(7), base, 'right');
	text(money(s.toPay - s.round, cur), colR(8), base, 'right');
	y += lh(rowFont) + 2 * mm;
	if (s.round) {
		base = y + 1 * mm + lh(rowFont) * 0.85;
		text('Zaokrouhlení', colX[0] + 1.5 * mm, base);
		text(money(s.round, cur), colR(8), base, 'right');
		y += lh(rowFont) + 2 * mm;
	}
	font(11, true);
	base = y + 1 * mm + lh(11) * 0.85;
	text('K ZAPLACENÍ', colX[0] + 1.5 * mm, base);
	text(money(s.toPay, cur), colR(8), base, 'right');
	y += lh(11) + 2.5 * mm;
	line(ML, y, MR, y);

	// foot
	y += 3 * mm;
	font(9);
	if (s.payment) {
		y += lh(9);
		c.font = `bold ${9 * pt}px ${FONT}`;
		text('Platba:', ML + pad, y);
		const pw = c.measureText('Platba: ').width;
		font(9);
		text(s.payment, ML + pad + pw, y);
	}
	if (s.note) {
		y += 3 * mm;
		const noteLines = wrap(`Poznámka zákazníka: ${s.note}`, MR - ML - 4 * pad);
		const top = y;
		noteLines.forEach((t) => {
			y += lh(9);
			text(t, ML + 2 * pad, y);
		});
		y += 2 * mm;
		c.setLineDash([3 * (dpi / 150), 3 * (dpi / 150)]);
		c.lineWidth = dpi / 150;
		c.strokeRect(ML + pad, top, MR - ML - 2 * pad, y - top);
		c.setLineDash([]);
	}
	// box down to the bottom of the last page
	boxSides(pageBoxTop, BOTTOM);
	line(ML, BOTTOM, MR, BOTTOM);
	font(7);
	text(`Vytištěno z WMS · ${s.isB2b ? 'B2B' : 'B2C'}${pages.length > 1 ? ` · ${pages.length} strany` : ''}`, (ML + MR) / 2, BOTTOM - 3 * mm, 'center');

	return pages.map((p) => p.toDataURL('image/png').split(',')[1]);
}
