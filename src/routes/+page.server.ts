export const load = async ({ locals }) => ({
	canBank: Boolean(locals.operator?.canBank || locals.isAdmin)
});
