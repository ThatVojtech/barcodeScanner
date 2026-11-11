import { json } from '@sveltejs/kit';
import { GymhouseError } from './house';

export function gymError(e: unknown) {
	if (e instanceof GymhouseError) return json({ error: e.message }, { status: e.status });
	const err = e as Error;
	return json({ error: err?.name === 'TimeoutError' ? 'Systém fitka neodpovídá (timeout)' : (err?.message ?? String(e)) }, { status: 502 });
}
