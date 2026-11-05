import { json } from '@sveltejs/kit';
import { entriesForCodes, searchGrouped } from '$lib/server/search';

/** ?q=kevin mass -> grouped results; ?codes=A,B,C -> rows for recently used products */
export const GET = async ({ url }) => {
	const codes = url.searchParams.get('codes');
	if (codes !== null) return json(await entriesForCodes(codes.split(',').filter(Boolean).slice(0, 20)));
	return json(await searchGrouped(url.searchParams.get('q') ?? ''));
};
