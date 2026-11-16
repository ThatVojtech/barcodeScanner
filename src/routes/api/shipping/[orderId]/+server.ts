import { json } from "@sveltejs/kit";
import { and, desc, eq } from "drizzle-orm";
import { db } from "$lib/server/db";
import { orders, shipments } from "$lib/server/db/schema";
import {
  createGlsParcel,
  deleteGlsParcel,
  glsEnabled,
  type GlsRecipient,
} from "$lib/server/gls";
import {
  cancelPacket,
  createPacket,
  packetaEnabled,
} from "$lib/server/packeta";
import {
  pohodaOrderContact,
  pohodaOrderExtraTexts,
  pohodaOrderTotal,
} from "$lib/server/pohoda";
import { cardPaymentForOrder } from "$lib/server/comgate";
import { queueZpl, reprintJob } from "$lib/server/printing";
import { logActivity } from "$lib/server/auth";
import { carrierOf, type Carrier } from "$lib/carrier";
import { onlyOnce } from "$lib/server/sending";

async function loadOrder(id: number) {
  const [o] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!o) throw new Error("Objednávka nenalezena");
  return o;
}
type Order = Awaited<ReturnType<typeof loadOrder>>;

/** The carrier – always read fresh from the order in Pohoda (all its lines, also delivered ones) */
async function carrierFor(o: Order): Promise<Carrier> {
  return carrierOf(await pohodaOrderExtraTexts(o.pohodaOrderId));
}

/** Recipient (delivery address, else billing) and cash on delivery, read fresh from Pohoda */
async function prepare(o: Order) {
  const c = await pohodaOrderContact(o.pohodaOrderId);
  const a = c.delivery && c.delivery.street ? c.delivery : c.billing;
  const recipient: GlsRecipient & { person: string; company: string } = {
    name:
      [a.company, a.name]
        .filter(Boolean)
        .filter(
          (v, i, arr) =>
            arr.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i,
        )
        .join(" – ") || o.customerName,
    person: a.name || c.billing.name || a.company || o.customerName,
    company: a.company,
    street: a.street,
    city: a.city,
    zip: a.zip,
    country: a.country || "CZ",
    phone: c.phones[0] ?? "",
    email: c.email,
  };
  const card = await cardPaymentForOrder(o.id);
  const isCod =
    /dob[ií]rk/i.test(o.paymentType ?? "") && !(card?.status === "PAID");
  // in the order's own currency (EUR for the Slovak e-shop) – the carrier collects exactly that
  const { total, currency } = await pohodaOrderTotal(o.pohodaOrderId);
  return { recipient, cod: isCod ? total : 0, value: total, currency };
}

const active = (orderId: number) =>
  db
    .select()
    .from(shipments)
    .where(and(eq(shipments.orderId, orderId), eq(shipments.status, "created")))
    .orderBy(desc(shipments.id));

const enabledFor = (c: Carrier) =>
  c.kind === "gls" || c.kind === "none"
    ? glsEnabled()
    : c.kind === "packeta"
      ? packetaEnabled()
      : false;

/** Why no label can be made for this carrier (null = it can) */
function blockReason(c: Carrier): string | null {
  if (c.kind === "pickup")
    return `Osobní odběr („${c.text}“) – žádný štítek se netiskne`;
  if (c.kind === "other")
    return `Doprava „${c.text}“ – štítek z WMS neumíme, udělej ho ručně u dopravce`;
  if (c.kind === "conflict")
    return `V objednávce jsou dvě různé dopravy (${c.text}) – oprav objednávku v Pohodě`;
  if (c.kind === "packeta" && !c.addressId)
    return `V dopravě „${c.text}“ chybí číslo výdejního místa – zásilku vytvoř v Zásilkovně ručně`;
  if (c.kind === "gls" && /parcel ?shop|výdejn|box/i.test(c.text))
    return `Doprava „${c.text}“ jde na výdejní místo GLS – to zatím neumíme, zásilku vytvoř v MyGLS`;
  if (!enabledFor(c))
    return c.kind === "packeta"
      ? "Zásilkovna ještě není nastavená (chybí API heslo v .env)"
      : "GLS není nastavené (.env)";
  return null;
}

