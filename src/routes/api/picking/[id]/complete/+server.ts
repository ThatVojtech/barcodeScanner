import { json } from "@sveltejs/kit";
import { and, eq, ne } from "drizzle-orm";
import { db } from "$lib/server/db";
import { orders } from "$lib/server/db/schema";
import { logActivity } from "$lib/server/auth";
import {
  completeOrderInPohoda,
  refreshOrderCurrency,
} from "$lib/server/pohoda";
import { suggestCurrency } from "$lib/orderCurrency";
import { payState } from "$lib/payState";
import { isOrderSending } from "$lib/server/sending";

/** GET – which currency the výdejka will be in (suggestion + why) */
export const GET = async ({ params }) => {
  const [o] = await db
    .select({
      currency: orders.currency,
      country: orders.country,
      chosen: orders.vydejkaCurrency,
    })
    .from(orders)
    .where(eq(orders.id, Number(params.id)))
    .limit(1);
  if (!o)
    return json({ ok: false, error: "Objednávka nenalezena" }, { status: 404 });
  // downloaded before the currency was remembered: ask Pohoda once
  if (!o.currency && !o.country) {
    try {
      Object.assign(o, (await refreshOrderCurrency(Number(params.id))) ?? {});
    } catch {}
  }
  const s = suggestCurrency(o);
  return json({
    ok: true,
    suggested: s.currency,
    why: s.why,
    chosen: o.chosen,
    orderCurrency: o.currency || "CZK",
    country: o.country,
  });
};

/**
 * POST { currency: 'CZK' | 'EUR' } – "Dokončit": the order is finished and its výdejka is made in Pohoda
 * right away. When Pohoda can't be reached (or refuses), the order stays in the queue on Synchronizace.
 */
export const POST = async ({ params, locals, request }) => {
  const id = Number(params.id);
  const body = await request.json().catch(() => ({}));
  const currency =
    body?.currency === "EUR" || body?.currency === "CZK" ? body.currency : null;
  // a second tap while the first one is still making the výdejka
  if (isOrderSending(id))
    return json(
      {
        ok: false,
        error: "Výdejka se k této objednávce právě vytváří – chvilku počkej",
      },
      { status: 409 },
    );
  // B2C order not paid yet: only with an explicit "yes, I know" from the worker
  const [cur] = await db
    .select({
      isPaid: orders.isPaid,
      paymentType: orders.paymentType,
      isB2b: orders.isB2b,
    })
    .from(orders)
    .where(eq(orders.id, id))
    .limit(1);
  const unpaid = cur ? payState(cur).kind === "unpaid" : false;
  if (unpaid && body?.unpaidOk !== true)
    return json(
      {
        ok: false,
        unpaid: true,
        error:
          "Objednávka je NEZAPLACENÁ – potvrď, že ji opravdu chceš dokončit",
      },
      { status: 409 },
    );
  const [order] = await db
    .update(orders)
    .set({
      pickedBy: locals.operator?.code ?? null,
      completedAt: new Date(),
      status: "PICKED",
      vydejkaCurrency: currency,
    })
    .where(and(eq(orders.id, id), ne(orders.status, "SYNCED_TO_POHODA")))
    .returning({ orderNumber: orders.orderNumber });
  if (!order)
    return json(
      {
        ok: false,
        error: "Objednávka nenalezena nebo už je odeslaná do Pohody",
      },
      { status: 409 },
    );
  try {
    const r = await completeOrderInPohoda(id, locals.operator?.code);
    await logActivity(locals.operator, "order_complete", order.orderNumber, {
      vydejka: r.producedNumber || r.producedId,
      currency,
      warnings: r.warnings,
      ...(unpaid ? { unpaidConfirmed: true } : {}),
    });
    return json({
      ok: true,
      vydejka: r.producedNumber || r.producedId,
      warnings: r.warnings,
    });
  } catch (e) {
    const error = (e as Error).message;
    await logActivity(locals.operator, "order_complete", order.orderNumber, {
      queued: true,
      currency,
      error,
      ...(unpaid ? { unpaidConfirmed: true } : {}),
    });
    return json({ ok: true, queued: true, error });
  }
};
