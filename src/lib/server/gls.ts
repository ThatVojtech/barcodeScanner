/**
 * GLS Czech Republic – MyGLS API (https://api.mygls.cz/docs/MyGLS_API.pdf):
 * PrintLabels creates the parcel and returns its label; with TypeOfPrinter "ThermoZPL" the label is
 * ZPL for 203 dpi thermal printers (our Zebra GK420d). DeleteLabels cancels a parcel not handed over yet.
 */
import { createHash } from 'node:crypto';
import { env } from '$env/dynamic/private';

const BASE = () => (env.GLS_API_URL || 'https://api.mygls.cz').replace(/\/$/, '');

export const glsEnabled = () => Boolean(env.GLS_USERNAME && env.GLS_PASSWORD && env.GLS_CLIENT_NUMBER);

type Address = {
	Name: string;
	Street: string;
	HouseNumber: string;
	HouseNumberInfo: string;
	City: string;
	ZipCode: string;
	CountryIsoCode: string;
	ContactName: string;
	ContactPhone: string;
	ContactEmail: string;
};

/** "Za Škodovkou 801/1" → street "Za Škodovkou", number "801", info "/1" (GLS wants them apart) */
export function splitStreet(raw: string) {
	const s = raw.trim().replace(/\s+/g, ' ');
	const m = s.match(/^(.*?)[\s,]+(\d+)([^\d\s]\S*)?$/);
	if (m && m[1]) return { street: m[1].replace(/,$/, ''), number: m[2], info: m[3] ?? '' };
	return { street: s, number: '', info: '' };
}

/** GLS errors come as numbers; the common ones in words */
const ERR: Record<number, string> = {
	4: 'chybí PSČ nebo je neplatné',
	5: 'chybí město',
	6: 'chybí ulice',
	8: 'neplatná dobírka',
	13: 'neplatné PSČ pro zemi',
	14: 'neplatná země',
	23: 'číslo domu nesmí být 0',
	31: 'stejný požadavek odeslán 5× za 5 minut',
	33: 'chybí obsah zásilky',
	34: 'neplatný typ tiskárny'
};

