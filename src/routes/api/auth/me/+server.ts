import { json } from '@sveltejs/kit';
import { operatorCount } from '$lib/server/auth';
import { currentShift } from '$lib/server/shifts';

export const GET = async ({ locals }) =>
	json({
		operator: locals.operator ? { code: locals.operator.code, name: locals.operator.name } : null,
		hasOperators: (await operatorCount()) > 0,
		/** start of the running working time (docházka) */
		shiftStart: locals.operator ? ((await currentShift(locals.operator.id))?.startAt ?? null) : null
	});
