import { json } from '@sveltejs/kit';
import { OPERATOR_COOKIE, deleteSession, loginWithPin, logActivity } from '$lib/server/auth';
import { ensureShift } from '$lib/server/shifts';

export const POST = async ({ request, cookies }) => {
	const { pin, auto } = await request.json().catch(() => ({ pin: '', auto: false }));
	const res = await loginWithPin(String(pin ?? '').trim());
	if (!res) {
		// auto = PDA tries after every digit; only a confirmed (OK) attempt is slowed down
		if (!auto) await new Promise((r) => setTimeout(r, 400));
		return json({ ok: false, error: 'Neplatný PIN' }, { status: 401 });
	}
	await deleteSession(cookies.get(OPERATOR_COOKIE)); // replace a previous session on this device
	cookies.set(OPERATOR_COOKIE, res.token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: false, // the PDA talks plain http on the LAN
		maxAge: 60 * 60 * 24
	});
	await logActivity(res.operator, 'login');
	// the first login of the day starts the working time (later logins after the screen lock just continue it)
	const { shift, started } = await ensureShift(res.operator).catch(() => ({ shift: null, started: false }));
	return json({ ok: true, operator: { code: res.operator.code, name: res.operator.name }, shiftStart: shift?.startAt ?? null, shiftStarted: started });
};
