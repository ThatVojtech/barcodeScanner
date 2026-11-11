import { json } from '@sveltejs/kit';
import { agentTokenOk, finishJob } from '$lib/server/printing';

/** Print agent: { id, ok, error? } after sending a job to the printer */
export const POST = async ({ request }) => {
	if (!agentTokenOk(request.headers.get('x-agent-token'))) return json({ ok: false, error: 'bad token' }, { status: 403 });
	const b = await request.json().catch(() => ({}));
	await finishJob(Number(b.id), b.ok === true, b.error ? String(b.error) : undefined);
	return json({ ok: true });
};
