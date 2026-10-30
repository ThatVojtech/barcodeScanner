import { json } from '@sveltejs/kit';
import { checkPohodaStatus, getPendingChangesForPohoda } from '$lib/server/pohoda';

export const GET = async () => {
	const [online, pending] = await Promise.all([
		checkPohodaStatus(),
		getPendingChangesForPohoda().catch(() => ({
			barcodes: [],
			posSales: [],
			pickedOrders: [],
			prijemky: []
		}))
	]);
	const pendingCount =
		pending.barcodes.length +
		pending.posSales.length +
		(pending.prijemky?.length ?? 0) +
		(pending.pickedOrders?.length ?? 0);
	return json({
		online,
		pendingCount,
		pendingBarcodes: pending.barcodes.length,
		pendingPosSales: pending.posSales.length,
		pendingPrijemky: pending.prijemky?.length ?? 0,
		pendingPickedOrders: pending.pickedOrders?.length ?? 0
	});
};
