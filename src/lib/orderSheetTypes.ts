/** Data of a printed order (shared by the server that reads Pohoda and the browser that draws it) */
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
