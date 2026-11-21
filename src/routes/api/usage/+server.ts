import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { uiUsage } from '$lib/server/db/schema';

const VIA = new Set(['key', 'tap', 'scan', 'back', 'auto']);
const clean = (p: unknown) => {
	const s = String(p ?? '').split('?')[0].slice(0, 80);
	return /^\/[\w\-/[\]]*$/.test(s) ? s : null;
};

/** { path, from, via } – one screen opened on the scanner (sent with sendBeacon, so the body may be text/plain) */
export const POST = async ({ request, locals }) => {
	let b: Record<string, unknown> = {};
	try {
		b = JSON.parse(await request.text());
	} catch {
		return json({ ok: false }, { status: 400 });
	}
	const path = clean(b.path);
	if (!path) return json({ ok: false }, { status: 400 });
	try {
		await db.insert(uiUsage).values({
			operatorCode: locals.operator?.code ?? null,
			path,
			fromPath: clean(b.from),
			via: VIA.has(String(b.via)) ? String(b.via) : 'tap'
		});
	} catch (e) {
		console.warn('usage log failed', e);
	}
	return json({ ok: true });
};