export const GET = async ({ params }) => {
  try {
    const o = await loadOrder(Number(params.orderId));
    const carrier = await carrierFor(o);
    const list = await active(o.id);
    const blocked = blockReason(carrier);
    if (blocked) return json({ ok: true, carrier, blocked, shipments: list });
    return json({
      ok: true,
      carrier,
      blocked: null,
      ...(await prepare(o)),
      shipments: list,
    });
  } catch (e) {
    return json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
};

/**
 * { action: 'create', carrier, packages | weight, cod, confirmNone? } – parcel + label to the Zebra
 *   carrier must be the one in the order ('gls' | 'packeta'); an order with no Doprava line at all
 *   can go by GLS only after confirmNone
 * { action: 'reprint', shipmentId } – the same label again
 * { action: 'cancel', shipmentId } – cancel at the carrier (only before it's handed over)
 */
export const POST = async ({ params, request, locals }) => {
  const b = await request.json().catch(() => ({}));
  try {
    const o = await loadOrder(Number(params.orderId));
    // one shipment at a time per order: two scanners tapping at once would make two parcels
    if (b.action === "create")
      return await onlyOnce(
        "ship",
        o.id,
        "Zásilka k této objednávce se právě vytváří – chvilku počkej",
        async () => {
          const c = await carrierFor(o);
          const blocked = blockReason(c);
          if (blocked)
            return json({ ok: false, error: blocked }, { status: 400 });
          const want = c.kind === "none" ? "gls" : c.kind;
          if (b.carrier !== want)
            return json(
              {
                ok: false,
                error: `Objednávka jde přes ${want === "gls" ? "GLS" : "Zásilkovnu"}, ne přes ${b.carrier === "gls" ? "GLS" : b.carrier === "packeta" ? "Zásilkovnu" : b.carrier} – zavři okno a otevři ho znovu`,
              },
              { status: 409 },
            );
          if (c.kind === "none" && !b.confirmNone)
            return json(
              {
                ok: false,
                error:
                  "Objednávka nemá dopravu – potvrď, že opravdu jde přes GLS",
              },
              { status: 409 },
            );
          const existing = await active(o.id);
          if (existing.length)
            return json(
              {
                ok: false,
                error: `Zásilka už existuje (${existing[0].parcelNumber}) – použij Tisknout znovu`,
                exists: true,
              },
              { status: 409 },
            );
          const prep = await prepare(o);
          // the cash on delivery shown on the scanner must still match Pohoda
          if (Math.abs(Number(b.cod ?? 0) - prep.cod) > 0.005)
            return json(
              {
                ok: false,
                error: `Dobírka se mezitím změnila na ${prep.cod} ${prep.currency === "CZK" ? "Kč" : prep.currency} – zkontroluj a potvrď znovu`,
                cod: prep.cod,
              },
              { status: 409 },
            );

          if (c.kind === "packeta") {
            const weightKg = Math.max(0.1, Math.min(30, Number(b.weight) || 0));
            if (!Number(b.weight))
              return json(
                { ok: false, error: "Vyber váhu balíku" },
                { status: 400 },
              );
            const r = await createPacket({
              reference: o.orderNumber,
              addressId: c.addressId,
              home: c.home,
              recipient: { ...prep.recipient, name: prep.recipient.person },
              cod: prep.cod,
              value: prep.value,
              currency: prep.currency,
              weightKg,
            });
            const job = r.zpl
              ? await queueZpl(`Zásilkovna ${o.orderNumber}`, r.zpl)
              : null;
            const [s] = await db
              .insert(shipments)
              .values({
                orderId: o.id,
                carrier: "PACKETA",
                parcelId: r.packetId,
                parcelNumber: r.barcode,
                packages: 1,
                cod: prep.cod,
                printJobId: job?.id ?? null,
                operatorCode: locals.operator?.code ?? null,
              })
              .returning();
            await logActivity(
              locals.operator,
              "shipment_create",
              o.orderNumber,
              {
                carrier: "PACKETA",
                parcel: s.parcelNumber,
                addressId: c.addressId,
                weightKg,
                cod: prep.cod,
                currency: prep.currency,
              },
            );
            return json({
              ok: true,
              shipment: s,
              warning: job
                ? null
                : `Zásilka je vytvořená, ale štítek nepřišel (${r.labelError ?? "?"}) – vytiskni ho z klientské sekce Zásilkovny`,
            });
          }

          const packages = Math.max(
            1,
            Math.min(20, Math.trunc(Number(b.packages) || 1)),
          );
          const r = await createGlsParcel({
            reference: o.orderNumber,
            recipient: prep.recipient,
            packages,
            cod: prep.cod,
            currency: prep.currency,
            content: `Obj. ${o.orderNumber}`,
          });
          const job = r.zpl
            ? await queueZpl(`GLS ${o.orderNumber} (${packages} ks)`, r.zpl)
            : null;
          const [s] = await db
            .insert(shipments)
            .values({
              orderId: o.id,
              carrier: "GLS",
              parcelId: r.parcelId,
              parcelNumber: r.parcelNumbers.join(", "),
              packages,
              cod: prep.cod,
              printJobId: job?.id ?? null,
              operatorCode: locals.operator?.code ?? null,
            })
            .returning();
          await logActivity(locals.operator, "shipment_create", o.orderNumber, {
            carrier: "GLS",
            parcel: s.parcelNumber,
            packages,
            cod: prep.cod,
            currency: prep.currency,
          });
          return json({
            ok: true,
            shipment: s,
            warning: job
              ? null
              : "GLS nevrátil štítek pro Zebru – vytiskni ho z MyGLS",
          });
        },
      );
    const [s] = await db
      .select()
      .from(shipments)
      .where(
        and(
          eq(shipments.id, Number(b.shipmentId)),
          eq(shipments.orderId, o.id),
        ),
      )
      .limit(1);
    if (!s)
      return json({ ok: false, error: "Zásilka nenalezena" }, { status: 404 });
    const portal =
      s.carrier === "PACKETA" ? "z klientské sekce Zásilkovny" : "z MyGLS";
    if (b.action === "reprint") {
      if (!s.printJobId)
        return json(
          { ok: false, error: `K zásilce není štítek – vytiskni ho ${portal}` },
          { status: 400 },
        );
      await reprintJob(s.printJobId);
      await logActivity(locals.operator, "shipment_reprint", o.orderNumber, {
        carrier: s.carrier,
        parcel: s.parcelNumber,
      });
      return json({ ok: true });
    }
    if (b.action === "cancel") {
      if (s.parcelId) {
        if (s.carrier === "PACKETA") await cancelPacket(s.parcelId);
        else await deleteGlsParcel(s.parcelId);
      }
      await db
        .update(shipments)
        .set({ status: "cancelled" })
        .where(eq(shipments.id, s.id));
      await logActivity(locals.operator, "shipment_cancel", o.orderNumber, {
        carrier: s.carrier,
        parcel: s.parcelNumber,
      });
      return json({ ok: true });
    }
    return json({ ok: false, error: "Neznámá akce" }, { status: 400 });
  } catch (e) {
    return json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
};
