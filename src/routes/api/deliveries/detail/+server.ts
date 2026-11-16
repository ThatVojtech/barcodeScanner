import { json } from '@sveltejs/kit';
import { deliveryDetail } from '$lib/server/deliveries';

/** GET ?order=26900194 or ?parcel=12 – one delivery with the carrier's history (asked fresh) */
export const GET = async ({ url }) => {
	const d = await deliveryDetail({ orderNumber: url.searchParams.get('order') ?? undefined, parcelId: Number(url.searchParams.get('parcel')) || undefined });
	return d ? json({ ok: true, delivery: d }) : json({ ok: false, error: 'Nenalezeno' }, { status: 404 });
};
