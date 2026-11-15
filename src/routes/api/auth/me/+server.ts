import { json } from '@sveltejs/kit';
import { operatorCount } from '$lib/server/auth';
import { currentShift, pendingQuestion } from '$lib/server/shifts';

export const GET = async ({ locals }) =>
	json({
		operator: locals.operator ? { code: locals.operator.code, name: locals.operator.name } : null,
		hasOperators: (await operatorCount()) > 0,
		/** start of today's working time (docházka) */
		shiftStart: locals.operator ? ((await currentShift(locals.operator.id))?.startAt ?? null) : null,
		/** a forgotten shift: "Včera jsi začala v 8:05 – v kolik jsi skončila?" */
		shiftQuestion: locals.operator ? await pendingQuestion(locals.operator.id) : null
	});
