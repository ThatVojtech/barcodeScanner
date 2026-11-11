/**
 * Minimal read-only CardDAV server (RFC 6352) for the customer address book.
 * Enough for DAVx⁵ on Android and iOS: discovery (/.well-known/carddav → principal → home → book),
 * PROPFIND listing with ETags, REPORT addressbook-multiget/query, GET of single vCards.
 * Login: user "wms", password CARDDAV_PASSWORD from .env.
 */
import { timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { allContacts, etagOf, vcard } from './contacts';

const ROOT = '/dav/';
const PRINCIPAL = '/dav/principal/';
const HOME = '/dav/addressbooks/';
const BOOK = '/dav/addressbooks/zakaznici/';
const NS = 'xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav" xmlns:cs="http://calendarserver.org/ns/"';

const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function authorized(header: string | null) {
	const want = env.CARDDAV_PASSWORD ?? '';
	if (!want || !header?.startsWith('Basic ')) return false;
	const [user, ...rest] = Buffer.from(header.slice(6), 'base64').toString('utf8').split(':');
	const pass = Buffer.from(rest.join(':'));
	const w = Buffer.from(want);
	return user === 'wms' && pass.length === w.length && timingSafeEqual(pass, w);
}

async function book() {
	const rows = await allContacts();
	const cards = rows.map((r) => {
		const text = vcard(r);
		return { href: `${BOOK}wms-${r.phone.replace('+', '')}.vcf`, text, etag: etagOf(text) };
	});
	return { cards, ctag: etagOf(cards.map((c) => c.etag).join('')).replace(/"/g, '') };
}

const response = (href: string, props: string) =>
	`<d:response><d:href>${x(href)}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;

const multistatus = (inner: string) =>
	new Response(`<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus ${NS}>${inner}</d:multistatus>`, {
		status: 207,
		headers: { 'content-type': 'application/xml; charset=utf-8', DAV: '1, 3, addressbook' }
	});

const principalProps = `<d:current-user-principal><d:href>${PRINCIPAL}</d:href></d:current-user-principal><card:addressbook-home-set><d:href>${HOME}</d:href></card:addressbook-home-set><d:principal-URL><d:href>${PRINCIPAL}</d:href></d:principal-URL>`;
const readOnly = `<d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set>`;

function bookProps(ctag: string) {
	return (
		`<d:resourcetype><d:collection/><card:addressbook/></d:resourcetype><d:displayname>Zákazníci WMS</d:displayname>` +
		`<card:addressbook-description>Zákazníci z objednávek (jen pro čtení)</card:addressbook-description>` +
		`<cs:getctag>${ctag}</cs:getctag><d:getetag>"${ctag}"</d:getetag>` +
		`<d:supported-report-set><d:supported-report><d:report><card:addressbook-multiget/></d:report></d:supported-report><d:supported-report><d:report><card:addressbook-query/></d:report></d:supported-report></d:supported-report-set>` +
		readOnly +
		principalProps
	);
}

const cardProps = (c: { etag: string }, withData: string | null) =>
	`<d:getetag>${x(c.etag)}</d:getetag><d:getcontenttype>text/vcard; charset=utf-8</d:getcontenttype><d:resourcetype/>${withData !== null ? `<card:address-data>${x(withData)}</card:address-data>` : ''}`;

export async function handleDav(request: Request, path: string): Promise<Response> {
	if (path.startsWith('/.well-known/carddav')) return new Response(null, { status: 301, headers: { Location: ROOT } });
	if (request.method === 'OPTIONS')
		return new Response(null, { headers: { DAV: '1, 3, addressbook', Allow: 'OPTIONS, GET, HEAD, PROPFIND, REPORT' } });
	if (!authorized(request.headers.get('authorization')))
		return new Response('Přihlas se (uživatel wms)', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="WMS kontakty", charset="UTF-8"' } });

	const p = path.endsWith('/') || path.endsWith('.vcf') ? path : path + '/';
	const depth = request.headers.get('depth') ?? '0';

	if (request.method === 'GET' || request.method === 'HEAD') {
		if (!p.endsWith('.vcf')) return new Response('Adresář zákazníků WMS (CardDAV)', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
		const c = (await book()).cards.find((k) => k.href === p);
		if (!c) return new Response('Nenalezeno', { status: 404 });
		return new Response(request.method === 'HEAD' ? null : c.text, { headers: { 'content-type': 'text/vcard; charset=utf-8', ETag: c.etag } });
	}

	if (request.method === 'PROPFIND') {
		if (p === ROOT || p === PRINCIPAL) {
			const type = p === PRINCIPAL ? '<d:resourcetype><d:collection/><d:principal/></d:resourcetype>' : '<d:resourcetype><d:collection/></d:resourcetype>';
			return multistatus(response(p, type + '<d:displayname>WMS</d:displayname>' + principalProps));
		}
		if (p === HOME) {
			let out = response(HOME, '<d:resourcetype><d:collection/></d:resourcetype>' + principalProps);
			if (depth !== '0') out += response(BOOK, bookProps((await book()).ctag));
			return multistatus(out);
		}
		if (p === BOOK) {
			const b = await book();
			let out = response(BOOK, bookProps(b.ctag));
			if (depth !== '0') for (const c of b.cards) out += response(c.href, cardProps(c, null));
			return multistatus(out);
		}
		if (p.startsWith(BOOK) && p.endsWith('.vcf')) {
			const c = (await book()).cards.find((k) => k.href === p);
			return c ? multistatus(response(c.href, cardProps(c, null))) : new Response(null, { status: 404 });
		}
		return new Response(null, { status: 404 });
	}

	if (request.method === 'REPORT' && p === BOOK) {
		const body = await request.text();
		const b = await book();
		const wantData = /address-data/.test(body);
		let cards = b.cards;
		if (/addressbook-multiget/.test(body)) {
			const hrefs = new Set([...body.matchAll(/<(?:\w+:)?href>([^<]+)<\/(?:\w+:)?href>/g)].map((m) => decodeURIComponent(m[1].trim()).replace(/^https?:\/\/[^/]+/, '')));
			cards = b.cards.filter((c) => hrefs.has(c.href));
		}
		return multistatus(cards.map((c) => response(c.href, cardProps(c, wantData ? c.text : null))).join(''));
	}

	// read-only: phones must not change the shop's contacts
	return new Response('Adresář je jen pro čtení', { status: 403 });
}
