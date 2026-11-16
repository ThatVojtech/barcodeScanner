import { ne, desc } from "drizzle-orm";
import { db } from "$lib/server/db";
import { orders } from "$lib/server/db/schema";
import { lastOrderSync, orderSyncMinutes } from "$lib/server/orderSync";
import { printList } from "$lib/server/orderSheet";

export const load = async () => ({
  orders: await db.query.orders.findMany({
    where: ne(orders.status, "SYNCED_TO_POHODA"),
    orderBy: desc(orders.id),
    with: { items: true },
    limit: 500,
  }),
  lastSync: lastOrderSync(),
  syncMinutes: orderSyncMinutes(),
  toPrint: (await printList()).filter((p) => p.toPrint).length,
});
