import { json } from '@sveltejs/kit';
import { DEVICE_COOKIE, enrollDevice } from '$lib/server/devices';

export const POST = async ({ request, cookies }) => {
	const { code } = await request.json().catch(() => ({ code: '' }));
	const res = await enrollDevice(String(code ?? '').trim());
	if (!res) {
		await new Promise((r) => setTimeout(r, 600));
		return json({ ok: false, error: 'Neplatný nebo prošlý kód' }, { status: 400 });
	}
	cookies.set(DEVICE_COOKIE, res.token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: false,
		maxAge: 60 * 60 * 24 * 365 * 5
	});
	return json({ ok: true, name: res.name });
};