async function call(method: string, body: object) {
	if (!glsEnabled()) throw new Error('GLS není nastavené v .env');
	const res = await fetch(`${BASE()}/ParcelService.svc/json/${method}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			Username: env.GLS_USERNAME,
			Password: Array.from(createHash('sha512').update(env.GLS_PASSWORD ?? '', 'utf8').digest()),
			WebshopEngine: 'Custom',
			...body
		}),
		signal: AbortSignal.timeout(60_000)
	});
	if (res.status === 401) throw new Error('GLS odmítl přihlášení – zkontroluj GLS_USERNAME / GLS_PASSWORD v .env');
	const text = await res.text();
	if (!res.ok) throw new Error(`GLS HTTP ${res.status}: ${text.slice(0, 200)}`);
	return JSON.parse(text);
}

function errorsText(list: { ErrorCode: number; ErrorDescription: string }[] | null | undefined) {
	return (list ?? []).map((e) => `${ERR[e.ErrorCode] ?? e.ErrorDescription} (GLS ${e.ErrorCode})`).join('; ');
}

const sender = (): Address => {
	const st = splitStreet(env.GLS_SENDER_STREET ?? '');
	return {
		Name: env.GLS_SENDER_NAME ?? '',
		Street: st.street,
		HouseNumber: st.number,
		HouseNumberInfo: st.info,
		City: env.GLS_SENDER_CITY ?? '',
		ZipCode: (env.GLS_SENDER_ZIP ?? '').replace(/\s/g, ''),
		CountryIsoCode: env.GLS_SENDER_COUNTRY || 'CZ',
		ContactName: env.GLS_SENDER_NAME ?? '',
		ContactPhone: env.GLS_SENDER_PHONE ?? '',
		ContactEmail: env.GLS_SENDER_EMAIL ?? ''
	};
};

export type GlsRecipient = { name: string; street: string; city: string; zip: string; country: string; phone: string; email: string };

/** Creates the parcel at GLS and returns its numbers and the ZPL label (for all packages) */
export async function createGlsParcel(p: { reference: string; recipient: GlsRecipient; packages: number; cod: number; currency?: string; content: string }) {
	const st = splitStreet(p.recipient.street);
	if (!st.number) throw new Error(`V adrese „${p.recipient.street}“ chybí číslo domu – oprav adresu v Pohodě`);
	const delivery: Address = {
		Name: p.recipient.name.slice(0, 80),
		Street: st.street,
		HouseNumber: st.number,
		HouseNumberInfo: st.info,
		City: p.recipient.city,
		ZipCode: p.recipient.zip.replace(/\s/g, ''),
		CountryIsoCode: p.recipient.country || 'CZ',
		ContactName: p.recipient.name.slice(0, 80),
		ContactPhone: p.recipient.phone,
		ContactEmail: p.recipient.email
	};
	// FlexDelivery: GLS e-mails/texts the customer about the delivery (needs the e-mail)
	const services = p.recipient.email ? [{ Code: 'FDS', FDSParameter: { Value: p.recipient.email } }] : [];
	const parcel = {
		ClientNumber: Number(env.GLS_CLIENT_NUMBER),
		ClientReference: p.reference,
		Count: Math.max(1, Math.min(99, Math.trunc(p.packages))),
		Content: p.content.slice(0, 40),
		PickupAddress: sender(),
		DeliveryAddress: delivery,
		ServiceList: services,
		...(p.cod > 0 ? { CODAmount: Math.round(p.cod * 100) / 100, CODCurrency: p.currency || 'CZK', CODReference: p.reference } : {})
	};
	const r = await call('PrintLabels', { TypeOfPrinter: 'ThermoZPL', PrintPosition: 1, ShowPrintDialog: false, ParcelList: [parcel] });
	const errs = errorsText(r.PrintLabelsErrorList);
	const info = (r.PrintLabelsInfoList ?? []) as { ParcelId: number; ParcelNumber: number }[];
	if (errs || !info.length) throw new Error(`GLS zásilku nevytvořil: ${errs || 'bez odpovědi'}`);
	const label = Buffer.from(r.Labels ?? []).toString('utf8');
	return {
		parcelId: String(info[0].ParcelId),
		parcelNumbers: info.map((i) => String(i.ParcelNumber)),
		// ZPL for the Zebra; anything else (e.g. PDF) can't be printed raw
		zpl: label.includes('^XA') ? label : null
	};
}

/** Cancels a parcel that hasn't been handed over to GLS yet */
export async function deleteGlsParcel(parcelId: string) {
	const r = await call('DeleteLabels', { ParcelIdList: [Number(parcelId)] });
	const errs = errorsText(r.DeleteLabelsErrorList);
	if (errs) throw new Error(`GLS zásilku nezrušil: ${errs}`);
}

/** "/Date(1794768353447+0100)/" → Date */
export const glsDate = (s: string | null | undefined) => {
	const m = String(s ?? '').match(/\/Date\((-?\d+)/);
	return m ? new Date(Number(m[1])) : null;
};

export type GlsListed = { number: string; reference: string; name: string; city: string; cod: number; printedAt: Date | null };

/** All parcels printed in MyGLS in a period (max 7 days per call) – also those made outside the WMS */
export async function glsParcelList(from: Date, to: Date): Promise<GlsListed[]> {
	const d = (x: Date) => `/Date(${x.getTime()})/`;
	const r = await call('GetParcelList', { PickupDateFrom: null, PickupDateTo: null, PrintDateFrom: d(from), PrintDateTo: d(to) });
	const errs = errorsText(r.GetParcelListErrors);
	if (errs) throw new Error(`GLS seznam zásilek: ${errs}`);
	type Row = {
		ParcelNumber: number;
		ClientReference?: string;
		Parcel?: { ClientReference?: string; DeliveryAddress?: { Name?: string; City?: string }; CODAmount?: number | null; PickupDate?: string };
	};
	return ((r.PrintDataInfoList ?? []) as Row[])
		.filter((x) => x.ParcelNumber)
		.map((x) => ({
			number: String(x.ParcelNumber),
			reference: String(x.ClientReference ?? x.Parcel?.ClientReference ?? '').trim(),
			name: x.Parcel?.DeliveryAddress?.Name ?? '',
			city: x.Parcel?.DeliveryAddress?.City ?? '',
			cod: Number(x.Parcel?.CODAmount ?? 0) || 0,
			printedAt: glsDate(x.Parcel?.PickupDate)
		}));
}

export type TrackEvent = { at: string; code: string; text: string; place: string };

/** Status history of one parcel, newest first (+ the order number it was made for) */
export async function glsTracking(parcelNumber: string) {
	const r = await call('GetParcelStatuses', { ParcelNumber: Number(parcelNumber), ReturnPOD: false, LanguageIsoCode: 'CS' });
	const errs = errorsText(r.GetParcelStatusErrors);
	if (errs) throw new Error(`GLS: ${errs}`);
	type S = { StatusCode: string; StatusDescription: string; StatusDate: string; DepotCity: string | null; StatusInfo: string | null };
	const events: TrackEvent[] = ((r.ParcelStatusList ?? []) as S[])
		.map((s) => ({
			at: glsDate(s.StatusDate)?.toISOString() ?? '',
			code: String(Number(s.StatusCode)),
			text: s.StatusDescription ?? '',
			place: [s.DepotCity, /^\d{1,2}:\d\d-\d{1,2}:\d\d$/.test(s.StatusInfo ?? '') ? `čas ${s.StatusInfo}` : ''].filter(Boolean).join(' · ')
		}))
		.sort((a, b) => b.at.localeCompare(a.at));
	return { reference: String(r.ClientReference ?? ''), events };
}
