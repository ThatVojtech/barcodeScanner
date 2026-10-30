import { json } from '@sveltejs/kit';
import { syncStockFromPohoda } from '$lib/server/pohoda';
import { logActivity } from '$lib/server/auth';

const run = async ({ locals }: { locals: App.Locals }) => {
	const t = Date.now();
	try {
		const res = await syncStockFromPohoda();
		await logActivity(locals.operator, 'pohoda_sync_stock', null, { received: res.received, newBarcodes: res.newBarcodes });
		return json({ ok: true, ...res, ms: Date.now() - t });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
export const POST = run;
export const GET = run;
