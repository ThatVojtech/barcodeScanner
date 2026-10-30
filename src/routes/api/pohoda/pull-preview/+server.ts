import { json } from '@sveltejs/kit';
import { previewStockFromPohoda } from '$lib/server/pohoda';

const run = async () => {
	const t = Date.now();
	try {
		return json({ ok: true, ...(await previewStockFromPohoda()), ms: Date.now() - t });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 502 });
	}
};

export const GET = run;
export const POST = run;
