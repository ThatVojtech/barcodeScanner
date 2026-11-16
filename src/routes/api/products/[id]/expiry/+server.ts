import { json } from "@sveltejs/kit";
import { and, desc, eq, isNotNull, ne } from "drizzle-orm";
import { db } from "$lib/server/db";
import { receivingDraftItems, receivingDrafts } from "$lib/server/db/schema";

/** Expiry dates / batches written down at receiving (finished příjemky, newest first) – only in the WMS */
export const GET = async ({ params }) => {
  const rows = await db
    .select({
      expiry: receivingDraftItems.expiry,
      batch: receivingDraftItems.batch,
      qty: receivingDraftItems.qty,
      partner: receivingDrafts.partnerName,
      at: receivingDrafts.finishedAt,
    })
    .from(receivingDraftItems)
    .innerJoin(
      receivingDrafts,
      eq(receivingDrafts.id, receivingDraftItems.draftId),
    )
    .where(
      and(
        eq(receivingDraftItems.productId, Number(params.id)),
        eq(receivingDrafts.status, "done"),
        isNotNull(receivingDraftItems.expiry),
        ne(receivingDraftItems.expiry, "-"),
      ),
    )
    .orderBy(desc(receivingDrafts.finishedAt))
    .limit(5);
  return json({ ok: true, items: rows });
};
