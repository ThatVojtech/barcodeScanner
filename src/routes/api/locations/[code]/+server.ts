import { json } from '@sveltejs/kit';
import { getLocation, parseLocation } from '$lib/warehouse/layout';
import { placeProduct, productsAt } from '$lib/server/locations';
import { logActivity } from '$lib/server/auth';

export const GET = async ({ params }) => {
	const code = parseLocation(params.code);
	if (!code) return json({ ok: false, error: `Neznámá pozice: ${params.code}` }, { status: 404 });
	return json({ ok: true, code, label: getLocation(code)!.label, items: await productsAt(code) });
};

/** Put a product here: { barcode } (box EAN = box) or { productId, unit } */
export const POST = async ({ params, request, locals }) => {
	const b = await request.json().catch(() => ({}));
	try {
		const r = await placeProduct({
			location: params.code,
			barcode: b.barcode ? String(b.barcode) : undefined,
			productId: b.productId ? Number(b.productId) : undefined,
			unit: b.unit === 'krabice' ? 'krabice' : 'kus',
			operatorCode: locals.operator?.code ?? null
		});
		if (r.ok && r.added) await logActivity(locals.operator, 'loc_add', r.location, { product: r.product.code, unit: r.unit });
		return json(r.ok ? { ...r, items: await productsAt(r.location) } : r);
	} catch (e) {
		return json({ ok: false, message: (e as Error).message });
	}
};
