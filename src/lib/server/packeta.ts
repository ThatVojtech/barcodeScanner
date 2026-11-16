/**
 * Zásilkovna / Packeta – REST (XML) API https://www.zasilkovna.cz/api/rest (methods as in api/soap.wsdl):
 * createPacket makes the packet (addressId = výdejní místo, or the carrier id for delivery to an address,
 * e.g. 106 = Zásilkovna domů CZ), packetLabelZpl returns the label for our 203 dpi Zebra,
 * cancelPacket cancels it before it is handed over. One packet = one parcel.
 */
import { env } from '$env/dynamic/private';
import { splitStreet } from '$lib/server/gls';

const URL_ = () => env.PACKETA_API_URL || 'https://www.zasilkovna.cz/api/rest';

export const packetaEnabled = () => Boolean(env.PACKETA_API_PASSWORD);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dec = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const tag = (x: string, t: string) => x.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1];

/** error names from Packeta in words */
const FAULT: Record<string, string> = {
	IncorrectApiPasswordFault: 'Zásilkovna odmítla API heslo – zkontroluj PACKETA_API_PASSWORD v .env',
	PacketAttributesFault: 'Zásilkovna nepřijala údaje zásilky',
	PacketIdFault: 'zásilka v Zásilkovně neexistuje',
	CancelNotAllowedFault: 'zásilku už nejde zrušit (je předaná nebo na cestě)',
	NotSupportedFault: 'tohle Zásilkovna u této zásilky neumí'
};
const ATTR: Record<string, string> = {
	addressId: 'výdejní místo',
	weight: 'váha',
	value: 'hodnota',
	cod: 'dobírka',
	phone: 'telefon',
	email: 'e-mail',
	name: 'jméno',
	surname: 'příjmení',
	street: 'ulice',
	houseNumber: 'číslo domu',
	city: 'město',
	zip: 'PSČ',
	number: 'číslo objednávky',
	eshop: 'odesílatel (PACKETA_SENDER)'
};

export class PacketaError extends Error {
	constructor(
		msg: string,
		public fault: string
	) {
		super(msg);
	}
}

function xml(obj: Record<string, unknown>): string {
	return Object.entries(obj)
		.filter(([, v]) => v !== undefined && v !== null && v !== '')
		.map(([k, v]) => `<${k}>${typeof v === 'object' ? xml(v as Record<string, unknown>) : esc(String(v))}</${k}>`)
		.join('');
}

async function call(method: string, body: Record<string, unknown>): Promise<string> {
	if (!packetaEnabled()) throw new Error('Zásilkovna není nastavená v .env (PACKETA_API_PASSWORD)');
	const res = await fetch(URL_(), {
		method: 'POST',
		headers: { 'Content-Type': 'text/xml; charset=utf-8' },
		body: `<?xml version="1.0" encoding="utf-8"?><${method}>${xml({ apiPassword: env.PACKETA_API_PASSWORD, ...body })}</${method}>`,
		signal: AbortSignal.timeout(60_000)
	});
	const text = await res.text();
	if (!res.ok) throw new Error(`Zásilkovna HTTP ${res.status}: ${text.slice(0, 200)}`);
	if (tag(text, 'status') !== 'ok') {
		const fault = tag(text, 'fault') ?? '';
		const attrs = [...(tag(text, 'detail') ?? '').matchAll(/<fault>\s*<name>([^<]*)<\/name>\s*<fault>([^<]*)<\/fault>\s*<\/fault>/g)].map(
			(m) => `${ATTR[m[1]] ?? m[1]}: ${dec(m[2])}`
		);
		const base = FAULT[fault] ?? dec(tag(text, 'string') ?? fault ?? 'neznámá chyba');
		throw new PacketaError(attrs.length ? `${base} – ${attrs.join('; ')}` : base, fault);
	}
	return tag(text, 'result') ?? '';
}

export type PacketaRecipient = { name: string; company: string; street: string; city: string; zip: string; country: string; phone: string; email: string };

/** "Jan Novák" → Jan / Novák; one word → name and surname the same (Packeta wants both) */
export function splitName(full: string) {
	const p = full.trim().replace(/\s+/g, ' ').split(' ');
	if (p.length === 1) return { name: p[0], surname: p[0] };
	return { name: p.slice(0, -1).join(' '), surname: p[p.length - 1] };
}

