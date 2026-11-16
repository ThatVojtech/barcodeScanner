import { orderSheets, supplierText } from '$lib/server/orderSheet';

export const load = async ({ url }) => {
	const ids = (url.searchParams.get('ids') ?? '')
		.split(',')
		.map(Number)
		.filter((n) => Number.isInteger(n) && n > 0)
		.slice(0, 200);
	try {
		return { ...(await orderSheets(ids)), supplier: await supplierText(false), supplierB2b: await supplierText(true), error: null };
	} catch (e) {
		return { sheets: [], missing: [], supplier: '', supplierB2b: '', error: (e as Error).message };
	}
};
