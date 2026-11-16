import { json } from '@sveltejs/kit';
import { deliveryDetail, trackNumber } from '$lib/server/deliveries';

/** GET ?number=Z1234567890[&order=26900194] – a parcel number typed / scanned by hand (only read at the carrier) */
export const GET = async ({ url }) => {
	const r = await trackNumber(url.searchParams.get('number') ?? '', url.searchParams.get('order') || undefined);
	if (!r.ok) return json(r);
	return json({ ok: true, delivery: await deliveryDetail({ parcelId: r.parcelId }) });
};
