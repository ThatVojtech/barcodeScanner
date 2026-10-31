import { error } from '@sveltejs/kit';
import { recentTransactions } from '$lib/server/fio';

export const load = async ({ locals }) => {
	if (!locals.operator?.canBank && !locals.isAdmin) error(403, 'Pohyby na účtu vidí jen oprávnění uživatelé');
	const r = await recentTransactions();
	return {
		transactions: r.transactions,
		fetchedAt: r.fetchedAt?.toISOString() ?? null,
		error: r.error
	};
};
