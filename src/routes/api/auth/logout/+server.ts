import { json } from '@sveltejs/kit';
import { OPERATOR_COOKIE, deleteSession, logActivity } from '$lib/server/auth';

/** Called on manual logout and via navigator.sendBeacon when the PDA screen locks */
export const POST = async ({ cookies, locals }) => {
	if (locals.operator) await logActivity(locals.operator, 'logout');
	await deleteSession(cookies.get(OPERATOR_COOKIE));
	cookies.delete(OPERATOR_COOKIE, { path: '/' });
	return json({ ok: true });
};
