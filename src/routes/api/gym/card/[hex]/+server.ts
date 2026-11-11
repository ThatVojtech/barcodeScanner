import { json } from '@sveltejs/kit';
import { checkActive, getAccessSummary, getCustomer, getEntryPasses, getRecentEntries, gymEnabled, isKnownCard } from '$lib/server/gym/api';
import { customerForCard, rememberCard } from '$lib/server/gym/cards';
import { gymError } from '$lib/server/gym/errors';

/**
 * Everything the desk needs after a card tap.
 * status: active (may enter) / expired (member, nothing active) / unknown-customer (card exists, owner
 * not known yet – card list still building) / unassigned (nobody has the card)
 * The chip reports up to 7 bytes; the gym stores the first 4 as 8 hex characters.
 */
export const GET = async ({ params }) => {
	if (!gymEnabled()) return json({ error: 'Fitko není ve WMS zapnuté' }, { status: 503 });
	const hex = String(params.hex ?? '').toLowerCase().replace(/[^0-9a-f]/g, '').slice(0, 8);
	if (!/^[0-9a-f]{8}$/.test(hex)) return json({ error: 'Neplatná karta' }, { status: 400 });
	try {
		const [active, known] = await Promise.all([checkActive(hex), isKnownCard(hex)]);
		const customerId = active.customerId ?? (await customerForCard(hex));
		if (active.customerId) await rememberCard(hex, active.customerId);
		if (!customerId) return json({ hex, status: known ? 'unknown-customer' : 'unassigned', customer: null });

		const [customer, summary, passes, recent] = await Promise.all([
			getCustomer(customerId),
			getAccessSummary(customerId),
			getEntryPasses(customerId),
			getRecentEntries(hex, 5)
		]);
		// backend quirk: access-summary reads the FIRST membership row; checkactive knows the current one
		if (summary && active.active && active.source === 'Membership' && active.validTo && !summary.hasActiveMembership) {
			summary.hasActiveMembership = true;
			summary.membershipValidTo = active.validTo;
		}
		return json({
			hex,
			status: active.active ? 'active' : 'expired',
			source: active.source ?? null,
			validTo: active.validTo ?? summary?.membershipValidTo ?? null,
			customer: customer ?? { id: customerId, firstName: 'Člen', lastName: `#${customerId}` },
			summary,
			passes: passes.filter((p) => p.isActive).map((p) => ({ id: p.id, totalEntries: p.totalEntries, remainingEntries: p.remainingEntries, purchasedAt: p.purchasedAt })),
			recent: recent.map((r) => ({ at: r.eventDateTime, ok: r.isSuccessful, reason: r.reason }))
		});
	} catch (e) {
		return gymError(e);
	}
};
