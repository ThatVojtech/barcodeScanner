/**
 * Customer address book for phones (CardDAV, read-only): every phone number from orders in Pohoda.
 * Filled whenever orders are downloaded ("⟳ Pohoda"); the phone (DAVx⁵ on Android) syncs it, so an
 * incoming call shows who it is.
 */
import { createHash } from 'node:crypto';
import { asc, sql } from 'drizzle-orm';
import { db } from './db';
import { customerContacts } from './db/schema';

/** "+420 777 123 456" / "777123456" / "00420…" → "+420777123456"; null when it isn't a phone number */
export function normalizePhone(raw: string) {
	let n = (raw ?? '').replace(/[^\d+]/g, '');
	if (n.startsWith('00')) n = '+' + n.slice(2);
	if (/^\d{9}$/.test(n)) n = '+420' + n;
	return /^\+\d{9,15}$/.test(n) ? n : null;
}

export type ContactInput = {
	phones: string[];
	company: string;
	name: string;
	email: string;
	street: string;
	city: string;
	zip: string;
	ico: string;
	order: string;
	date: string;
};

/** Stores contacts; for a number used in several orders the newest order wins */
export async function upsertContacts(list: ContactInput[]) {
	const byPhone = new Map<string, ContactInput>();
	for (const c of list)
		for (const p of c.phones) {
			const n = normalizePhone(p);
			if (!n) continue;
			const prev = byPhone.get(n);
			if (!prev || c.date >= prev.date) byPhone.set(n, c);
		}
	const rows = [...byPhone].map(([phone, c]) => ({
		phone,
		company: c.company || null,
		name: c.name || null,
		email: c.email || null,
		street: c.street || null,
		city: c.city || null,
		zip: c.zip || null,
		ico: c.ico || null,
		lastOrder: c.order || null,
		lastOrderDate: c.date || null,
		updatedAt: new Date()
	}));
	for (let i = 0; i < rows.length; i += 300) {
		await db
			.insert(customerContacts)
			.values(rows.slice(i, i + 300))
			.onConflictDoUpdate({
				target: customerContacts.phone,
				// an older order never overwrites a newer one
				where: sql`coalesce(${customerContacts.lastOrderDate}, '') <= excluded.last_order_date`,
				set: {
					company: sql`excluded.company`,
					name: sql`excluded.name`,
					email: sql`excluded.email`,
					street: sql`excluded.street`,
					city: sql`excluded.city`,
					zip: sql`excluded.zip`,
					ico: sql`excluded.ico`,
					lastOrder: sql`excluded.last_order`,
					lastOrderDate: sql`excluded.last_order_date`,
					updatedAt: sql`excluded.updated_at`
				}
			});
	}
	return rows.length;
}

export const allContacts = () => db.select().from(customerContacts).orderBy(asc(customerContacts.phone));
export const contactCount = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(customerContacts))[0].n;

type Row = Awaited<ReturnType<typeof allContacts>>[number];

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');

/** vCard 3.0. A company shows as "Firma Jméno Příjmení" (first name = company, last name = contact person). */
export function vcard(c: Row) {
	const uid = 'wms-' + c.phone.replace('+', '');
	const company = (c.company ?? '').trim();
	const person = (c.name ?? '').trim();
	let given: string, family: string;
	if (company) {
		given = company;
		family = person.toLowerCase() === company.toLowerCase() ? '' : person;
	} else {
		const parts = person.split(/\s+/);
		family = parts.length > 1 ? parts.pop()! : '';
		given = parts.join(' ') || person || c.phone;
	}
	const fn = [given, family].filter(Boolean).join(' ');
	const note = [c.ico ? `IČO ${c.ico}` : '', c.lastOrder ? `Poslední objednávka ${c.lastOrder}${c.lastOrderDate ? ` (${c.lastOrderDate})` : ''}` : '', 'Zákazník – WMS']
		.filter(Boolean)
		.join(' · ');
	const lines = [
		'BEGIN:VCARD',
		'VERSION:3.0',
		`UID:${uid}`,
		`FN:${esc(fn)}`,
		`N:${esc(family)};${esc(given)};;;`,
		...(company ? [`ORG:${esc(company)}`] : []),
		`TEL;TYPE=CELL:${c.phone}`,
		...(c.email ? [`EMAIL;TYPE=WORK:${esc(c.email)}`] : []),
		...(c.street || c.city ? [`ADR;TYPE=WORK:;;${esc(c.street ?? '')};${esc(c.city ?? '')};;${esc(c.zip ?? '')};CZ`] : []),
		`NOTE:${esc(note)}`,
		'CATEGORIES:Zákazníci WMS',
		'END:VCARD'
	];
	return lines.join('\r\n') + '\r\n';
}

export const etagOf = (text: string) => '"' + createHash('sha1').update(text).digest('hex').slice(0, 20) + '"';
