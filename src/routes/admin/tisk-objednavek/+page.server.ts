import { fail } from '@sveltejs/kit';
import { inArray } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { orders } from '$lib/server/db/schema';
import { printList, setSupplierText, supplierText } from '$lib/server/orderSheet';

export const load = async () => ({ list: await printList(), supplier: await supplierText(false), supplierB2b: await supplierText(true) });

const ids = (v: FormDataEntryValue | null) =>
	String(v ?? '')
		.split(',')
		.map(Number)
		.filter((n) => Number.isInteger(n) && n > 0);

export const actions = {
	/** "Netisknout" – the order won't come up for printing again (until it is put back) */
	skip: async ({ request }) => {
		const list = ids((await request.formData()).get('ids'));
		if (!list.length) return fail(400, { msg: 'Nic nevybráno' });
		await db.update(orders).set({ printSkip: true }).where(inArray(orders.id, list));
		return { msg: `Skryto: ${list.length}` };
	},
	unskip: async ({ request }) => {
		const list = ids((await request.formData()).get('ids'));
		await db.update(orders).set({ printSkip: false }).where(inArray(orders.id, list));
		return { msg: 'Vráceno k tisku' };
	},
	supplier: async ({ request }) => {
		const f = await request.formData();
		await setSupplierText(String(f.get('text') ?? ''), false);
		await setSupplierText(String(f.get('textB2b') ?? ''), true);
		return { msg: '✔ Hlavička uložena' };
	}
};
