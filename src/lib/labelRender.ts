/**
 * Draws a Czech product label (popisek) into a canvas – the same picture is shown as the preview and
 * sent to the label printer (TJ45, 60 × 60 mm). The font size is the largest that fits the whole text.
 * First paragraph = product name (bold, a bit bigger); bold parts like "Složení:" stay bold.
 */
export type LabelPara = { t: string; b: boolean }[];

export type LabelSize = { wMm: number; hMm: number; dpi: number; marginMm?: number };
export const LABEL_SIZE: LabelSize = { wMm: 60, hMm: 60, dpi: 203, marginMm: 1.5 };

const FONT = 'Arial, Helvetica, "Liberation Sans", Roboto, sans-serif';
const PT = 25.4 / 72; // mm per point

type Word = { t: string; b: boolean; w: number; space: number };
type Line = { words: Word[]; title: boolean };

function layout(ctx: CanvasRenderingContext2D, paras: LabelPara[], px: number, maxW: number) {
	const font = (b: boolean, title: boolean) => `${b || title ? 'bold ' : ''}${title ? px * 1.15 : px}px ${FONT}`;
	const lines: Line[] = [];
	const paraEnds: number[] = [];
	paras.forEach((para, pi) => {
		const title = pi === 0;
		// words keep their bold flag; a space belongs to the word before it
		const words: Word[] = [];
		for (const part of para) {
			ctx.font = font(part.b, title);
			const space = ctx.measureText(' ').width;
			// a space at the start of a part belongs to the word before it
			if (/^\s/.test(part.t) && words.length && !words[words.length - 1].space) words[words.length - 1].space = space;
			for (const m of part.t.matchAll(/(\S+)(\s*)/g)) {
				let t = m[1];
				// a very long word: split by characters
				while (ctx.measureText(t).width > maxW && t.length > 1) {
					let n = t.length - 1;
					while (n > 1 && ctx.measureText(t.slice(0, n)).width > maxW) n--;
					words.push({ t: t.slice(0, n), b: part.b, w: ctx.measureText(t.slice(0, n)).width, space: 0 });
					t = t.slice(n);
				}
				words.push({ t, b: part.b, w: ctx.measureText(t).width, space: m[2] ? space : 0 });
			}
		}
		let line: Word[] = [];
		let x = 0;
		for (const w of words) {
			if (line.length && x + w.w > maxW) {
				lines.push({ words: line, title });
				line = [];
				x = 0;
			}
			line.push(w);
			x += w.w + w.space;
		}
		if (line.length) lines.push({ words: line, title });
		paraEnds.push(lines.length);
	});
	return { lines, paraEnds };
}

/** Height of the laid-out text in px */
const heightOf = (lines: Line[], paraEnds: number[], px: number) =>
	lines.reduce((h, l) => h + (l.title ? px * 1.15 : px) * 1.12, 0) + (paraEnds.length - 1) * px * 0.25;

export function renderLabel(canvas: HTMLCanvasElement, paras: LabelPara[], size: LabelSize = LABEL_SIZE) {
	const dots = (mm: number) => Math.round((mm / 25.4) * size.dpi);
	const W = dots(size.wMm);
	const H = dots(size.hMm);
	const m = dots(size.marginMm ?? 1.5);
	canvas.width = W;
	canvas.height = H;
	const ctx = canvas.getContext('2d')!;
	const maxW = W - 2 * m;
	const maxH = H - 2 * m;
	// largest font (in px) that fits: binary search between 2.5 pt and 14 pt
	const pxOfPt = (pt: number) => (pt * PT * size.dpi) / 25.4;
	let lo = pxOfPt(2.5);
	let hi = pxOfPt(14);
	let fit = layout(ctx, paras, lo, maxW);
	let px = lo;
	for (let i = 0; i < 14; i++) {
		const mid = (lo + hi) / 2;
		const l = layout(ctx, paras, mid, maxW);
		if (heightOf(l.lines, l.paraEnds, mid) <= maxH) {
			lo = mid;
			fit = l;
			px = mid;
		} else hi = mid;
	}
	const overflow = heightOf(fit.lines, fit.paraEnds, px) > maxH;

	ctx.fillStyle = '#fff';
	ctx.fillRect(0, 0, W, H);
	ctx.fillStyle = '#000';
	ctx.textBaseline = 'alphabetic';
	let y = m;
	let li = 0;
	fit.paraEnds.forEach((end, pi) => {
		for (; li < end; li++) {
			const line = fit.lines[li];
			const lh = (line.title ? px * 1.15 : px) * 1.12;
			y += lh;
			let x = m;
			for (const w of line.words) {
				ctx.font = `${w.b || line.title ? 'bold ' : ''}${line.title ? px * 1.15 : px}px ${FONT}`;
				ctx.fillText(w.t, x, y - lh * 0.22);
				x += w.w + w.space;
			}
		}
		if (pi < fit.paraEnds.length - 1) y += px * 0.25;
	});
	// thermal printers print only black or white: hard threshold gives crisp letters
	const img = ctx.getImageData(0, 0, W, H);
	const d = img.data;
	for (let i = 0; i < d.length; i += 4) {
		const v = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11 < 150 ? 0 : 255;
		d[i] = d[i + 1] = d[i + 2] = v;
		d[i + 3] = 255;
	}
	ctx.putImageData(img, 0, 0);
	return { fontPt: Math.round(((px * 25.4) / size.dpi / PT) * 10) / 10, overflow };
}

/** PNG (base64, without the data: prefix) of the label for the printer */
export function labelPng(paras: LabelPara[], size: LabelSize = LABEL_SIZE) {
	const c = document.createElement('canvas');
	const info = renderLabel(c, paras, size);
	return { png: c.toDataURL('image/png').split(',')[1], ...info };
}
