import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { labels } from '$lib/server/db/schema';

/** one label's text for the preview (admin only – the whole /admin is behind the login) */
export const GET = async ({ params }) => {
	const [l] = await db.select({ id: labels.id, title: labels.title, source: labels.source, paras: labels.paras }).from(labels).where(eq(labels.id, Number(params.id))).limit(1);
	return l ? json({ ok: true, label: l }) : json({ ok: false, error: 'Popisek nenalezen' }, { status: 404 });
};