/** Creates the packet and returns its id, the number on the label (Z 123 4567 890) and the ZPL label */
export async function createPacket(p: {
	reference: string;
	addressId: number;
	home: boolean;
	recipient: PacketaRecipient;
	cod: number;
	value: number;
	weightKg: number;
	/** CZK, or EUR for the Slovak e-shop */
	currency?: string;
}) {
	if (!p.addressId) throw new Error('V dopravě chybí číslo výdejního místa Zásilkovny – zásilku vytvoř v Zásilkovně ručně');
	if (!p.recipient.phone && !p.recipient.email) throw new Error('Zásilkovna potřebuje telefon nebo e-mail zákazníka – doplň ho v Pohodě');
	const nm = splitName(p.recipient.name);
	const home = p.home
		? (() => {
				const st = splitStreet(p.recipient.street);
				if (!st.number) throw new Error(`V adrese „${p.recipient.street}“ chybí číslo domu – oprav adresu v Pohodě`);
				return { street: st.street.slice(0, 64), houseNumber: (st.number + st.info).slice(0, 16), city: p.recipient.city.slice(0, 32), zip: p.recipient.zip.replace(/\s/g, '') };
			})()
		: {};
	const result = await call('createPacket', {
		packetAttributes: {
			number: p.reference.slice(0, 24),
			name: nm.name.slice(0, 32),
			surname: nm.surname.slice(0, 32),
			company: p.recipient.company.slice(0, 32),
			email: p.recipient.email,
			phone: p.recipient.phone.replace(/\s/g, '').slice(0, 20),
			addressId: p.addressId,
			cod: p.cod > 0 ? p.cod.toFixed(2) : undefined,
			currency: p.currency || 'CZK',
			value: Math.max(1, p.value).toFixed(2),
			weight: p.weightKg.toFixed(3),
			eshop: env.PACKETA_SENDER || undefined,
			...home
		}
	});
	const id = tag(result, 'id');
	if (!id) throw new Error('Zásilkovna zásilku nevytvořila (bez odpovědi)');
	const barcodeText = tag(result, 'barcodeText') ?? tag(result, 'barcode') ?? id;
	let zpl: string | null = null;
	let labelError: string | null = null;
	try {
		zpl = await labelZpl(id);
	} catch (e) {
		labelError = (e as Error).message;
	}
	return { packetId: id, barcode: barcodeText, zpl, labelError };
}

/** ZPL label; for a packet handed to another carrier (some home deliveries) that carrier's label */
export async function labelZpl(packetId: string): Promise<string> {
	let raw: string;
	try {
		raw = await call('packetLabelZpl', { packetId, dpi: 203 });
	} catch (e) {
		if (!(e instanceof PacketaError) || e.fault === 'IncorrectApiPasswordFault' || e.fault === 'PacketIdFault') throw e;
		const courierNumber = await call('packetCourierNumber', { packetId });
		raw = await call('packetCourierLabelZpl', { packetId, courierNumber, dpi: 203 });
	}
	const text = dec(raw.trim());
	if (text.includes('^XA')) return text;
	const b64 = Buffer.from(text, 'base64').toString('utf8');
	if (b64.includes('^XA')) return b64;
	throw new Error('Zásilkovna nevrátila štítek pro Zebru (ZPL)');
}

/** Cancels a packet not handed over yet */
export async function cancelPacket(packetId: string) {
	await call('cancelPacket', { packetId });
}

/** "Z 123 4567 890" / "Z1234567890" / "1234567890" → packet id "1234567890" */
export const packetIdOf = (s: string) => s.replace(/\s/g, '').replace(/^Z/i, '');

/** Status history (newest first) and the current state incl. how long it waits at the pick-up point */
export async function packetTracking(packetId: string) {
	const [hist, cur] = await Promise.all([call('packetTracking', { packetId }), call('packetStatus', { packetId })]);
	const events = [...hist.matchAll(/<record>([\s\S]*?)<\/record>/g)]
		.map((m) => ({
			at: (() => {
				const t = tag(m[1], 'dateTime') ?? '';
				const d = new Date(t);
				return isNaN(d.getTime()) ? t : d.toISOString();
			})(),
			code: tag(m[1], 'statusCode') ?? '',
			text: dec(tag(m[1], 'statusText') ?? tag(m[1], 'codeText') ?? ''),
			place: ''
		}))
		.sort((a, b) => b.at.localeCompare(a.at));
	const code = tag(cur, 'statusCode') ?? events[0]?.code ?? '';
	if (!events.length && code) events.push({ at: new Date().toISOString(), code, text: dec(tag(cur, 'statusText') ?? tag(cur, 'codeText') ?? ''), place: '' });
	return { events, storedUntil: tag(cur, 'storedUntil') ?? null, returning: tag(cur, 'isReturning') === 'true', carrierName: dec(tag(cur, 'carrierName') ?? '') };
}
