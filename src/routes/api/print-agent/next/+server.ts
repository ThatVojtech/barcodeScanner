import { json } from '@sveltejs/kit';
import { agentTokenOk, takeNextJob } from '$lib/server/printing';

/** Print agent: "anything to print?" → { job: { id, kind, data } | null } */
export const GET = async ({ url, request }) => {
	if (!agentTokenOk(request.headers.get('x-agent-token'))) return json({ ok: false, error: 'bad token' }, { status: 403 });
	const job = await takeNextJob({ printer: url.searchParams.get('printer'), host: url.searchParams.get('host') });
	return json({ ok: true, job: job ? { id: job.id, kind: job.kind, title: job.title, data: job.data } : null });
};
