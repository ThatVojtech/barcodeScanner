import { labelCounts } from '$lib/server/labels';
import { openShiftsNow } from '$lib/server/shifts';
import { agentInfo } from '$lib/server/adminData';
import { printList } from '$lib/server/orderSheet';

/** Badges in the admin menu (nothing for the login page) */
export const load = async ({ locals }) => {
	if (!locals.isAdmin) return { nav: null };
	const [labels, open, prints] = await Promise.all([labelCounts(), openShiftsNow(), printList()]);
	const a = agentInfo();
	return {
		nav: {
			labelsToReview: labels.suggested ?? 0,
			atWork: open.length,
			printerOk: Boolean(a && a.ago < 30),
			ordersToPrint: prints.filter((p) => p.toPrint).length
		}
	};
};
