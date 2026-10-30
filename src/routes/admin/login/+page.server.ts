import { fail, redirect } from '@sveltejs/kit';
import { ADMIN_COOKIE, adminPasswordMatches, createAdminSession } from '$lib/server/auth';

export const load = async ({ locals }) => {
	if (locals.isAdmin) redirect(303, '/admin');
};

export const actions = {
	default: async ({ request, cookies }) => {
		const password = String((await request.formData()).get('password') ?? '');
		if (!adminPasswordMatches(password)) {
			await new Promise((r) => setTimeout(r, 500));
			return fail(401, { error: 'Špatné heslo' });
		}
		cookies.set(ADMIN_COOKIE, await createAdminSession(), {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: false,
			maxAge: 60 * 60 * 12
		});
		redirect(303, '/admin');
	}
};
