import { json } from '@sveltejs/kit';
import { syncOrdersNow } from '$lib/server/orderSync';
import { logActivity } from '$lib/server/auth';

const run = async ({ locals }: { locals: App.Locals }) => {
	const t = Date.now();
	try {
		const res = await syncOrdersNow();
		await logActivity(locals.operator, 'pohoda_sync_orders', null, { imported: res.imported, received: res.received });
		return json({ ok: true, ...res, ms: Date.now() - t });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};
export const POST = run;
export const GET = run;
