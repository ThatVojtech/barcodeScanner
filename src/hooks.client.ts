import type { HandleClientError } from '@sveltejs/kit';
import { reportError } from '$lib/clientErrors';

/** a crash while rendering a page (the "500" screen on the scanner) is reported to the server log */
export const handleError: HandleClientError = ({ error, event, status }) => {
	if (status !== 404) reportError('page', error, event.url.pathname + event.url.search);
};
