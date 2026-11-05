import { json } from '@sveltejs/kit';
import { createDraft, listOpenDrafts } from '$lib/server/receiving';
import { logActivity } from '$lib/server/auth';

/** Open (unfinished) shared příjemky */
export const GET = async () => json(await listOpenDrafts());

export const POST = async ({ request, locals }) => {
	const b = await request.json().catch(() => ({}));
	const row = await createDraft({ partnerName: b.partnerName, note: b.note }, locals.operator);
	await logActivity(locals.operator, 'receiving_draft', `rozpracovaná #${row.id}`, { partner: row.partnerName });
	return json({ ok: true, draft: row });
};
