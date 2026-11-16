import { json } from '@sveltejs/kit';
import { queueOrderPrint, sheetsFor } from '$lib/server/orderPrint';
import { queueA4 } from '$lib/server/printing';

/** the same as /api/orders-print for the admin on a PC (not a scanner): GET ?sheets=…, POST { orderId, pages } */
export const GET = async ({ url }) => {
	const ids = (url.searchParams.get('sheets') ?? '').split(',').map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
	try {
		return json({ ok: true, ...(await sheetsFor(ids)) });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
export const POST = async ({ request }) => {
	const b = await request.json().catch(() => ({}));
	try {
		// test page from Tiskárny: no order behind it
		if (b.test && Array.isArray(b.pages) && b.pages.length === 1) return json({ ok: true, job: (await queueA4('Testovací objednávka', { pages: [String(b.pages[0])], orderIds: [] })).id });
		return json({ ok: true, job: await queueOrderPrint(Number(b.orderId), b.pages, Number(b.copies) || 1) });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 400 });
	}
};
