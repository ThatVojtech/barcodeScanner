import { json } from '@sveltejs/kit';
import { logError } from '$lib/server/errorlog';

/** errors from the scanners' browser (sent by hooks.client.ts / window.onerror) */
export const POST = async ({ request, locals }) => {
	const b = await request
		.text()
		.then((t) => JSON.parse(t.slice(0, 8000)))
		.catch(() => ({}));
	await logError('client', String(b.url ?? ''), { message: String(b.message ?? ''), stack: String(b.stack ?? '') }, {
		kind: String(b.kind ?? ''),
		operator: locals.operator?.code ?? null,
		device: locals.device?.name ?? null,
		ua: request.headers.get('user-agent')?.slice(0, 150) ?? ''
	});
	return json({ ok: true });
};
