import { json } from '@sveltejs/kit';
import { agentTokenOk, takeNextJob } from '$lib/server/printing';

/**
 * Print agent: "anything to print?" → { job: { id, kind, data } | null }
 * Windows PowerShell 5.1 reads a JSON answer without charset as Latin-1, which garbled č/ř/ě on
 * labels – so every non-ASCII character is sent as a \uXXXX escape (decoded correctly by any JSON reader).
 */
export const GET = async ({ url, request }) => {
	if (!agentTokenOk(request.headers.get('x-agent-token'))) return json({ ok: false, error: 'bad token' }, { status: 403 });
	const job = await takeNextJob({ printer: url.searchParams.get('printer'), host: url.searchParams.get('host') });
	const body = JSON.stringify({ ok: true, job: job ? { id: job.id, kind: job.kind, title: job.title, data: job.data } : null }).replace(
		/[\u007f-￿]/g,
		(c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')
	);
	return new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8' } });
};
