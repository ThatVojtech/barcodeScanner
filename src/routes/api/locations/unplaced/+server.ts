import { json } from '@sveltejs/kit';
import { unplacedGrouped, unplacedVariants } from '$lib/server/search';

/** Products without a position: ?q=kevin&stock=1 -> list; ?group=ID&stock=1 -> its flavours without a position */
export const GET = async ({ url }) => {
	const onlyStock = url.searchParams.get('stock') !== '0';
	const group = url.searchParams.get('group');
	if (group) return json(await unplacedVariants(group, onlyStock));
	return json(await unplacedGrouped(url.searchParams.get('q') ?? '', onlyStock));
};
