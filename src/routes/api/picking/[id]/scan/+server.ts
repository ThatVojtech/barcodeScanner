import { json } from '@sveltejs/kit';
import {
	scanForOrder,
	resetLine,
	fillLine,
	setLineQty,
	removeOrderItem,
	restoreOrderItem,
	swapOrderItem,
	revertSwapOrderItem,
	getOrder
} from '$lib/server/wms';
import { logActivity } from '$lib/server/auth';

export const POST = async ({ params, request, locals }) => {
	const id = Number(params.id);
	const b = await request.json();
	let result: { ok?: boolean; message?: string } = { ok: true };
	let action: string;
	let details: Record<string, unknown> = {};

	if (b.resetItemId) {
		action = 'pick_reset';
		details = { itemId: Number(b.resetItemId) };
		await resetLine(id, Number(b.resetItemId));
	} else if (b.fillItemId) {
		action = 'pick_fill';
		details = { itemId: Number(b.fillItemId) };
		await fillLine(id, Number(b.fillItemId));
	} else if (b.qtyItemId) {
		action = 'pick_qty';
		details = { itemId: Number(b.qtyItemId), qty: Number(b.qty) };
		result = await setLineQty(id, Number(b.qtyItemId), Number(b.qty));
	} else if (b.removeItemId) {
		action = 'pick_remove';
		details = { itemId: Number(b.removeItemId) };
		result = await removeOrderItem(id, Number(b.removeItemId));
	} else if (b.restoreItemId) {
		action = 'pick_restore';
		details = { itemId: Number(b.restoreItemId) };
		result = await restoreOrderItem(id, Number(b.restoreItemId));
	} else if (b.revertSwapItemId) {
		action = 'pick_revert';
		details = { itemId: Number(b.revertSwapItemId) };
		result = await revertSwapOrderItem(id, Number(b.revertSwapItemId));
	} else if (b.swapItemId) {
		action = 'pick_swap';
		result = await swapOrderItem(id, Number(b.swapItemId), {
			newProductId: b.newProductId ? Number(b.newProductId) : undefined,
			barcode: b.barcode ? String(b.barcode) : undefined
		});
	} else {
		action = 'pick_scan';
		details = { barcode: String(b.barcode), count: Math.max(1, Number(b.count) || 1) };
		result = await scanForOrder(id, String(b.barcode), Math.max(1, Number(b.count) || 1));
	}

	const order = await getOrder(id);
	await logActivity(locals.operator, action, order?.orderNumber ?? `#${id}`, {
		...details,
		ok: result.ok !== false,
		message: result.message
	});
	return json({ ...result, order });
};
