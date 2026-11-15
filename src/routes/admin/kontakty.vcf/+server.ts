import { allContacts, vcard } from '$lib/server/contacts';

/** All customer contacts as one .vcf file (admin login is enough – for importing into a phone or Outlook) */
export const GET = async () => {
	const text = (await allContacts()).map((r) => vcard(r).trim()).join('\r\n');
	const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });
	return new Response(text + '\r\n', {
		headers: { 'content-type': 'text/vcard; charset=utf-8', 'content-disposition': `attachment; filename="zakaznici-wms-${day}.vcf"` }
	});
};
