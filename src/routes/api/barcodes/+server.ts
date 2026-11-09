import { json } from '@sveltejs/kit';
import { ChecksumError, learnBarcode } from '$lib/server/wms';
import { checkPohodaStatus, pushBarcodesToPohoda } from '$lib/server/pohoda';

import { logActivity } from '$lib/server/auth';

export const POST = async ({ request, locals }) => {
	try {
		const b = await request.json();
		const multiplier = Number(b.multiplier) || 1;
		const row = await learnBarcode({
			barcode: String(b.barcode),
			productId: Number(b.productId),
			multiplier,
			label: b.label,
			allowBadChecksum: b.allowBadChecksum === true
		});

		let syncedImmediately = false;
		let queuedForPohoda = false;
		const pohodaOnline = await checkPohodaStatus();

		if (multiplier === 1) {
			if (pohodaOnline) {
				try {
					await pushBarcodesToPohoda([row.id]);
					syncedImmediately = true;
				} catch {
					queuedForPohoda = true;
				}
			} else {
				queuedForPohoda = true;
			}
		}

		await logActivity(locals.operator, 'ean_add', row.barcode, {
			productId: row.productId,
			multiplier,
			label: row.label,
			pohoda: syncedImmediately ? 'zapsáno' : queuedForPohoda ? 'fronta' : 'jen WMS'
		});
		return json({ ok: true, row, pohodaOnline, syncedImmediately, queuedForPohoda });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message, checksum: e instanceof ChecksumError }, { status: 400 });
	}
};
