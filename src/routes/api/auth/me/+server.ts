import { json } from '@sveltejs/kit';
import { operatorCount } from '$lib/server/auth';

export const GET = async ({ locals }) =>
	json({
		operator: locals.operator ? { code: locals.operator.code, name: locals.operator.name } : null,
		hasOperators: (await operatorCount()) > 0
	});
