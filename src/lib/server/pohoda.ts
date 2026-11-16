/**
 * Stormware Pohoda mServer XML client.
 * Pohoda requires Windows-1250 for both request and response -> iconv-lite.
 */
import iconv from "iconv-lite";
import { XMLParser } from "fast-xml-parser";
import { env } from "$env/dynamic/private";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "./db";
import {
  products,
  productBarcodes,
  orders,
  orderItems,
  posQueue,
  partners,
  receivingQueue,
  appMeta,
} from "./db/schema";
import { signature } from "./auth";
import {
  isOrderSending,
  isPrijemkaSending,
  isSending,
  whileSending,
} from "./sending";
import { cnbRates } from "./cnb";
import { suggestCurrency, type DocCurrency } from "$lib/orderCurrency";
import { shopOf } from "$lib/shop";
import { eanProblem } from "$lib/ean";
import { cardPaymentForOrder, paidCardPaymentForSale } from "./comgate";
import { upsertContacts } from "./contacts";

const NS = {
  dat: "http://www.stormware.cz/schema/version_2/data.xsd",
  typ: "http://www.stormware.cz/schema/version_2/type.xsd",
  ftr: "http://www.stormware.cz/schema/version_2/filter.xsd",
  lStk: "http://www.stormware.cz/schema/version_2/list_stock.xsd",
  stk: "http://www.stormware.cz/schema/version_2/stock.xsd",
  lst: "http://www.stormware.cz/schema/version_2/list.xsd",
  ord: "http://www.stormware.cz/schema/version_2/order.xsd",
  vyd: "http://www.stormware.cz/schema/version_2/vydejka.xsd",
  pri: "http://www.stormware.cz/schema/version_2/prijemka.xsd",
  inv: "http://www.stormware.cz/schema/version_2/invoice.xsd",
  lAdb: "http://www.stormware.cz/schema/version_2/list_addBook.xsd",
};

const ARRAYS = new Set([
  "responsePackItem",
  "stock",
  "order",
  "orderItem",
  "addressbook",
]);
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseTagValue: false, // keep EANs / codes as strings (leading zeros!)
  trimValues: true,
  isArray: (name) => ARRAYS.has(name),
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const str = (v: any): string =>
  v == null
    ? ""
    : typeof v === "object"
      ? String(v["#text"] ?? "")
      : String(v).trim();
const num = (v: any): number => {
  const n = parseFloat(str(v).replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};
const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const chunks = <T>(a: T[], n: number) =>
  Array.from({ length: Math.ceil(a.length / n) }, (_, i) =>
    a.slice(i * n, i * n + n),
  );
const today = () => new Date().toISOString().slice(0, 10);

function envelope(id: string, inner: string) {
  const ns = Object.entries(NS)
    .map(([k, v]) => `xmlns:${k}="${v}"`)
    .join(" ");
  return `<?xml version="1.0" encoding="Windows-1250"?>
<dat:dataPack version="2.0" id="${id}" ico="${esc(env.POHODA_ICO ?? "")}" application="WMS" note="WMS middleware" ${ns}>
<dat:dataPackItem version="2.0" id="${id}-1">${inner}</dat:dataPackItem>
</dat:dataPack>`;
}

function sqlExcluded(col: string) {
  return sql.raw(`excluded.${col}`);
}

/** Fast health check whether Pohoda mServer is reachable */
export async function checkPohodaStatus(): Promise<boolean> {
  const xmlUrl = env.POHODA_MSERVER_URL;
  if (!xmlUrl) return false;
  const statusUrl = xmlUrl.replace(/\/xml\/?$/, "/status");
  try {
    const res = await fetch(statusUrl, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Low-level call: UTF-8 string -> win1250 -> mServer -> win1250 -> UTF-8 -> parsed object */
/**
 * Safety lock: local data belongs to ONE Pohoda (IČO + mServer URL). If .env points to another one
 * while old data is still here, every request is refused until the data is wiped (scripts/wipe-data.mjs).
 */
let targetOk: string | null = null;
const currentTarget = () =>
  `${env.POHODA_ICO ?? ""}|${env.POHODA_MSERVER_URL ?? ""}`;
/** Returns true when the target is not stored yet (it is stored after the first successful answer) */
async function assertPohodaTarget() {
  const target = currentTarget();
  if (targetOk === target) return false;
  if (!env.POHODA_MSERVER_URL)
    throw new Error("POHODA_MSERVER_URL není nastaven v .env");
  const [row] = await db
    .select()
    .from(appMeta)
    .where(eq(appMeta.key, "pohoda_target"))
    .limit(1);
  if (row && row.value !== target)
    throw new Error(
      `Data v aplikaci patří jiné Pohodě (${row.value.split("|")[1]}). Nic nebylo odesláno – nejdřív smaž data (scripts/wipe-data.mjs).`,
    );
  if (row) targetOk = target;
  return !row;
}

export async function pohodaRequest(
  xml: string,
): Promise<{ item: any; pack: any; raw: string }> {
  const firstContact = await assertPohodaTarget();
  const url = env.POHODA_MSERVER_URL!;
  const auth = iconv
    .encode(`${env.POHODA_USER ?? ""}:${env.POHODA_PASS ?? ""}`, "win1250")
    .toString("base64");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "STW-Authorization": `Basic ${auth}`,
      "Content-Type": "text/xml; charset=Windows-1250",
    },
    body: new Uint8Array(iconv.encode(xml, "win1250")),
    signal: AbortSignal.timeout(Number(env.POHODA_TIMEOUT_MS || 180000)),
  });
  const raw = iconv.decode(Buffer.from(await res.arrayBuffer()), "win1250");
  if (!res.ok)
    throw new Error(`mServer HTTP ${res.status}: ${raw.slice(0, 500)}`);
  const pack = parser.parse(raw)?.responsePack;
  if (!pack) throw new Error("Neplatná odpověď mServeru: " + raw.slice(0, 500));
  if (
    env.POHODA_ICO &&
    pack["@_ico"] &&
    String(pack["@_ico"]) !== env.POHODA_ICO
  )
    throw new Error(
      `mServer patří jiné firmě (IČO ${pack["@_ico"]}, v .env ${env.POHODA_ICO})`,
    );
  if (firstContact) {
    await db
      .insert(appMeta)
      .values({ key: "pohoda_target", value: currentTarget() })
      .onConflictDoNothing();
    targetOk = currentTarget();
  }
  if (pack["@_state"] === "error")
    throw new Error("Pohoda: " + (pack["@_note"] ?? "error"));
  const item = pack.responsePackItem?.[0];
  if (item?.["@_state"] === "error")
    throw new Error("Pohoda: " + (item["@_note"] ?? "error"));
  return { item, pack, raw };
}

export async function fetchPohodaStockRowsFromXml(rawXml: string) {
  const pack = parser.parse(rawXml)?.responsePack;
  const item = pack?.responsePackItem?.[0];
  const stocks: any[] = item?.listStock?.stock ?? [];
  return stocks
    .map((s) => s.stockHeader)
    .filter((h) => h && str(h.id) && str(h.stockType) !== "service")
    .map((h) => {
      const vatAttr = Number(
        h.sellingRateVAT?.["@_value"] ?? h.purchasingRateVAT?.["@_value"],
      );
      const vatText = str(h.sellingRateVAT);
      const vatRate =
        Number.isFinite(vatAttr) && vatAttr > 0
          ? vatAttr
          : vatText === "high"
            ? 21
            : vatText === "low"
              ? 12
              : 0;
      return {
        pohodaId: parseInt(str(h.id)),
        code: str(h.code),
        name: [str(h.name), str(h.nameComplement)].filter(Boolean).join(" – "),
        ean: str(h.EAN),
        producer: str(h.producer),
        purchasingPrice: num(h.purchasingPrice),
        weightedPurchasePrice: num(h.weightedPurchasePrice),
        sellingPrice: num(h.sellingPrice),
        vatRate,
        stockQuantity: Math.round(num(h.count)),
        reservedQuantity: Math.round(
          num(h.reservation ?? h.countReceivedOrders),
        ),
      };
    });
}

async function fetchPohodaStockRows() {
  const xml = envelope(
    "stk",
    `<lStk:listStockRequest version="2.0" stockVersion="2.0"><lStk:requestStock/></lStk:listStockRequest>`,
  );
  const { raw } = await pohodaRequest(xml);
  return fetchPohodaStockRowsFromXml(raw);
}

/** Reads ONE stock card from Pohoda by product code (read-only), null when not found */
export async function fetchPohodaCard(code: string) {
  const xml = envelope(
    "stk1",
    `<lStk:listStockRequest version="2.0" stockVersion="2.0"><lStk:requestStock><ftr:filter><ftr:code>${esc(code)}</ftr:code></ftr:filter></lStk:requestStock></lStk:listStockRequest>`,
  );
  const { raw } = await pohodaRequest(xml);
  // the code filter is a "contains" match in some versions, so pick the exact code
  return (
    (await fetchPohodaStockRowsFromXml(raw)).find((r) => r.code === code) ??
    null
  );
}

/**
 * Live check of one card when it is scanned: refreshes stock, reservations and prices in the local DB.
 * The EAN is NOT overwritten here (that would hide a change made by someone else); it is returned so
 * the caller can warn when it differs from what we expect.
 */
export async function refreshProductFromPohoda(code: string) {
  const card = await fetchPohodaCard(code);
  if (!card) return null;
  await db
    .update(products)
    .set({
      name: card.name,
      purchasingPrice: card.purchasingPrice,
      weightedPurchasePrice: card.weightedPurchasePrice,
      sellingPrice: card.sellingPrice,
      vatRate: card.vatRate,
      stockQuantity: card.stockQuantity,
      reservedQuantity: card.reservedQuantity,
      updatedAt: new Date(),
    })
    .where(eq(products.pohodaId, card.pohodaId));
  return card;
}

/**
 * Writes ONLY the selling price (without VAT) to one stock card. Tested on the test Pohoda: besides the
 * price, Pohoda only recalculates the "Sleva 1" level (−2 % of the price); VO / VO VIP / FIT + TRE,
 * purchase prices, EAN and everything else stay untouched. Reads the card back to confirm.
 */
export async function writeSellingPrice(
  pohodaId: number,
  code: string,
  priceWithoutVat: number,
) {
  if (!(priceWithoutVat > 0)) throw new Error("Neplatná cena");
  const price = priceWithoutVat.toFixed(2);
  const xml = envelope(
    "price",
    `<stk:stock version="2.0"><stk:actionType><stk:update><ftr:filter><ftr:id>${pohodaId}</ftr:id></ftr:filter></stk:update></stk:actionType><stk:stockHeader><stk:sellingPrice>${price}</stk:sellingPrice></stk:stockHeader></stk:stock>`,
  );
  await pohodaRequest(xml);
  const card = await refreshProductFromPohoda(code);
  if (!card || Math.abs(card.sellingPrice - Number(price)) > 0.005)
    throw new Error(
      `Pohoda zápis potvrdila, ale karta má cenu ${card?.sellingPrice ?? "?"} místo ${price}`,
    );
  return card;
}

export type StockDiffItem = {
  code: string;
  name: string;
  isNew: boolean;
  changes: string[];
};

/** Previews what would change when pulling stock from Pohoda -> Device without writing to DB */
export async function previewStockFromPohoda() {
  const remoteRows = await fetchPohodaStockRows();
  const localProducts = await db.select().from(products);
  const localByPohodaId = new Map(localProducts.map((p) => [p.pohodaId, p]));

  const diffs: StockDiffItem[] = [];
  for (const r of remoteRows) {
    const loc = localByPohodaId.get(r.pohodaId);
    if (!loc) {
      diffs.push({
        code: r.code,
        name: r.name,
        isNew: true,
        changes: [
          `Nový produkt (${r.stockQuantity} ks)${r.ean ? `, EAN: ${r.ean}` : ""}`,
        ],
      });
      continue;
    }
    const changes: string[] = [];
    if ((loc.pohodaEan ?? "") !== r.ean && r.ean) {
      changes.push(`EAN: ${loc.pohodaEan || "žádný"} → ${r.ean}`);
    }
    if (loc.stockQuantity !== r.stockQuantity) {
      changes.push(`Sklad: ${loc.stockQuantity} → ${r.stockQuantity} ks`);
    }
    if (loc.name !== r.name) {
      changes.push(`Název upraven`);
    }
    if (changes.length > 0) {
      diffs.push({ code: r.code, name: r.name, isNew: false, changes });
    }
  }
  return { totalRemote: remoteRows.length, diffs };
}

/** Downloads stock cards -> upsert products, default EANs -> product_barcodes (multiplier 1) */
export async function syncStockFromPohoda(cachedRawXml?: string) {
  const rows = cachedRawXml
    ? await fetchPohodaStockRowsFromXml(cachedRawXml)
    : await fetchPohodaStockRows();
  const localProducts = await db.select().from(products);
  const localByPohodaId = new Map(localProducts.map((p) => [p.pohodaId, p]));

  const diffs: StockDiffItem[] = [];
  for (const r of rows) {
    const loc = localByPohodaId.get(r.pohodaId);
    if (!loc) {
      diffs.push({
        code: r.code,
        name: r.name,
        isNew: true,
        changes: [
          `Nový produkt (${r.stockQuantity} ks)${r.ean ? `, EAN: ${r.ean}` : ""}`,
        ],
      });
    } else {
      const changes: string[] = [];
      if ((loc.pohodaEan ?? "") !== r.ean && r.ean) {
        changes.push(`EAN: ${loc.pohodaEan || "žádný"} → ${r.ean}`);
      }
      if (loc.stockQuantity !== r.stockQuantity) {
        changes.push(`Sklad: ${loc.stockQuantity} → ${r.stockQuantity} ks`);
      }
      if (changes.length > 0)
        diffs.push({ code: r.code, name: r.name, isNew: false, changes });
    }
  }

  let upserted = 0;
  let newBarcodes = 0;
  for (const chunk of chunks(rows, 500)) {
    const ret = await db
      .insert(products)
      .values(
        chunk.map(({ ean, producer: _prod, ...r }) => ({
          ...r,
          pohodaEan: ean || null,
          updatedAt: new Date(),
        })),
      )
      .onConflictDoUpdate({
        target: products.pohodaId,
        set: {
          code: sqlExcluded("code"),
          name: sqlExcluded("name"),
          pohodaEan: sqlExcluded("pohoda_ean"),
          purchasingPrice: sqlExcluded("purchasing_price"),
          weightedPurchasePrice: sqlExcluded("weighted_purchase_price"),
          sellingPrice: sqlExcluded("selling_price"),
          vatRate: sqlExcluded("vat_rate"),
          stockQuantity: sqlExcluded("stock_quantity"),
          reservedQuantity: sqlExcluded("reserved_quantity"),
          updatedAt: new Date(),
        },
      })
      .returning({ id: products.id, pohodaId: products.pohodaId });
    upserted += ret.length;
    const idMap = new Map(ret.map((r) => [r.pohodaId, r.id]));
    const seen = new Set<string>();
    const bc = chunk
      .filter((r) => r.ean && !seen.has(r.ean) && seen.add(r.ean))
      .map((r) => ({
        barcode: r.ean,
        productId: idMap.get(r.pohodaId)!,
        multiplier: 1,
        label: "Kus (Pohoda)",
        syncedToPohoda: true,
      }));
    if (bc.length) {
      const ins = await db
        .insert(productBarcodes)
        .values(bc)
        .onConflictDoNothing()
        .returning({ id: productBarcodes.id });
      newBarcodes += ins.length;
    }
    const prodNames = [
      ...new Set(chunk.map((r) => r.producer).filter(Boolean)),
    ];
    if (prodNames.length) {
      await db
        .insert(partners)
        .values(prodNames.map((name) => ({ name })))
        .onConflictDoNothing();
    }
  }
  return { received: rows.length, upserted, newBarcodes, diffs };
}

/** Lists changes on Device waiting to be pushed to Pohoda */
export async function getPendingChangesForPohoda() {
  const unsyncedBarcodes = await db.query.productBarcodes.findMany({
    where: and(
      eq(productBarcodes.syncedToPohoda, false),
      eq(productBarcodes.multiplier, 1),
    ),
    with: { product: true },
    orderBy: productBarcodes.id,
  });

  const dirtyProducts = await db.query.products.findMany({
    where: eq(products.eanDirty, true),
    with: { barcodes: true },
  });

  // Orders the picker confirmed with "Dokončit" (partly picked ones included)
  const pickedOrders = await db.query.orders.findMany({
    where: and(
      sql`${orders.completedAt} IS NOT NULL`,
      sql`${orders.status} <> 'SYNCED_TO_POHODA'`,
    ),
    with: { items: { with: { product: true, originalProduct: true } } },
    orderBy: orders.completedAt,
  });
  const plans = new Map<number, Awaited<ReturnType<typeof planVydejka>>>();
  for (const o of pickedOrders) plans.set(o.id, await planVydejka(o.id));

  const queuedSales = await db
    .select()
    .from(posQueue)
    .where(eq(posQueue.syncedToPohoda, false))
    .orderBy(posQueue.id);

  const queuedPrijemky = await db
    .select()
    .from(receivingQueue)
    .where(eq(receivingQueue.syncedToPohoda, false))
    .orderBy(receivingQueue.id);

  const barcodeChanges = unsyncedBarcodes.map((b) => ({
    id: b.id,
    barcode: b.barcode,
    multiplier: b.multiplier,
    label: b.label,
    productId: b.productId,
    pohodaId: b.product.pohodaId,
    code: b.product.code,
    name: b.product.name,
    oldEan: b.product.pohodaEan,
  }));

  const seenProductIds = new Set(barcodeChanges.map((b) => b.productId));
  for (const dp of dirtyProducts) {
    if (seenProductIds.has(dp.id)) continue;
    const fallbackBc = dp.barcodes.find((b) => b.multiplier === 1);
    barcodeChanges.push({
      id: -dp.id,
      barcode: fallbackBc?.barcode ?? "",
      multiplier: 1,
      label: fallbackBc ? "Kus" : "Odstraněno",
      productId: dp.id,
      pohodaId: dp.pohodaId,
      code: dp.code,
      name: dp.name,
      oldEan: dp.pohodaEan,
    });
  }

  return {
    barcodes: barcodeChanges,
    posSales: queuedSales.map((s) => {
      let items: PosCheckoutItem[] = [];
      try {
        items = JSON.parse(s.itemsJson);
      } catch {}
      return {
        id: s.id,
        paymentMethod: s.paymentMethod,
        paid: s.paid,
        tier: s.tier,
        operatorCode: s.operatorCode,
        totalWithVat: s.totalWithVat,
        createdAt: s.createdAt,
        orderNumber: s.pohodaOrderNumber,
        variableSymbol: s.variableSymbol,
        lastError: s.lastError,
        items,
      };
    }),
    pickedOrders: pickedOrders.map((o) => {
      const plan = plans.get(o.id)!;
      return {
        id: o.id,
        orderNumber: o.orderNumber,
        customerName: o.customerName,
        pickedBy: o.pickedBy,
        totalPcs: plan.lines.reduce((s, l) => s + l.qty, 0),
        lines: plan.lines.map((l) => ({
          kind: l.kind,
          code: l.code,
          name: l.name,
          qty: l.qty,
          orderedQty: l.orderedQty,
          originalCode: l.originalCode ?? null,
          priceVat: l.priceVat,
          priceOverride: l.priceOverride,
        })),
        extras: plan.extras,
        removed: plan.removed,
        notPicked: plan.notPicked,
        warnings: plan.warnings,
        lastError:
          o.pohodaNote && !o.pohodaNote.startsWith("Výdejka")
            ? o.pohodaNote
            : null,
      };
    }),
    prijemky: queuedPrijemky.map((p) => {
      let items: ReceivingItem[] = [];
      try {
        items = JSON.parse(p.itemsJson);
      } catch {}
      return {
        id: p.id,
        partnerName: p.partnerName,
        note: p.note,
        operatorCode: p.operatorCode,
        totalPcs: p.totalPcs,
        createdAt: p.createdAt,
        uncertain: p.uncertain,
        lastError: p.lastError,
        currency: {
          foreignSupplier: p.foreignSupplier,
          currency: p.currency,
          rate: p.rate,
          rateAmount: p.rateAmount,
          noVat: p.noVat,
        } as ReceivingCurrency,
        items,
      };
    }),
  };
}

/** Pushes newly learned or removed EAN barcodes from Device -> Pohoda stock cards (<stk:EAN>) */
export async function pushBarcodesToPohoda(
  onlyIds?: number[],
  onlyProductId?: number,
) {
  const pending = await getPendingChangesForPohoda();
  const list = onlyIds?.length
    ? pending.barcodes.filter((b) => onlyIds.includes(b.id))
    : onlyProductId
      ? pending.barcodes.filter((b) => b.productId === onlyProductId)
      : pending.barcodes;

  if (!list.length) return { updated: 0, failed: [], changes: [] };

  // One request per EAN: a bad one (e.g. a scanned QR code) must not block the others
  const done: typeof list = [];
  const failed: { code: string; barcode: string; error: string }[] = [];
  for (const b of list) {
    const bad = b.id > 0 ? eanProblem(b.barcode) : null;
    if (bad) {
      failed.push({
        code: b.code,
        barcode: b.barcode,
        error: `${bad} – smaž ho z fronty (✕)`,
      });
      continue;
    }
    const xml = envelope(
      `ean-${b.id}`,
      `<stk:stock version="2.0"><stk:actionType><stk:update><ftr:filter><ftr:id>${b.pohodaId}</ftr:id></ftr:filter></stk:update></stk:actionType><stk:stockHeader><stk:EAN>${esc(b.barcode)}</stk:EAN></stk:stockHeader></stk:stock>`,
    );
    try {
      await pohodaRequest(xml);
    } catch (e) {
      failed.push({
        code: b.code,
        barcode: b.barcode,
        error: (e as Error).message,
      });
      continue;
    }
    if (b.id > 0)
      await db
        .update(productBarcodes)
        .set({ syncedToPohoda: true })
        .where(eq(productBarcodes.id, b.id));
    await db
      .update(products)
      .set({ pohodaEan: b.barcode || null, eanDirty: false })
      .where(eq(products.id, b.productId));
    done.push(b);
  }
  // nothing went through: callers that write one EAN right away keep it in the queue
  if (!done.length)
    throw new Error(failed.map((f) => `${f.code}: ${f.error}`).join("; "));

  return {
    updated: done.length,
    failed,
    changes: done.map((b) => ({
      code: b.code,
      name: b.name,
      oldEan: b.oldEan,
      newEan: b.barcode || "(odstraněno)",
      multiplier: b.multiplier,
    })),
  };
}

function parseOrderIntNote(intNote: string) {
  const raw = intNote.trim();
  const isDoneInNote = /stav\s*=\s*(vy[rř][ií]zen|storn|odesl)/i.test(raw);
  let shoptetStatus = "Nevyřízená";
  if (/stav\s*=\s*vy[rř]izuje/i.test(raw)) shoptetStatus = "Vyřizuje se";
  else if (/stav\s*=\s*nevy[rř][ií]zen/i.test(raw))
    shoptetStatus = "Nevyřízená";
  else if (/B2B/i.test(raw)) shoptetStatus = "Nevyřízená";

  let isPaid: boolean | null = null;
  if (/platba\s*=\s*ano/i.test(raw)) isPaid = true;
  else if (/platba\s*=\s*ne/i.test(raw)) isPaid = false;

  return { isDoneInNote, shoptetStatus, isPaid };
}

/** Downloads open (not executed) received orders -> orders + order_items */
/** Pohoda VAT rate name → percent (Czech rates since 2024) */
export const VAT_PERCENT: Record<string, number> = {
  high: 21,
  low: 12,
  third: 12,
  none: 0,
};

/** Price per piece with VAT of a parsed order line, after its discount (null for foreign currency / no price) */
function orderItemPrice(it: any): { withVat: number; payVat: boolean } | null {
  const hc = it.homeCurrency;
  if (!hc || hc.unitPrice == null || it.foreignCurrency) return null;
  const unit = num(hc.unitPrice);
  const payVat = str(it.payVAT) === "true";
  const pct =
    it.percentVAT != null && str(it.percentVAT) !== ""
      ? num(it.percentVAT)
      : (VAT_PERCENT[str(it.rateVAT)] ?? 0);
  const disc = num(it.discountPercentage);
  const base = unit * (1 - disc / 100);
  return {
    withVat: Math.round((payVat ? base : base * (1 + pct / 100)) * 100) / 100,
    payVat,
  };
}

export async function syncOpenOrdersFromPohoda(cachedRawXml?: string) {
  const days = Number(env.POHODA_ORDERS_DAYS || 500);
  const dateFrom = new Date(Date.now() - days * 864e5)
    .toISOString()
    .slice(0, 10);
  let list: any[] = [];
  if (cachedRawXml) {
    const pack = parser.parse(cachedRawXml)?.responsePack;
    list = pack?.responsePackItem?.[0]?.listOrder?.order ?? [];
  } else {
    const xml = envelope(
      "ord",
      `<lst:listOrderRequest version="2.0" orderType="receivedOrder" orderVersion="2.0"><lst:requestOrder><ftr:filter><ftr:dateFrom>${dateFrom}</ftr:dateFrom></ftr:filter></lst:requestOrder></lst:listOrderRequest>`,
    );
    const { item } = await pohodaRequest(xml);
    list = item?.listOrder?.order ?? [];
  }

  // every customer's phone from all these orders (done ones too) → address book for the phones
  try {
    await upsertContacts(
      list.flatMap((o) => {
        const h = o.orderHeader ?? {};
        const a = h.partnerIdentity?.address ?? {};
        const ship = h.partnerIdentity?.shipToAddress ?? {};
        const order = str(h.number?.numberRequested ?? h.number);
        const date = str(h.date);
        const billPhones = [str(a.mobilPhone), str(a.phone)].filter(Boolean);
        // a delivery phone belongs to the delivery address (gift / other recipient), not to the buyer
        const shipPhones = [str(ship.mobilPhone), str(ship.phone)].filter(
          (p) => p && !billPhones.includes(p),
        );
        return [
          {
            phones: billPhones,
            company: str(a.company),
            name: str(a.name),
            email: str(a.email),
            street: str(a.street),
            city: str(a.city),
            zip: str(a.zip),
            ico: str(a.ico),
            order,
            date,
          },
          {
            phones: shipPhones,
            company: str(ship.company),
            name: str(ship.name),
            email: str(ship.email),
            street: str(ship.street),
            city: str(ship.city),
            zip: str(ship.zip),
            ico: "",
            order,
            date,
          },
        ];
      }),
    );
  } catch (e) {
    console.error("[contacts]", (e as Error).message);
  }

  const all = await db
    .select({
      id: products.id,
      pohodaId: products.pohodaId,
      code: products.code,
    })
    .from(products);
  const byPohoda = new Map(all.map((p) => [p.pohodaId, p.id]));
  const byCode = new Map(all.map((p) => [p.code, p.id]));

  const stats = {
    received: list.length,
    imported: 0,
    skippedExecuted: 0,
    skippedLocked: 0,
    unknownItems: [] as string[],
    importedOrders: [] as {
      orderNumber: string;
      customerName: string;
      pcs: number;
    }[],
    closedInPohoda: 0,
    closedWhilePicking: 0,
  };
  const openIds = new Set<number>();
  for (const o of list) {
    const h = o.orderHeader;
    if (!h) continue;
    const orderDate = str(h.date);
    if (orderDate && orderDate < dateFrom) continue;

    const intNote = str(h.intNote);
    const { isDoneInNote, shoptetStatus, isPaid } = parseOrderIntNote(intNote);
    if (str(h.isExecuted) === "true" || isDoneInNote) {
      stats.skippedExecuted++;
      continue;
    }
    const number = str(h.number?.numberRequested ?? h.number);
    const pohodaOrderId = parseInt(str(h.id));
    // POS sales are created by this app and get their výdejka right away – never pick them
    if (
      /^POS Chainway/.test(intNote) ||
      str(h.extId?.ids).startsWith("WMS-POS-")
    )
      continue;
    openIds.add(pohodaOrderId);
    const items: {
      productId: number;
      requestedQty: number;
      pohodaItemId: number | null;
      priceVat: number | null;
      payVat: boolean | null;
    }[] = [];
    const extraLines: {
      id: number;
      text: string;
      qty: number;
      price: number;
    }[] = [];
    for (const it of o.orderDetail?.orderItem ?? []) {
      const si = it.stockItem?.stockItem;
      if (!si) {
        // Doprava, payment, discount… – nothing to pick, but it goes into the výdejka
        const id = parseInt(str(it.id));
        const left = num(it.quantity) - num(it.delivered);
        if (Number.isFinite(id) && left > 0)
          extraLines.push({
            id,
            text: str(it.text),
            qty: left,
            price: num(it.homeCurrency?.unitPrice),
          });
        continue;
      }
      const pid = byPohoda.get(parseInt(str(si.id))) ?? byCode.get(str(si.ids));
      const qty = Math.round(num(it.quantity) - num(it.delivered));
      if (qty <= 0) continue;
      if (!pid) {
        stats.unknownItems.push(`${number}: ${str(si.ids) || str(it.text)}`);
        continue;
      }
      const itemId = parseInt(str(it.id));
      const pv = orderItemPrice(it);
      items.push({
        productId: pid,
        requestedQty: qty,
        pohodaItemId: Number.isFinite(itemId) ? itemId : null,
        priceVat: pv?.withVat ?? null,
        payVat: pv?.payVat ?? null,
      });
    }
    if (!items.length) {
      stats.skippedExecuted++;
      continue;
    }
    const existing = await db.query.orders.findFirst({
      where: eq(orders.pohodaOrderId, pohodaOrderId),
    });
    if (existing && existing.status !== "PENDING") {
      // being picked: lines stay as they are, but payment / Shoptet state follow Pohoda
      // (a bank transfer that arrives later turns platba=NE into ANO)
      const paymentNow =
        str(h.paymentType?.ids ?? h.paymentType?.paymentType) || null;
      const shopNow = shopOf(number);
      const b2bNow = shopNow ? shopNow === "fitprosport" : existing.isB2b;
      if (
        existing.isPaid !== isPaid ||
        existing.shoptetStatus !== shoptetStatus ||
        (existing.intNote ?? "") !== intNote ||
        existing.paymentType !== paymentNow ||
        existing.isB2b !== b2bNow
      )
        await db
          .update(orders)
          .set({
            isPaid,
            shoptetStatus,
            intNote: intNote || null,
            paymentType: paymentNow,
            isB2b: b2bNow,
          })
          .where(eq(orders.id, existing.id));
      stats.skippedLocked++;
      continue;
    }
    const addr = h.partnerIdentity?.address ?? {};
    const customerName =
      [str(addr.company), str(addr.name)].filter(Boolean).join(" – ") ||
      "Zákazník";
    const customerIco = str(addr.ico) || null;
    // the e-shop decides (fitprosport = B2B, fit-house = retail even for a company); other numbers: by IČO / note
    const shop = shopOf(number);
    const isB2b = shop
      ? shop === "fitprosport"
      : Boolean(customerIco) ||
        /B2B/i.test(intNote) ||
        /B2B/i.test(str(h.text));
    const paymentType =
      str(h.paymentType?.ids ?? h.paymentType?.paymentType) || null;
    const currency =
      str(o.orderSummary?.foreignCurrency?.currency?.ids).toUpperCase() || null;
    const country =
      (
        str(h.partnerIdentity?.shipToAddress?.country?.ids) ||
        str(addr.country?.ids)
      )
        .toUpperCase()
        .slice(0, 2) || null;

    if (customerName && customerName !== "Zákazník") {
      await db
        .insert(partners)
        .values({
          name: str(addr.company) || str(addr.name),
          ico: customerIco,
          city: str(addr.city) || null,
        })
        .onConflictDoNothing();
    }
    const isNew = !existing;
    await db.transaction(async (tx) => {
      const [ord] = await tx
        .insert(orders)
        .values({
          pohodaOrderId,
          orderNumber: number,
          customerName,
          customerIco,
          isB2b,
          orderDate: orderDate || null,
          intNote: intNote || null,
          shoptetStatus,
          isPaid,
          paymentType,
          extraLines,
          currency,
          country,
        })
        .onConflictDoUpdate({
          target: orders.pohodaOrderId,
          set: {
            orderNumber: number,
            customerName,
            customerIco,
            isB2b,
            orderDate: orderDate || null,
            intNote: intNote || null,
            shoptetStatus,
            isPaid,
            paymentType,
            extraLines,
            currency,
            country,
          },
        })
        .returning({ id: orders.id });
      // unchanged lines are kept as they are: a picker may have the order open right now
      // (the automatic pull runs every few minutes), and its buttons point at these rows
      const sig = (l: {
        productId: number;
        requestedQty: number;
        pohodaItemId: number | null;
        priceVat: number | null;
        payVat: boolean | null;
      }) =>
        `${l.pohodaItemId}|${l.productId}|${l.requestedQty}|${l.priceVat ?? ""}|${l.payVat ?? ""}`;
      const old = isNew
        ? []
        : await tx
            .select()
            .from(orderItems)
            .where(eq(orderItems.orderId, ord.id));
      const same =
        old.length === items.length &&
        old.every((o) => !o.removed && !o.originalProductId) &&
        old.map(sig).sort().join(";") === items.map(sig).sort().join(";");
      if (!same) {
        await tx.delete(orderItems).where(eq(orderItems.orderId, ord.id));
        await tx
          .insert(orderItems)
          .values(items.map((i) => ({ ...i, orderId: ord.id })));
      }
    });
    stats.imported++;
    if (isNew) {
      stats.importedOrders.push({
        orderNumber: number,
        customerName,
        pcs: items.reduce((s, i) => s + i.requestedQty, 0),
      });
    }
  }

  // Orders that are no longer open in Pohoda (finished or deleted there):
  // untouched ones disappear from the scanner, started ones get a warning.
  const local = await db
    .select({
      id: orders.id,
      pohodaOrderId: orders.pohodaOrderId,
      status: orders.status,
    })
    .from(orders)
    .where(sql`${orders.status} <> 'SYNCED_TO_POHODA'`);
  for (const lo of local) {
    if (openIds.has(lo.pohodaOrderId)) continue;
    if (lo.status === "PENDING") {
      await db.delete(orders).where(eq(orders.id, lo.id));
      stats.closedInPohoda++;
    } else {
      await db
        .update(orders)
        .set({
          pohodaNote:
            "⚠ V Pohodě už není otevřená (vyřízená nebo smazaná) – výdejka se nevytvoří.",
        })
        .where(eq(orders.id, lo.id));
      stats.closedWhilePicking++;
    }
  }
  return stats;
}

/* ------------------------------------------------------------------ */
/*  Documents created by the WMS: výdejka for picked orders, POS sale, */
/*  příjemka. Every send checks first whether the document already     */
/*  exists, so a lost answer from Pohoda never creates a duplicate.    */
/* ------------------------------------------------------------------ */

const extIdXml = (prefix: string, ids: string) =>
  `<${prefix}:extId><typ:ids>${esc(ids)}</typ:ids><typ:exSystemName>WMS</typ:exSystemName></${prefix}:extId>`;

/** True when the error came before/without an answer from Pohoda (the document may or may not exist) */
const isNoAnswer = (e: unknown) => {
  const m = String((e as Error)?.message ?? e);
  return !/^Pohoda:|^mServer HTTP|odmítla/.test(m);
};

export async function fetchPohodaOrderRaw(pohodaOrderId: number) {
  const { raw } = await pohodaRequest(
    envelope(
      `getord-${pohodaOrderId}`,
      `<lst:listOrderRequest version="2.0" orderVersion="2.0" orderType="receivedOrder"><lst:requestOrder><ftr:filter><ftr:id>${pohodaOrderId}</ftr:id></ftr:filter></lst:requestOrder></lst:listOrderRequest>`,
    ),
  );
  const m = raw.match(/<lst:order version="2\.0">([\s\S]*?)<\/lst:order>/);
  return m ? m[1] : null;
}

/**
 * What the customer pays for an order, read fresh from Pohoda (read-only): the order's total with VAT
 * (all VAT rates + rounding), so Doprava and discounts are included exactly as on the invoice.
 */
export async function pohodaOrderTotal(pohodaOrderId: number) {
  const inner = await fetchPohodaOrderRaw(pohodaOrderId);
  if (!inner) throw new Error("Objednávka v Pohodě není (smazaná?)");
  const sum =
    inner.match(/<ord:orderSummary>([\s\S]*?)<\/ord:orderSummary>/)?.[1] ?? "";
  const foreign =
    sum.match(/<ord:foreignCurrency>([\s\S]*?)<\/ord:foreignCurrency>/)?.[1] ??
    "";
  const cur = foreign
    .match(/<typ:currency>[\s\S]*?<typ:ids>([^<]+)<\/typ:ids>/)?.[1]
    ?.trim();
  if (cur && cur !== "CZK") {
    // order in a foreign currency (Slovak e-shop): the total in that currency
    const f = (t: string) =>
      parseFloat(
        foreign.match(new RegExp(`<typ:${t}>([^<]+)</typ:${t}>`))?.[1] ?? "0",
      ) || 0;
    const total = f("priceSum") + f("priceRound");
    if (!(total > 0))
      throw new Error("V objednávce v Pohodě není žádná částka");
    return {
      total: Math.round(total * 100) / 100,
      currency: cur,
      executed: /<ord:isExecuted>true<\/ord:isExecuted>/.test(inner),
    };
  }
  const home =
    sum.match(/<ord:homeCurrency>([\s\S]*?)<\/ord:homeCurrency>/)?.[1] ?? "";
  const val = (re: RegExp) =>
    [...home.matchAll(re)].reduce((t, m) => t + (parseFloat(m[1]) || 0), 0);
  const total =
    val(/<typ:priceNone>([^<]+)</g) +
    val(/<typ:price\w*Sum>([^<]+)</g) +
    val(/<typ:priceRound>([^<]+)</g);
  if (!home || !(total > 0))
    throw new Error("V objednávce v Pohodě není žádná částka");
  return {
    total: Math.round(total * 100) / 100,
    currency: "CZK",
    executed: /<ord:isExecuted>true<\/ord:isExecuted>/.test(inner),
  };
}

export type OrderAddress = {
  company: string;
  name: string;
  street: string;
  city: string;
  zip: string;
  country: string;
};
export type OrderContact = {
  billing: OrderAddress;
  delivery: OrderAddress | null;
  phones: string[];
  email: string;
};

/** Customer's contact from the order in Pohoda (read-only): billing + delivery address, phones, e-mail */
/** Texts of the order's non-product lines (Doprava, payment…), all of them – also already delivered ones */
export async function pohodaOrderExtraTexts(
  pohodaOrderId: number,
): Promise<string[]> {
  const inner = await fetchPohodaOrderRaw(pohodaOrderId);
  if (!inner) throw new Error("Objednávka v Pohodě není (smazaná?)");
  return [...inner.matchAll(/<ord:orderItem>([\s\S]*?)<\/ord:orderItem>/g)]
    .filter((m) => !m[1].includes("<ord:stockItem>"))
    .map((m) =>
      decodeXml(m[1].match(/<ord:text>([^<]*)<\/ord:text>/)?.[1] ?? "").trim(),
    )
    .filter(Boolean);
}

export async function pohodaOrderContact(
  pohodaOrderId: number,
): Promise<OrderContact> {
  const inner = await fetchPohodaOrderRaw(pohodaOrderId);
  if (!inner) throw new Error("Objednávka v Pohodě není (smazaná?)");
  const partner =
    inner.match(
      /<ord:partnerIdentity>([\s\S]*?)<\/ord:partnerIdentity>/,
    )?.[1] ?? "";
  const t = (block: string, tag: string) =>
    decodeXml(
      block.match(new RegExp(`<typ:${tag}>([^<]*)</typ:${tag}>`))?.[1] ?? "",
    ).trim();
  const addr = (block: string): OrderAddress => ({
    company: t(block, "company"),
    name: t(block, "name"),
    street: t(block, "street"),
    city: t(block, "city"),
    zip: t(block, "zip"),
    country: t(block, "ids"),
  });
  const billBlock =
    partner.match(/<typ:address>([\s\S]*?)<\/typ:address>/)?.[1] ?? "";
  const shipBlock =
    partner.match(/<typ:shipToAddress>([\s\S]*?)<\/typ:shipToAddress>/)?.[1] ??
    "";
  const billing = addr(billBlock);
  const delivery = shipBlock ? addr(shipBlock) : null;
  const phones = [
    ...new Set(
      [
        t(billBlock, "mobilPhone"),
        t(billBlock, "phone"),
        t(shipBlock, "mobilPhone"),
        t(shipBlock, "phone"),
      ].filter(Boolean),
    ),
  ];
  return {
    billing,
    delivery,
    phones,
    email: t(billBlock, "email") || t(shipBlock, "email"),
  };
}

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

// Pohoda ignores the extId filter in list requests (tested on 14301.14), so duplicates are found
// by a marker like [WMS-POS-12] in the internal note and by the výdejky linked to the order.
const marker = (ids: string) => `[${ids}]`;

/** Výdejky linked to an order (from its export): id + number */
function linkedVydejky(orderInner: string) {
  const out: { id: number; number: string }[] = [];
  const block =
    orderInner.match(
      /<ord:linkedDocuments>([\s\S]*?)<\/ord:linkedDocuments>/,
    )?.[1] ?? "";
  for (const m of block.matchAll(/<typ:link>([\s\S]*?)<\/typ:link>/g)) {
    if (!/<typ:sourceAgenda>issueSlip<\/typ:sourceAgenda>/.test(m[1])) continue;
    const id = Number(m[1].match(/<typ:id>(\d+)<\/typ:id>/)?.[1]);
    if (id)
      out.push({
        id,
        number: m[1].match(/<typ:number>([^<]+)<\/typ:number>/)?.[1] ?? "",
      });
  }
  return out;
}

/** Documents linked to the order other than výdejky (invoice, cash sale…) – they may have issued the stock */
function linkedOthers(orderInner: string) {
  const names: Record<string, string> = {
    issuedInvoice: "faktura",
    cashSale: "prodejka",
    vydejka: "výdejka",
    issuedCorrectiveTax: "opravný doklad",
  };
  const block =
    orderInner.match(
      /<ord:linkedDocuments>([\s\S]*?)<\/ord:linkedDocuments>/,
    )?.[1] ?? "";
  const out: string[] = [];
  for (const m of block.matchAll(/<typ:link>([\s\S]*?)<\/typ:link>/g)) {
    const agenda =
      m[1].match(/<typ:sourceAgenda>([^<]+)<\/typ:sourceAgenda>/)?.[1] ?? "";
    if (!agenda || agenda === "issueSlip") continue;
    const number = m[1].match(/<typ:number>([^<]+)<\/typ:number>/)?.[1] ?? "";
    out.push(`${names[agenda] ?? agenda}${number ? ` ${number}` : ""}`);
  }
  return out;
}

/**
 * Výdejky since the order date that belong to the order but aren't linked to it: ours (marker in the
 * note) or any whose "číslo objednávky" / text is this order's number. Read only.
 */
async function findLooseVydejky(
  orderInner: string,
  orderNumber: string,
  ids: string,
) {
  const numberOrder =
    orderInner
      .match(/<ord:numberOrder>([^<]*)<\/ord:numberOrder>/)?.[1]
      ?.trim() || orderNumber;
  const orderDate =
    orderInner.match(/<ord:date>([^<]+)<\/ord:date>/)?.[1] ?? "";
  const floor = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const from = orderDate && orderDate > floor ? orderDate : floor;
  const linked = new Set(linkedVydejky(orderInner).map((v) => v.id));
  const { raw } = await pohodaRequest(
    envelope(
      `loosevyd-${ids}`,
      `<lst:listVydejkaRequest version="2.0" vydejkaVersion="2.0"><lst:requestVydejka><ftr:filter><ftr:dateFrom>${from}</ftr:dateFrom></ftr:filter></lst:requestVydejka></lst:listVydejkaRequest>`,
    ),
  );
  let ours: { id: number; number: string } | null = null;
  const other: { id: number; number: string }[] = [];
  const nums = new Set([numberOrder, orderNumber].filter(Boolean));
  for (const m of raw.matchAll(
    /<lst:vydejka version="2\.0">([\s\S]*?)<\/lst:vydejka>/g,
  )) {
    const head =
      m[1].match(/<vyd:vydejkaHeader>([\s\S]*?)<\/vyd:vydejkaHeader>/)?.[1] ??
      "";
    const id = Number(head.match(/<vyd:id>(\d+)<\/vyd:id>/)?.[1]);
    if (!id || linked.has(id)) continue;
    const v = {
      id,
      number: head.match(/<typ:numberRequested[^>]*>([^<]+)</)?.[1] ?? "",
    };
    if (head.includes(marker(ids))) {
      ours = v;
      continue;
    }
    const no =
      head.match(/<vyd:numberOrder>([^<]*)<\/vyd:numberOrder>/)?.[1]?.trim() ??
      "";
    const text = head.match(/<vyd:text>([^<]*)<\/vyd:text>/)?.[1] ?? "";
    if (
      (no && nums.has(no)) ||
      [...nums].some(
        (n) => n.length >= 5 && new RegExp(`(^|\\D)${n}(\\D|$)`).test(text),
      )
    )
      other.push(v);
  }
  return { ours, other };
}

/** A výdejka linked to the order that this app made (its intNote has the marker) */
async function findOurVydejka(orderInner: string, ids: string) {
  for (const v of linkedVydejky(orderInner)) {
    const { raw } = await pohodaRequest(
      envelope(
        `chkvyd-${v.id}`,
        `<lst:listVydejkaRequest version="2.0" vydejkaVersion="2.0"><lst:requestVydejka><ftr:filter><ftr:id>${v.id}</ftr:id></ftr:filter></lst:requestVydejka></lst:listVydejkaRequest>`,
      ),
    );
    if (raw.includes(marker(ids))) return v;
  }
  return null;
}

/** POS order created earlier for this sale (lost answer): searched among orders since the sale day */
async function findPosOrder(sale: { id: number; createdAt: Date }) {
  const from = new Date(sale.createdAt.getTime() - 864e5)
    .toISOString()
    .slice(0, 10);
  const { raw } = await pohodaRequest(
    envelope(
      `findpos-${sale.id}`,
      `<lst:listOrderRequest version="2.0" orderVersion="2.0" orderType="receivedOrder"><lst:requestOrder><ftr:filter><ftr:dateFrom>${from}</ftr:dateFrom></ftr:filter></lst:requestOrder></lst:listOrderRequest>`,
    ),
  );
  const mk = marker(`WMS-POS-${sale.id}`);
  for (const m of raw.matchAll(
    /<lst:order version="2\.0">([\s\S]*?)<\/lst:order>/g,
  )) {
    if (!m[1].includes(mk)) continue;
    const id = Number(m[1].match(/<ord:id>(\d+)<\/ord:id>/)?.[1]);
    const number =
      m[1].match(
        /<typ:numberRequested[^>]*>([^<]+)<\/typ:numberRequested>/,
      )?.[1] ?? "";
    if (id) return { id, number, inner: m[1] };
  }
  return null;
}

/** Reads back a výdejka: total quantity per stock code */
async function vydejkaQuantities(vydejkaId: number) {
  const { raw } = await pohodaRequest(
    envelope(
      `getvyd-${vydejkaId}`,
      `<lst:listVydejkaRequest version="2.0" vydejkaVersion="2.0"><lst:requestVydejka><ftr:filter><ftr:id>${vydejkaId}</ftr:id></ftr:filter></lst:requestVydejka></lst:listVydejkaRequest>`,
    ),
  );
  const qty = new Map<string, number>();
  /** price per piece with VAT after discount, per stock code */
  const prices = new Map<string, number>();
  for (const m of raw.matchAll(
    /<vyd:vydejkaItem>([\s\S]*?)<\/vyd:vydejkaItem>/g,
  )) {
    const code = m[1].match(/<vyd:code>([^<]+)<\/vyd:code>/)?.[1]?.trim();
    const q = parseFloat(
      m[1].match(/<vyd:quantity>([^<]+)<\/vyd:quantity>/)?.[1] ?? "0",
    );
    if (code) qty.set(code, (qty.get(code) ?? 0) + q);
    const p = itemPriceVat(m[1], "vyd");
    if (code && p != null) prices.set(code, p);
  }
  const number =
    raw.match(
      /<vyd:vydejkaHeader>[\s\S]*?<typ:numberRequested[^>]*>([^<]+)</,
    )?.[1] ?? "";
  const sum =
    raw.match(/<vyd:vydejkaSummary>([\s\S]*?)<\/vyd:vydejkaSummary>/)?.[1] ??
    "";
  const currency =
    sum
      .match(
        /<vyd:foreignCurrency>[\s\S]*?<typ:currency>[\s\S]*?<typ:ids>([^<]+)<\/typ:ids>/,
      )?.[1]
      ?.trim()
      .toUpperCase() ?? "";
  return { qty, number, prices, currency };
}

/**
 * Price per piece with VAT (after the line discount) of an exported document line (výdejka / invoice).
 * Uses priceVAT/price of the line when present (exact as Pohoda counted it), else unit price + rate.
 */
function itemPriceVat(x: string, p: string): number | null {
  const q = parseFloat(
    x.match(new RegExp(`<${p}:quantity>([^<]+)<`))?.[1] ?? "0",
  );
  const hc =
    x.match(
      new RegExp(`<${p}:homeCurrency>([\\s\\S]*?)</${p}:homeCurrency>`),
    )?.[1] ?? "";
  const get = (t: string) => {
    const v = hc.match(new RegExp(`<typ:${t}>([^<]+)</typ:${t}>`))?.[1];
    return v == null ? null : parseFloat(v);
  };
  const price = get("price");
  const vat = get("priceVAT");
  if (price != null && q > 0)
    return Math.round(((price + (vat ?? 0)) / q) * 100) / 100;
  const unit = get("unitPrice");
  if (unit == null) return null;
  const payVat = x.match(new RegExp(`<${p}:payVAT>([^<]+)<`))?.[1] === "true";
  const rate = x.match(new RegExp(`<${p}:rateVAT>([^<]+)<`))?.[1] ?? "none";
  const pctRaw = x.match(new RegExp(`<${p}:percentVAT>([^<]+)<`))?.[1];
  const pct = pctRaw != null ? parseFloat(pctRaw) : (VAT_PERCENT[rate] ?? 0);
  const disc = parseFloat(
    x.match(new RegExp(`<${p}:discountPercentage>([^<]+)<`))?.[1] ?? "0",
  );
  const base = unit * (1 - disc / 100);
  return Math.round((payVat ? base : base * (1 + pct / 100)) * 100) / 100;
}

/** Item XML that sets a custom price: per piece with VAT, no discount */
function customPriceXml(l: VydejkaPlanLine) {
  if (l.priceOverride == null) return "";
  return `<vyd:payVAT>true</vyd:payVAT><vyd:discountPercentage>0</vyd:discountPercentage><vyd:homeCurrency><typ:unitPrice>${l.priceOverride.toFixed(2)}</typ:unitPrice></vyd:homeCurrency>`;
}

/**
 * The výdejka was made by hand in Pohoda (before the new process got used to): compares what it
 * issued with what was picked on the scanner and closes the order in the WMS. Writes nothing to Pohoda.
 */
async function closeDoneInPohoda(
  orderNumber: string,
  orderId: number,
  lines: VydejkaPlanLine[],
  slips: { id: number; number: string }[],
) {
  const issued = new Map<string, number>();
  const numbers: string[] = [];
  for (const v of slips) {
    const back = await vydejkaQuantities(v.id);
    numbers.push(back.number || v.number || String(v.id));
    for (const [code, q] of back.qty)
      issued.set(code, (issued.get(code) ?? 0) + q);
  }
  const picked = new Map<string, number>();
  for (const l of lines) picked.set(l.code, (picked.get(l.code) ?? 0) + l.qty);
  const warnings: string[] = [];
  for (const [code, q] of picked) {
    const got = issued.get(code) ?? 0;
    if (Math.abs(got - q) > 0.001)
      warnings.push(`${code}: vychystáno ${q} ks, ve výdejce ${got} ks`);
  }
  const label = numbers.join(", ");
  await db
    .update(orders)
    .set({
      status: "SYNCED_TO_POHODA",
      syncedAt: new Date(),
      vydejkaId: slips[0]?.id ?? null,
      vydejkaNumber: label || null,
      pohodaNote: `Výdejka ${label} – udělaná ručně v Pohodě${warnings.length ? " ⚠ " + warnings.join("; ") : " (sedí s vychystaným)"}`,
    })
    .where(eq(orders.id, orderId));
  console.log(
    `[orders] ${orderNumber} closed: výdejka ${label} made by hand in Pohoda, ${warnings.length} differences`,
  );
  return {
    producedId: "",
    producedNumber: `${label} (ručně v Pohodě)`,
    warnings,
  };
}

/** Sync screen button: the order is already done in Pohoda by hand – check and close it */
export async function closeOrderDoneInPohoda(orderId: number) {
  return whileSending("order", orderId, async () => {
    const { order, lines } = await planVydejka(orderId);
    if (order.status === "SYNCED_TO_POHODA")
      throw new Error("Objednávka už je uzavřená");
    const inner = await fetchPohodaOrderRaw(order.pohodaOrderId);
    if (!inner)
      throw new Error(
        `Objednávka ${order.orderNumber} v Pohodě neexistuje (smazaná?)`,
      );
    const slips = linkedVydejky(inner);
    if (!slips.length)
      throw new Error(
        `V Pohodě k objednávce ${order.orderNumber} žádná výdejka není – použij „Vytvořit výdejku v Pohodě“`,
      );
    return closeDoneInPohoda(order.orderNumber, orderId, lines, slips);
  });
}

export type VydejkaPlanLine = {
  kind: "link" | "swap";
  code: string;
  name: string;
  qty: number;
  orderedQty: number;
  pohodaItemId: number | null;
  originalCode?: string;
  /** order line id in this app */
  itemId: number;
  /** price per piece with VAT in the Pohoda order (null = unknown, synced by an older version) */
  priceVat: number | null;
  /** custom price per piece with VAT for the výdejka */
  priceOverride: number | null;
  vatRate: number;
  /** purchase price without VAT from the stock card (last receipt) */
  purchasingPrice: number;
};

/** What the výdejka for a picked order will contain (local data only – used for the preview, too) */
export async function planVydejka(orderId: number) {
  const order = await db.query.orders.findFirst({
    where: eq(orders.id, orderId),
    with: {
      items: {
        with: { product: true, originalProduct: true },
        orderBy: orderItems.id,
      },
    },
  });
  if (!order) throw new Error("Objednávka nenalezena");
  const lines: VydejkaPlanLine[] = [];
  const removed: string[] = [];
  const notPicked: string[] = [];
  for (const it of order.items) {
    if (it.removed) {
      removed.push(
        `${(it.originalProduct ?? it.product).code} (${it.requestedQty} ks)`,
      );
      continue;
    }
    if (it.pickedQty <= 0) {
      notPicked.push(`${it.product.code} (${it.requestedQty} ks)`);
      continue;
    }
    lines.push({
      kind: it.originalProduct ? "swap" : "link",
      code: it.product.code,
      name: it.product.name,
      qty: it.pickedQty,
      orderedQty: it.requestedQty,
      pohodaItemId: it.pohodaItemId,
      originalCode: it.originalProduct?.code,
      itemId: it.id,
      priceVat: it.priceVat,
      priceOverride: it.priceOverride,
      vatRate: it.product.vatRate,
      purchasingPrice: it.product.purchasingPrice,
    });
  }
  const warnings: string[] = [];
  if (!lines.some((l) => l.kind === "link"))
    warnings.push(
      "Žádná položka se nepřevádí přímo z objednávky – objednávku bude potřeba v Pohodě označit jako vyřízenou ručně.",
    );
  if (lines.some((l) => l.kind === "link" && !l.pohodaItemId))
    warnings.push(
      "Objednávka je stažená starší verzí – stáhni objednávky znovu.",
    );
  if (order.pohodaNote?.startsWith("⚠")) warnings.push(order.pohodaNote);
  if (order.extraLines == null && lines.length)
    warnings.push(
      "Doprava a platba nejsou známé (objednávka stažená starší verzí) – do výdejky se přesto přidají z Pohody.",
    );
  return {
    order,
    lines,
    extras: order.extraLines ?? [],
    removed,
    notPicked,
    warnings,
  };
}

/** Currency of an order (from its summary) and the delivery country (ship-to, else billing) */
function orderCurrencyInfo(inner: string) {
  const foreign =
    inner.match(
      /<ord:orderSummary>[\s\S]*?<ord:foreignCurrency>([\s\S]*?)<\/ord:foreignCurrency>/,
    )?.[1] ?? "";
  const currency =
    foreign
      .match(/<typ:currency>[\s\S]*?<typ:ids>([^<]+)<\/typ:ids>/)?.[1]
      ?.trim()
      .toUpperCase() || null;
  const party =
    inner.match(
      /<ord:partnerIdentity>([\s\S]*?)<\/ord:partnerIdentity>/,
    )?.[1] ?? "";
  const countryIn = (x: string) =>
    x
      .match(/<typ:country>[\s\S]*?<typ:ids>([^<]+)<\/typ:ids>/)?.[1]
      ?.trim()
      .toUpperCase()
      .slice(0, 2) || null;
  const ship =
    party.match(/<typ:shipToAddress>([\s\S]*?)<\/typ:shipToAddress>/)?.[1] ??
    "";
  const bill = party.match(/<typ:address>([\s\S]*?)<\/typ:address>/)?.[1] ?? "";
  return { currency, country: countryIn(ship) || countryIn(bill), foreign };
}

/** Reads the order's currency / country from Pohoda (read only) and remembers it (orders picked before this existed) */
export async function refreshOrderCurrency(orderId: number) {
  const [o] = await db
    .select({ pohodaOrderId: orders.pohodaOrderId })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!o) return null;
  const inner = await fetchPohodaOrderRaw(o.pohodaOrderId);
  if (!inner) return null;
  const { currency, country } = orderCurrencyInfo(inner);
  await db
    .update(orders)
    .set({ currency, country })
    .where(eq(orders.id, orderId));
  return { currency, country };
}

/** Rate for a foreign-currency výdejka: ČNB of the day; the order's own rate only when ČNB can't be reached */
async function docRate(cur: string, orderRate: number) {
  const c = await cnbRates();
  const r = c.rates.find((x) => x.code === cur);
  if (r)
    return {
      rate: r.rate,
      amount: r.amount,
      source: `ČNB ${c.date}${c.stale ? ", starší" : ""}`,
    };
  if (orderRate > 0)
    return { rate: orderRate, amount: 1, source: "kurz z objednávky" };
  throw new Error(`Kurz ${cur} z ČNB teď nejde zjistit – zkus to za chvíli`);
}

/**
 * Finishes a picked order in Pohoda WITHOUT changing the order itself:
 * creates one výdejka that takes exactly the picked quantities from the order lines
 * (Pohoda then marks the order as Vyřízeno); swapped products are added as normal stock lines.
 */
export async function completeOrderInPohoda(
  orderId: number,
  fallbackCode?: string | null,
) {
  if (isOrderSending(orderId))
    throw new Error(
      "Výdejka se k této objednávce právě vytváří – chvilku počkej",
    );
  return whileSending("order", orderId, () =>
    completeOrder(orderId, fallbackCode),
  );
}

async function completeOrder(orderId: number, fallbackCode?: string | null) {
  const { order, lines, removed, notPicked } = await planVydejka(orderId);
  if (order.status === "SYNCED_TO_POHODA")
    throw new Error("Již odesláno do Pohody");
  if (lines.some((l) => l.kind === "link" && !l.pohodaItemId))
    throw new Error(
      "Objednávka je stažená starší verzí – stáhni objednávky znovu a dokonči ji znovu.",
    );

  const extId = `WMS-ORD-${order.pohodaOrderId}`;
  const markDone = async (note: string, vyd?: { id: string; number: string }) =>
    db
      .update(orders)
      .set({
        status: "SYNCED_TO_POHODA",
        pohodaNote: note,
        syncedAt: new Date(),
        ...(vyd
          ? {
              vydejkaId: Number(vyd.id) || null,
              vydejkaNumber: vyd.number || null,
            }
          : {}),
      })
      .where(eq(orders.id, orderId));

  const inner = await fetchPohodaOrderRaw(order.pohodaOrderId);
  if (!inner)
    throw new Error(
      `Objednávka ${order.orderNumber} v Pohodě neexistuje (smazaná?)`,
    );

  // 1) Výdejka already made by us earlier (lost answer)? Then just finish locally.
  const existing = await findOurVydejka(inner, extId);
  if (existing) {
    await markDone(
      `Výdejka ${existing.number || existing.id} (už existovala)`,
      { id: String(existing.id), number: existing.number },
    );
    return {
      producedId: String(existing.id),
      producedNumber: existing.number,
      warnings: [] as string[],
    };
  }

  // 2) Somebody already made the výdejka by hand in Pohoda: don't issue twice – check it and close
  const manual = linkedVydejky(inner);
  if (manual.length)
    return closeDoneInPohoda(order.orderNumber, orderId, lines, manual);
  if (/<ord:isExecuted>true<\/ord:isExecuted>/.test(inner))
    throw new Error(
      `Objednávka ${order.orderNumber} je v Pohodě vyřízená, ale bez výdejky – zkontroluj ji v Pohodě.`,
    );
  // 3) Another document took the goods from the order (e.g. an invoice made straight from it issues stock itself)
  const others = linkedOthers(inner);
  if (others.length)
    throw new Error(
      `K objednávce ${order.orderNumber} už je v Pohodě ${others.join(", ")} – výdejku nedělám, aby se zboží nevydalo dvakrát. Zkontroluj to v Pohodě.`,
    );
  // 4) A výdejka for this order that is NOT linked to it (typed in by hand, or ours whose link got lost)
  const loose = await findLooseVydejky(inner, order.orderNumber, extId);
  if (loose.ours) {
    await markDone(
      `Výdejka ${loose.ours.number || loose.ours.id} (už existovala)`,
      { id: String(loose.ours.id), number: loose.ours.number },
    );
    return {
      producedId: String(loose.ours.id),
      producedNumber: loose.ours.number,
      warnings: [] as string[],
    };
  }
  if (loose.other.length)
    throw new Error(
      `V Pohodě už je výdejka ${loose.other.map((v) => v.number || v.id).join(", ")} s číslem objednávky ${order.orderNumber}, jen není s objednávkou propojená – výdejku nedělám. Zkontroluj ji v Pohodě; když je správná, dej v Synchronizaci „Vyřízeno ručně“.`,
    );
  const pohodaItems = new Map<number, string>();
  for (const m of inner.matchAll(
    /<ord:orderItem>([\s\S]*?)<\/ord:orderItem>/g,
  )) {
    const id = m[1].match(/<ord:id>(\d+)<\/ord:id>/)?.[1];
    if (id) pohodaItems.set(Number(id), m[1]);
  }
  for (const l of lines) {
    if (l.kind === "link" && !pohodaItems.has(l.pohodaItemId!))
      throw new Error(
        `Položka ${l.code} už v objednávce v Pohodě není – objednávka se mezitím změnila, stáhni ji znovu.`,
      );
  }

  // Currency of the výdejka: the picker's choice, else the suggestion (EUR order / parcel to Slovakia → EUR)
  const ci = orderCurrencyInfo(inner);
  const docCur: DocCurrency =
    order.vydejkaCurrency === "EUR" || order.vydejkaCurrency === "CZK"
      ? order.vydejkaCurrency
      : suggestCurrency(ci).currency;
  const sumForeign = ci.foreign;
  const orderCur = ci.currency || "CZK";
  const fx =
    docCur === "CZK"
      ? null
      : await docRate(
          docCur,
          orderCur === docCur
            ? parseFloat(
                sumForeign.match(/<typ:rate>([^<]+)<\/typ:rate>/)?.[1] ?? "",
              )
            : NaN,
        );
  /** unit price of an order line in the výdejka's currency (the order's own EUR price when it is in EUR) */
  const unitIn = (x: string): number | null => {
    if (!fx) return null;
    const block = (t: string) =>
      x.match(new RegExp(`<ord:${t}>([\\s\\S]*?)</ord:${t}>`))?.[1] ?? "";
    const up = (b: string) => {
      const v = b.match(/<typ:unitPrice>([^<]+)<\/typ:unitPrice>/)?.[1];
      return v == null ? null : parseFloat(v);
    };
    const f = up(block("foreignCurrency"));
    if (orderCur === docCur && f != null && Number.isFinite(f)) return f;
    const h = up(block("homeCurrency"));
    return h != null && Number.isFinite(h)
      ? Math.round((h / fx.rate) * fx.amount * 100) / 100
      : null;
  };
  const payVatOf = (x: string) =>
    x.match(/<ord:payVAT>([^<]+)<\/ord:payVAT>/)?.[1];
  /** price elements of a line in a foreign-currency výdejka (payVAT as in the order, the price in EUR) */
  const fxPrice = (x: string) => {
    const p = unitIn(x);
    const pv = payVatOf(x);
    return `${pv ? `<vyd:payVAT>${pv}</vyd:payVAT>` : ""}${p != null ? `<vyd:foreignCurrency><typ:unitPrice>${p.toFixed(2)}</typ:unitPrice></vyd:foreignCurrency>` : ""}`;
  };
  /** a custom price (CZK with VAT) in the výdejka's currency */
  const customPrice = (l: VydejkaPlanLine) =>
    !fx || l.priceOverride == null
      ? customPriceXml(l)
      : `<vyd:payVAT>true</vyd:payVAT><vyd:discountPercentage>0</vyd:discountPercentage><vyd:foreignCurrency><typ:unitPrice>${((l.priceOverride / fx.rate) * fx.amount).toFixed(2)}</typ:unitPrice></vyd:foreignCurrency>`;

  // Header: same partner and customer order number as the order, so the invoice made from the výdejka pairs with it
  const partnerXml =
    inner.match(
      /<ord:partnerIdentity>([\s\S]*?)<\/ord:partnerIdentity>/,
    )?.[1] ?? "";
  const numberOrder =
    inner.match(/<ord:numberOrder>([^<]*)<\/ord:numberOrder>/)?.[1] ?? "";
  const picker = order.pickedBy || fallbackCode || null;
  const mods = [
    ...lines
      .filter((l) => l.kind === "swap")
      .map((l) => `záměna ${l.originalCode}->${l.code}`),
    ...removed.map((r) => `vyřazeno ${r}`),
    ...notPicked.map((r) => `nevychystáno ${r}`),
    ...lines
      .filter((l) => l.qty < l.orderedQty)
      .map((l) => `${l.code} jen ${l.qty}/${l.orderedQty} ks`),
  ];
  const card = await cardPaymentForOrder(order.id);
  const cardNote =
    card?.status === "PAID"
      ? ` | Zaplaceno kartou na prodejně: ${card.price / 100} Kč, Comgate ${card.transId}`
      : "";
  const fxNote = fx
    ? ` | ${docCur}, kurz ${fx.rate}${fx.amount !== 1 ? `/${fx.amount}` : ""} (${fx.source})`
    : "";
  const intNote = `WMS: vychystal=${signature(picker)}${mods.length ? " | " + mods.join(", ") : ""}${cardNote}${fxNote} ${marker(extId)}`;

  const itemsXml = lines
    .map((l) => {
      if (l.kind === "link") {
        return `<vyd:vydejkaItem><vyd:link><typ:sourceAgenda>receivedOrder</typ:sourceAgenda><typ:sourceItemId>${l.pohodaItemId}</typ:sourceItemId><typ:settingsSourceDocumentOrderItem><typ:linkOrderItemToIssueSlip>setFlagExecuted</typ:linkOrderItemToIssueSlip></typ:settingsSourceDocumentOrderItem></vyd:link><vyd:quantity>${l.qty}</vyd:quantity>${l.priceOverride != null ? customPrice(l) : fx ? fxPrice(pohodaItems.get(l.pohodaItemId!) ?? "") : ""}</vyd:vydejkaItem>`;
      }
      if (l.priceOverride != null) {
        const orig =
          [...pohodaItems.values()].find((x) =>
            x.includes(`<typ:ids>${l.originalCode}</typ:ids>`),
          ) ?? "";
        const rate = orig.match(
          /<ord:rateVAT[^>]*>([^<]+)<\/ord:rateVAT>/,
        )?.[1];
        return `<vyd:vydejkaItem><vyd:text>${esc(l.name)}</vyd:text><vyd:quantity>${l.qty}</vyd:quantity>${rate ? `<vyd:rateVAT>${rate}</vyd:rateVAT>` : ""}${customPrice(l)}<vyd:note>${esc(`Záměna za ${l.originalCode}`)}</vyd:note><vyd:code>${esc(l.code)}</vyd:code><vyd:stockItem><typ:stockItem><typ:ids>${esc(l.code)}</typ:ids></typ:stockItem></vyd:stockItem></vyd:vydejkaItem>`;
      }
      // Swapped product: same price as the ordered one
      const orig =
        [...pohodaItems.values()].find((x) =>
          x.includes(`<typ:ids>${l.originalCode}</typ:ids>`),
        ) ?? "";
      const price = orig.match(
        /<ord:homeCurrency>[\s\S]*?<typ:unitPrice>([^<]+)<\/typ:unitPrice>/,
      )?.[1];
      const payVat = payVatOf(orig);
      const rate = orig.match(/<ord:rateVAT[^>]*>([^<]+)<\/ord:rateVAT>/)?.[1];
      const fp = fx ? unitIn(orig) : null;
      const priceXml = fx
        ? fp != null
          ? `<vyd:foreignCurrency><typ:unitPrice>${fp.toFixed(2)}</typ:unitPrice></vyd:foreignCurrency>`
          : ""
        : price
          ? `<vyd:homeCurrency><typ:unitPrice>${price}</typ:unitPrice></vyd:homeCurrency>`
          : "";
      return `<vyd:vydejkaItem><vyd:text>${esc(l.name)}</vyd:text><vyd:quantity>${l.qty}</vyd:quantity>${payVat ? `<vyd:payVAT>${payVat}</vyd:payVAT>` : ""}${rate ? `<vyd:rateVAT>${rate}</vyd:rateVAT>` : ""}${priceXml}<vyd:note>${esc(`Záměna za ${l.originalCode}`)}</vyd:note><vyd:code>${esc(l.code)}</vyd:code><vyd:stockItem><typ:stockItem><typ:ids>${esc(l.code)}</typ:ids></typ:stockItem></vyd:stockItem></vyd:vydejkaItem>`;
    })
    .join("");
  if (!itemsXml)
    throw new Error("Nic k vydání – objednávka nemá žádnou napípanou položku.");

  // Doprava, payment, discounts: lines without a stock item, taken over from the order as they are
  // (Pohoda copies text, price and VAT and marks them done in the order)
  const extrasXml = [...pohodaItems.entries()]
    .filter(([, x]) => !/<ord:stockItem>/.test(x))
    .map(([id, x]) => {
      const q = parseFloat(
        x.match(/<ord:quantity>([^<]+)<\/ord:quantity>/)?.[1] ?? "0",
      );
      const done = parseFloat(
        x.match(/<ord:delivered>([^<]+)<\/ord:delivered>/)?.[1] ?? "0",
      );
      const left = Math.round((q - done) * 1000) / 1000;
      if (!(left > 0)) return "";
      return `<vyd:vydejkaItem><vyd:link><typ:sourceAgenda>receivedOrder</typ:sourceAgenda><typ:sourceItemId>${id}</typ:sourceItemId><typ:settingsSourceDocumentOrderItem><typ:linkOrderItemToIssueSlip>setFlagExecuted</typ:linkOrderItemToIssueSlip></typ:settingsSourceDocumentOrderItem></vyd:link><vyd:quantity>${left}</vyd:quantity>${fx ? fxPrice(x) : ""}</vyd:vydejkaItem>`;
    })
    .join("");

  const xml = envelope(
    `vyd${order.id}`,
    `<vyd:vydejka version="2.0"><vyd:vydejkaHeader>${extIdXml("vyd", extId)}<vyd:date>${today()}</vyd:date>${numberOrder ? `<vyd:numberOrder>${numberOrder}</vyd:numberOrder>` : ""}<vyd:text>${esc(`Výdej k obj. ${order.orderNumber}`)}</vyd:text>${partnerXml ? `<vyd:partnerIdentity>${partnerXml}</vyd:partnerIdentity>` : ""}<vyd:intNote>${esc(intNote)}</vyd:intNote></vyd:vydejkaHeader><vyd:vydejkaDetail>${itemsXml}${extrasXml}</vyd:vydejkaDetail>${
      fx
        ? `<vyd:vydejkaSummary><vyd:foreignCurrency><typ:currency><typ:ids>${docCur}</typ:ids></typ:currency><typ:rate>${fx.rate}</typ:rate><typ:amount>${fx.amount}</typ:amount></vyd:foreignCurrency></vyd:vydejkaSummary>`
        : ""
    }</vyd:vydejka>`,
  );
  const { item } = await pohodaRequest(xml);
  const producedId = str(item?.vydejkaResponse?.producedDetails?.id);

  // 3) Check what Pohoda really issued (it silently issues less when its stock is lower)
  const warnings: string[] = [];
  let producedNumber = str(item?.vydejkaResponse?.producedDetails?.number);
  if (producedId) {
    try {
      const back = await vydejkaQuantities(Number(producedId));
      producedNumber = producedNumber || back.number;
      const want = new Map<string, number>();
      for (const l of lines) want.set(l.code, (want.get(l.code) ?? 0) + l.qty);
      for (const [code, q] of want) {
        const got = back.qty.get(code) ?? 0;
        if (Math.abs(got - q) > 0.001)
          warnings.push(
            `${code}: vydáno ${got} ks místo ${q} ks (v Pohodě chybí sklad?)`,
          );
      }
      if (fx && back.currency !== docCur)
        warnings.push(
          `Výdejka měla být v ${docCur}, ale Pohoda ji udělala v ${back.currency || "CZK"} – oprav ji v Pohodě`,
        );
      if (!fx && back.currency && back.currency !== "CZK")
        warnings.push(
          `Výdejka je v ${back.currency}, měla být v CZK – zkontroluj ji v Pohodě`,
        );
      // custom prices: check Pohoda really used them
      for (const l of lines) {
        if (l.priceOverride == null || fx) continue;
        const got = back.prices.get(l.code);
        if (got == null || Math.abs(got - l.priceOverride) > 0.011)
          warnings.push(
            `${l.code}: cena ve výdejce ${got == null ? "?" : got.toFixed(2)} Kč místo ${l.priceOverride.toFixed(2)} Kč s DPH – oprav ji v Pohodě`,
          );
      }
    } catch {
      warnings.push(
        "Nepodařilo se ověřit množství ve výdejce – zkontroluj ji v Pohodě.",
      );
    }
  }
  await markDone(
    `Výdejka ${producedNumber || producedId || "OK"}${warnings.length ? " ⚠ " + warnings.join("; ") : ""}`,
    {
      id: producedId,
      number: producedNumber,
    },
  );
  return { producedId, producedNumber, warnings };
}

export type PosCheckoutItem = {
  code: string;
  name: string;
  qty: number;
  unitPriceWithVat: number;
  vatRate: number;
};

type PosSaleRow = typeof posQueue.$inferSelect;

/** Saves a POS sale locally first – nothing is lost if Pohoda is offline or does not answer */
export async function enqueuePosOrder(input: {
  /** chosen after the order exists; 'pending' until then */
  paymentMethod: string;
  tier: string;
  items: PosCheckoutItem[];
  operatorCode?: string | null;
  customerName?: string;
  variableSymbol?: string | null;
  /** customer from the Pohoda address book (partners.id) */
  partnerId?: number | null;
}) {
  if (!input.items.length) throw new Error("Košík je prázdný");
  const totalWithVat = input.items.reduce(
    (s, i) => s + i.unitPriceWithVat * i.qty,
    0,
  );
  const [row] = await db
    .insert(posQueue)
    .values({
      paymentMethod: input.paymentMethod,
      tier: input.tier,
      operatorCode: input.operatorCode ?? null,
      totalWithVat,
      itemsJson: JSON.stringify(input.items),
      customerName: input.customerName?.trim() || null,
      variableSymbol: input.variableSymbol || null,
      partnerId: input.partnerId ?? null,
      syncedToPohoda: false,
    })
    .returning();
  return row;
}

export const POS_PAY_LABEL: Record<string, string> = {
  cash: "Hotově",
  card: "Kartou",
  qr: "QR platba",
};
const POS_PAY_TYPE: Record<string, string> = {
  cash: "cash",
  card: "creditcard",
  qr: "draft",
};

/** VS for the bank/terminal = digits of the Pohoda order number (max 10) */
export const vsFromOrderNumber = (n: string) => n.replace(/\D/g, "").slice(-10);

export const loadSale = async (id: number) =>
  (await db.select().from(posQueue).where(eq(posQueue.id, id)).limit(1))[0];

/**
 * POS step 1 (before payment): creates the received order in Pohoda and returns its number.
 * The payment method chosen at "Zaplatit" goes to the order (forma úhrady), so the accountant sees
 * how it was paid; a change of method deletes the order and creates a new one (setPosPaymentMethod).
 */
export async function createPosOrder(sale: PosSaleRow) {
  if (sale.pohodaOrderId)
    return {
      orderId: sale.pohodaOrderId,
      orderNumber: sale.pohodaOrderNumber ?? "",
    };
  let items: PosCheckoutItem[] = [];
  try {
    items = JSON.parse(sale.itemsJson);
  } catch {}
  const orderExt = `WMS-POS-${sale.id}`;
  let orderId: number | null = null;
  let orderNumber = "";
  const found = await findPosOrder(sale);
  if (found) {
    orderId = found.id;
    orderNumber = found.number;
  } else {
    const itemsXml = items
      .map((it) => {
        const rateVat =
          it.vatRate >= 20 ? "high" : it.vatRate > 0 ? "low" : "none";
        return `<ord:orderItem><ord:text>${esc(it.name)}</ord:text><ord:quantity>${it.qty}</ord:quantity><ord:unit>ks</ord:unit><ord:payVAT>true</ord:payVAT><ord:rateVAT>${rateVat}</ord:rateVAT><ord:homeCurrency><typ:unitPrice>${it.unitPriceWithVat.toFixed(2)}</typ:unitPrice></ord:homeCurrency><ord:code>${esc(it.code)}</ord:code><ord:stockItem><typ:stockItem><typ:ids>${esc(it.code)}</typ:ids></typ:stockItem></ord:stockItem></ord:orderItem>`;
      })
      .join("");
    const payType = POS_PAY_TYPE[sale.paymentMethod];
    const pay = POS_PAY_LABEL[sale.paymentMethod];
    const partner = sale.partnerId
      ? (
          await db
            .select()
            .from(partners)
            .where(eq(partners.id, sale.partnerId))
            .limit(1)
        )[0]
      : null;
    // customer from the address book: linked by its id, so the výdejka and invoice have the full address
    const partnerXml = partner
      ? `${partner.pohodaId ? `<typ:id>${partner.pohodaId}</typ:id>` : ""}<typ:address><typ:company>${esc(partner.name)}</typ:company>${partner.city ? `<typ:city>${esc(partner.city)}</typ:city>` : ""}${partner.street ? `<typ:street>${esc(partner.street)}</typ:street>` : ""}${partner.zip ? `<typ:zip>${esc(partner.zip)}</typ:zip>` : ""}${partner.ico ? `<typ:ico>${esc(partner.ico)}</typ:ico>` : ""}${partner.dic ? `<typ:dic>${esc(partner.dic)}</typ:dic>` : ""}</typ:address>`
      : `<typ:address><typ:name>${esc(sale.customerName || "Pokladna (Koncový zákazník)")}</typ:name></typ:address>`;
    const xml = envelope(
      `pos-${sale.id}`,
      `<ord:order version="2.0"><ord:orderHeader>${extIdXml("ord", orderExt)}<ord:orderType>receivedOrder</ord:orderType><ord:date>${today()}</ord:date><ord:text>${esc(pay ? `Prodej na pokladně – ${pay}` : "Prodej na pokladně")}</ord:text><ord:partnerIdentity>${partnerXml}</ord:partnerIdentity>${payType ? `<ord:paymentType><typ:paymentType>${payType}</typ:paymentType></ord:paymentType>` : ""}<ord:intNote>${esc(`POS Chainway | Hladina: ${sale.tier.toUpperCase()}${pay ? ` | Platba: ${pay}` : ""} | WMS: prodal=${signature(sale.operatorCode, sale.createdAt)} ${marker(orderExt)}`)}</ord:intNote></ord:orderHeader><ord:orderDetail>${itemsXml}</ord:orderDetail></ord:order>`,
    );
    const { item } = await pohodaRequest(xml);
    const d = item?.orderResponse?.producedDetails;
    orderId = Number(str(d?.id)) || null;
    orderNumber = str(d?.number);
  }
  if (!orderId) throw new Error("Pohoda nevrátila ID objednávky");
  if (!orderNumber) {
    const inner = await fetchPohodaOrderRaw(orderId);
    orderNumber = inner?.match(/<typ:numberRequested[^>]*>([^<]+)</)?.[1] ?? "";
  }
  const vs = sale.variableSymbol || vsFromOrderNumber(orderNumber) || null;
  await db
    .update(posQueue)
    .set({
      pohodaOrderId: orderId,
      pohodaOrderNumber: orderNumber || null,
      variableSymbol: vs,
      lastError: null,
    })
    .where(eq(posQueue.id, sale.id));
  return { orderId, orderNumber };
}

/** POS step 2 (after payment): výdejka from the whole order with the real payment method and VS */
export async function finishPosSale(sale: PosSaleRow) {
  const vydExt = `WMS-POSV-${sale.id}`;
  if (!sale.pohodaOrderId) throw new Error("Prodej nemá objednávku v Pohodě");
  const inner = await fetchPohodaOrderRaw(sale.pohodaOrderId);
  if (!inner)
    throw new Error(`Objednávka ${sale.pohodaOrderNumber} v Pohodě není`);
  // The POS order only ever gets our own výdejka – any linked one means it is done
  const found = linkedVydejky(inner)[0] ?? null;
  let vydNumber = found ? found.number || String(found.id) : "";
  if (!found) {
    const card =
      sale.paymentMethod === "card"
        ? await paidCardPaymentForSale(sale.id)
        : null;
    const pay = POS_PAY_LABEL[sale.paymentMethod] ?? sale.paymentMethod;
    const cardNote = card
      ? ` | Comgate ${card.transId}${card.cardNumber ? " " + card.cardNumber : ""}`
      : "";
    const vs = sale.variableSymbol;
    const xml = envelope(
      `posv-${sale.id}`,
      `<vyd:vydejka version="2.0"><vyd:links><typ:link><typ:sourceAgenda>receivedOrder</typ:sourceAgenda><typ:sourceDocument><typ:number>${esc(sale.pohodaOrderNumber ?? "")}</typ:number></typ:sourceDocument></typ:link></vyd:links><vyd:vydejkaHeader>${extIdXml("vyd", vydExt)}<vyd:date>${today()}</vyd:date>${vs ? `<vyd:symPar>${vs}</vyd:symPar>` : ""}<vyd:numberOrder>${esc(sale.pohodaOrderNumber ?? "")}</vyd:numberOrder><vyd:text>${esc(`Prodej na pokladně (${pay}) – obj. ${sale.pohodaOrderNumber}`)}</vyd:text><vyd:paymentType><typ:paymentType>${POS_PAY_TYPE[sale.paymentMethod] ?? "cash"}</typ:paymentType></vyd:paymentType><vyd:intNote>${esc(`POS Chainway | Platba: ${pay}${cardNote}${vs ? ` | VS: ${vs}` : ""} | WMS: prodal=${signature(sale.operatorCode, sale.createdAt)} ${marker(vydExt)}`)}</vyd:intNote></vyd:vydejkaHeader></vyd:vydejka>`,
    );
    const { item } = await pohodaRequest(xml);
    const d = item?.vydejkaResponse?.producedDetails;
    vydNumber = str(d?.number) || str(d?.id) || "OK";
  }
  await db
    .update(posQueue)
    .set({ syncedToPohoda: true, vydejkaNumber: vydNumber, lastError: null })
    .where(eq(posQueue.id, sale.id));
  return vydNumber;
}

/** Both steps, each skipped when already done – used for paid sales waiting in the queue */
export async function processPosSale(sale: PosSaleRow) {
  // one run per sale at a time: the counter and the Sync screen sending it together would make two výdejky
  if (isSending("pos", sale.id))
    return {
      ok: false as const,
      error: "Prodej se právě posílá do Pohody – chvilku počkej",
      orderNumber: sale.pohodaOrderNumber ?? "",
    };
  try {
    return await whileSending("pos", sale.id, async () => {
      // read it again inside the lock – another run may have just finished it
      const now = (await loadSale(sale.id)) ?? sale;
      if (now.syncedToPohoda)
        return {
          ok: true as const,
          orderNumber: now.pohodaOrderNumber ?? "",
          vydejkaNumber: now.vydejkaNumber ?? "",
        };
      const { orderNumber } = await createPosOrder(now);
      const fresh = await loadSale(sale.id);
      const vydejkaNumber = await finishPosSale(fresh);
      return { ok: true as const, orderNumber, vydejkaNumber };
    });
  } catch (e) {
    await db
      .update(posQueue)
      .set({ lastError: (e as Error).message })
      .where(eq(posQueue.id, sale.id));
    return {
      ok: false as const,
      error: (e as Error).message,
      orderNumber: sale.pohodaOrderNumber ?? "",
    };
  }
}

/** Marks the sale paid and (when Pohoda is online) creates the výdejka */
export async function payPosSale(
  id: number,
  method: "cash" | "card" | "qr",
  online: boolean,
) {
  const sale = await loadSale(id);
  if (!sale) throw new Error("Prodej nenalezen");
  if (sale.syncedToPohoda)
    return {
      ok: true as const,
      queued: false,
      orderNumber: sale.pohodaOrderNumber ?? "",
      vydejkaNumber: sale.vydejkaNumber ?? "",
    };
  // the order in Pohoda carries the payment method: paying differently needs a new order first
  if (
    sale.pohodaOrderId &&
    sale.paymentMethod !== "pending" &&
    sale.paymentMethod !== method
  ) {
    throw new Error(
      `Objednávka je vytvořená na platbu ${POS_PAY_LABEL[sale.paymentMethod] ?? sale.paymentMethod} – nejdřív změň způsob platby`,
    );
  }
  await db
    .update(posQueue)
    .set({ paid: true, paymentMethod: method })
    .where(eq(posQueue.id, id));
  if (!online)
    return {
      ok: true as const,
      queued: true,
      orderNumber: sale.pohodaOrderNumber ?? "",
    };
  const r = await processPosSale({
    ...sale,
    paid: true,
    paymentMethod: method,
  });
  return r.ok
    ? { ...r, queued: false }
    : {
        ok: true as const,
        queued: true,
        orderNumber: r.orderNumber,
        error: r.error,
      };
}

/** Cancels an unpaid sale: deletes the order this app created in Pohoda (no výdejka exists yet) */
export async function cancelPosSale(id: number) {
  const sale = await loadSale(id);
  if (!sale) return;
  if (sale.paid || sale.syncedToPohoda)
    throw new Error("Prodej už je zaplacený – nejde zrušit");
  await deletePosOrder(sale);
  await db.delete(posQueue).where(eq(posQueue.id, id));
}

/** Deletes the (unpaid) order this app created for the sale in Pohoda */
export async function deletePosOrder(sale: PosSaleRow) {
  if (!sale.pohodaOrderId) return;
  const { pack } = await pohodaRequest(
    envelope(
      `posdel-${sale.id}-${Date.now()}`,
      `<ord:order version="2.0"><ord:actionType><ord:delete><ftr:filter agenda="prijate_objednavky"><ftr:id>${sale.pohodaOrderId}</ftr:id></ftr:filter></ord:delete></ord:actionType></ord:order>`,
    ),
  );
  if (
    (pack?.responsePackItem ?? []).some((ri: any) => ri["@_state"] === "error")
  )
    throw new Error(
      "Pohoda objednávku nesmazala – smaž ji ručně: " + sale.pohodaOrderNumber,
    );
  await db
    .update(posQueue)
    .set({ pohodaOrderId: null, pohodaOrderNumber: null, variableSymbol: null })
    .where(eq(posQueue.id, sale.id));
}

/** Sends the given (or all) paid POS sales that are still waiting */
export async function pushQueuedPosSalesToPohoda(onlyIds?: number[]) {
  const rows = await db
    .select()
    .from(posQueue)
    .where(and(eq(posQueue.syncedToPohoda, false), eq(posQueue.paid, true)))
    .orderBy(posQueue.id);
  const results: {
    id: number;
    ok: boolean;
    orderNumber: string;
    vydejkaNumber?: string;
    error?: string;
    totalWithVat: number;
  }[] = [];
  for (const sale of rows) {
    if (onlyIds?.length && !onlyIds.includes(sale.id)) continue;
    const r = await processPosSale(sale);
    results.push({ id: sale.id, totalWithVat: sale.totalWithVat, ...r });
  }
  return results;
}

/* ------------------------------------------------------------------ */
/*  Invoice from výdejka (manual button "Přenést na fakturu").          */
/*  Pohoda transfers the whole výdejka (items, prices, partner) into a  */
/*  new issued invoice – same as "Přenos" done by hand in Pohoda.       */
/* ------------------------------------------------------------------ */

export type InvoiceSource = { kind: "order" | "pos"; id: number };

/** Number series of issued invoices (Pohoda prefix → meaning) */
export const INVOICE_SERIES = [
  { ids: "265", label: "Pokladna / terminál Comgate" },
  { ids: "266", label: "Maloobchod (objednávky)" },
  { ids: "267", label: "Zahraniční velkoobchod s DIČ" },
  { ids: "268", label: "Zahraniční bez DIČ" },
  { ids: "269", label: "Velkoobchod ČR" },
] as const;
export type InvoiceSeries = (typeof INVOICE_SERIES)[number]["ids"];
const isSeries = (v: unknown): v is InvoiceSeries =>
  INVOICE_SERIES.some((x) => x.ids === v);

/**
 * Suggested series from the customer of the order (read fresh from Pohoda):
 * POS → 265; abroad → 267 with DIČ / 268 without; Czech company (IČO/DIČ or B2B) → 269; else 266.
 */
export async function suggestInvoiceSeries(
  src: InvoiceSource,
): Promise<{ series: InvoiceSeries; reason: string }> {
  if (src.kind === "pos")
    return { series: "265", reason: "prodej na pokladně" };
  const [o] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, src.id))
    .limit(1);
  if (!o) throw new Error("Objednávka nenalezena");
  // paid by card on the Comgate terminal at the counter → 265 ("terminál Comgate")
  const card = await cardPaymentForOrder(o.id);
  if (card?.status === "PAID")
    return {
      series: "265",
      reason: `zaplaceno kartou na prodejně (Comgate ${card.transId})`,
    };
  const inner = await fetchPohodaOrderRaw(o.pohodaOrderId);
  const pi =
    inner?.match(
      /<ord:partnerIdentity>([\s\S]*?)<\/ord:partnerIdentity>/,
    )?.[1] ?? "";
  const addr = pi.match(/<typ:address>([\s\S]*?)<\/typ:address>/)?.[1] ?? pi;
  const country =
    (
      addr.match(/<typ:country>[\s\S]*?<typ:ids>([^<]*)<\/typ:ids>/)?.[1] ??
      "CZ"
    )
      .trim()
      .toUpperCase() || "CZ";
  const dic = addr.match(/<typ:dic>([^<]*)<\/typ:dic>/)?.[1]?.trim() ?? "";
  const ico = addr.match(/<typ:ico>([^<]*)<\/typ:ico>/)?.[1]?.trim() ?? "";
  if (country !== "CZ")
    return dic
      ? { series: "267", reason: `${country}, DIČ ${dic}` }
      : { series: "268", reason: `${country}, bez DIČ` };
  // a company by its data – not by the e-shop (isB2b now means fitprosport, which also has people without IČO)
  if (dic || ico || o.customerIco || /B2B/i.test(o.intNote ?? ""))
    return {
      series: "269",
      reason: ["firma", ico && `IČO ${ico}`, dic && `DIČ ${dic}`]
        .filter(Boolean)
        .join(", "),
    };
  return { series: "266", reason: "zákazník bez IČO" };
}

/** Linked documents of one agenda from an export (<x:linkedDocuments>) */
function linkedDocs(inner: string, prefix: string, agenda: string) {
  const out: { id: number; number: string }[] = [];
  const block =
    inner.match(
      new RegExp(
        `<${prefix}:linkedDocuments>([\\s\\S]*?)</${prefix}:linkedDocuments>`,
      ),
    )?.[1] ?? "";
  for (const m of block.matchAll(/<typ:link>([\s\S]*?)<\/typ:link>/g)) {
    if (!m[1].includes(`<typ:sourceAgenda>${agenda}</typ:sourceAgenda>`))
      continue;
    const id = Number(m[1].match(/<typ:id>(\d+)<\/typ:id>/)?.[1]);
    if (id)
      out.push({
        id,
        number: m[1].match(/<typ:number>([^<]+)<\/typ:number>/)?.[1] ?? "",
      });
  }
  return out;
}

async function fetchVydejkaRaw(id: number) {
  const { raw } = await pohodaRequest(
    envelope(
      `getvyd-${id}`,
      `<lst:listVydejkaRequest version="2.0" vydejkaVersion="2.0"><lst:requestVydejka><ftr:filter><ftr:id>${id}</ftr:id></ftr:filter></lst:requestVydejka></lst:listVydejkaRequest>`,
    ),
  );
  return (
    raw.match(/<lst:vydejka version="2\.0">([\s\S]*?)<\/lst:vydejka>/)?.[1] ??
    null
  );
}

async function fetchInvoiceRaw(id: number) {
  const { raw } = await pohodaRequest(
    envelope(
      `getinv-${id}`,
      `<lst:listInvoiceRequest version="2.0" invoiceType="issuedInvoice" invoiceVersion="2.0"><lst:requestInvoice><ftr:filter><ftr:id>${id}</ftr:id></ftr:filter></lst:requestInvoice></lst:listInvoiceRequest>`,
    ),
  );
  return (
    raw.match(/<lst:invoice version="2\.0">([\s\S]*?)<\/lst:invoice>/)?.[1] ??
    null
  );
}

/** Invoice made earlier by this app (answer lost): searched by the marker since the given day */
async function findOurInvoice(ext: string, since: Date) {
  const from = new Date(since.getTime() - 864e5).toISOString().slice(0, 10);
  const { raw } = await pohodaRequest(
    envelope(
      `findinv-${ext}`,
      `<lst:listInvoiceRequest version="2.0" invoiceType="issuedInvoice" invoiceVersion="2.0"><lst:requestInvoice><ftr:filter><ftr:dateFrom>${from}</ftr:dateFrom></ftr:filter></lst:requestInvoice></lst:listInvoiceRequest>`,
    ),
  );
  for (const m of raw.matchAll(
    /<lst:invoice version="2\.0">([\s\S]*?)<\/lst:invoice>/g,
  )) {
    if (!m[1].includes(marker(ext))) continue;
    const id = Number(m[1].match(/<inv:id>(\d+)<\/inv:id>/)?.[1]);
    const number =
      m[1].match(
        /<typ:numberRequested[^>]*>([^<]+)<\/typ:numberRequested>/,
      )?.[1] ?? "";
    if (id) return { id, number };
  }
  return null;
}

/** Lines of an exported document: quantity and price with VAT per stock code; total with VAT */
function docLines(inner: string, prefix: string, itemTag: string) {
  const qty = new Map<string, number>();
  const prices = new Map<string, number>();
  let total = 0;
  for (const m of inner.matchAll(
    new RegExp(
      `<${prefix}:${itemTag}>([\\s\\S]*?)</${prefix}:${itemTag}>`,
      "g",
    ),
  )) {
    const code =
      m[1].match(new RegExp(`<${prefix}:code>([^<]+)<`))?.[1]?.trim() ?? "";
    const q = parseFloat(
      m[1].match(new RegExp(`<${prefix}:quantity>([^<]+)<`))?.[1] ?? "0",
    );
    const p = itemPriceVat(m[1], prefix);
    if (code) {
      qty.set(code, (qty.get(code) ?? 0) + q);
      if (p != null) prices.set(code, p);
    }
    if (p != null) total += p * q;
  }
  return { qty, prices, total: Math.round(total * 100) / 100 };
}

async function loadInvoiceSource(src: InvoiceSource) {
  if (src.kind === "order") {
    const [o] = await db
      .select()
      .from(orders)
      .where(eq(orders.id, src.id))
      .limit(1);
    if (!o) throw new Error("Objednávka nenalezena");
    if (o.status !== "SYNCED_TO_POHODA")
      throw new Error("Objednávka ještě nemá výdejku");
    return {
      pohodaOrderId: o.pohodaOrderId,
      orderNumber: o.orderNumber,
      invoiceNumber: o.invoiceNumber,
      invoiceNote: o.invoiceNote,
      since: o.syncedAt ?? o.completedAt ?? o.createdAt,
      vs: null as string | null,
      ext: `WMS-FV-ORD-${o.pohodaOrderId}`,
      save: (
        v: Partial<{
          invoiceId: number | null;
          invoiceNumber: string | null;
          invoiceNote: string | null;
        }>,
      ) => db.update(orders).set(v).where(eq(orders.id, src.id)),
    };
  }
  const sale = await loadSale(src.id);
  if (!sale) throw new Error("Prodej nenalezen");
  if (!sale.syncedToPohoda || !sale.pohodaOrderId)
    throw new Error("Prodej ještě nemá výdejku v Pohodě");
  return {
    pohodaOrderId: sale.pohodaOrderId,
    orderNumber: sale.pohodaOrderNumber ?? "",
    invoiceNumber: sale.invoiceNumber,
    invoiceNote: sale.invoiceNote,
    since: sale.createdAt,
    // QR payment went to the bank with this VS – the invoice keeps it so the bank pairs it
    vs: sale.paymentMethod === "qr" ? sale.variableSymbol : null,
    ext: `WMS-FV-POS-${sale.id}`,
    save: (
      v: Partial<{
        invoiceId: number | null;
        invoiceNumber: string | null;
        invoiceNote: string | null;
      }>,
    ) => db.update(posQueue).set(v).where(eq(posQueue.id, src.id)),
  };
}

const UNCERTAIN = "Bez odpovědi Pohody";

/**
 * Creates the issued invoice from the výdejka(y) of a finished order / POS sale.
 * Never twice: an invoice already linked to the výdejka (made by hand or by us) is only recorded.
 */
const invoicing = new Set<string>();
export async function createInvoiceFromVydejka(
  src: InvoiceSource,
  series: InvoiceSeries,
) {
  if (!isSeries(series)) throw new Error("Vyber číselnou řadu faktury");
  const key = `${src.kind}-${src.id}`;
  // a second tap / second device while the first is still waiting for Pohoda must not make a 2nd invoice
  if (invoicing.has(key))
    throw new Error("Faktura se právě vytváří – počkej na výsledek");
  invoicing.add(key);
  try {
    return await createInvoice(src, series);
  } finally {
    invoicing.delete(key);
  }
}

async function createInvoice(src: InvoiceSource, series: InvoiceSeries) {
  const s = await loadInvoiceSource(src);
  if (s.invoiceNumber)
    return {
      invoiceNumber: s.invoiceNumber,
      already: true,
      warnings: [] as string[],
    };

  const inner = await fetchPohodaOrderRaw(s.pohodaOrderId);
  if (!inner)
    throw new Error(`Objednávka ${s.orderNumber} v Pohodě není (smazaná?)`);
  const slips = linkedVydejky(inner);
  if (!slips.length)
    throw new Error(
      `K objednávce ${s.orderNumber} není v Pohodě žádná výdejka`,
    );

  // 1) Already invoiced (by hand in Pohoda, or by us with a lost answer)?
  const slipData: { id: number; number: string; inner: string }[] = [];
  for (const v of slips) {
    const vi = await fetchVydejkaRaw(v.id);
    if (!vi)
      throw new Error(
        `Výdejku ${v.number || v.id} se nepodařilo z Pohody načíst`,
      );
    const inv = linkedDocs(vi, "vyd", "issuedInvoice")[0];
    if (inv) {
      const number = inv.number || String(inv.id);
      await s.save({
        invoiceId: inv.id,
        invoiceNumber: number,
        invoiceNote: "Faktura už v Pohodě existovala",
      });
      return { invoiceNumber: number, already: true, warnings: [] as string[] };
    }
    // any line already transferred (Přeneseno) = something was made from this výdejka by hand – don't touch it
    if (
      [...vi.matchAll(/<vyd:transferred>([^<]+)<\/vyd:transferred>/g)].some(
        (m) => parseFloat(m[1]) > 0,
      )
    )
      throw new Error(
        `Výdejka ${v.number || v.id} už je v Pohodě (částečně) přenesená do jiného dokladu – fakturu udělej/zkontroluj ručně v Pohodě`,
      );
    slipData.push({ ...v, inner: vi });
  }
  if (s.invoiceNote?.startsWith(UNCERTAIN)) {
    const found = await findOurInvoice(s.ext, s.since);
    if (found) {
      await s.save({
        invoiceId: found.id,
        invoiceNumber: found.number,
        invoiceNote: "Faktura už v Pohodě existovala",
      });
      return {
        invoiceNumber: found.number,
        already: true,
        warnings: [] as string[],
      };
    }
  }

  // 2) Transfer the whole výdejka(y) into a new issued invoice
  const links = slipData
    .map(
      (v) =>
        `<typ:link><typ:sourceAgenda>issueSlip</typ:sourceAgenda><typ:sourceDocument><typ:id>${v.id}</typ:id></typ:sourceDocument></typ:link>`,
    )
    .join("");
  const label = slipData.map((v) => v.number || v.id).join(", ");
  const xml = envelope(
    `fv-${s.ext}`,
    `<inv:invoice version="2.0"><inv:links>${links}</inv:links><inv:invoiceHeader><inv:invoiceType>issuedInvoice</inv:invoiceType>${extIdXml("inv", s.ext)}<inv:number><typ:ids>${series}</typ:ids></inv:number>${s.vs ? `<inv:symVar>${esc(s.vs)}</inv:symVar>` : ""}<inv:intNote>${esc(`Z výdejky ${label} (obj. ${s.orderNumber}) | WMS ${marker(s.ext)}`)}</inv:intNote></inv:invoiceHeader></inv:invoice>`,
  );
  let item: any;
  try {
    ({ item } = await pohodaRequest(xml));
  } catch (e) {
    await s.save({
      invoiceNote: isNoAnswer(e)
        ? `${UNCERTAIN}: ${(e as Error).message}`
        : (e as Error).message,
    });
    throw e;
  }
  const d = item?.invoiceResponse?.producedDetails;
  const invoiceId = Number(str(d?.id)) || null;
  let invoiceNumber = str(d?.number);

  // 3) Check the invoice has exactly what the výdejka(y) had
  const warnings: string[] = [];
  if (invoiceId) {
    try {
      const ii = await fetchInvoiceRaw(invoiceId);
      if (!ii) throw new Error("missing");
      invoiceNumber =
        invoiceNumber ||
        (ii.match(
          /<inv:invoiceHeader>[\s\S]*?<typ:numberRequested[^>]*>([^<]+)</,
        )?.[1] ??
          "");
      const got = docLines(ii, "inv", "invoiceItem");
      const want = {
        qty: new Map<string, number>(),
        prices: new Map<string, number>(),
        total: 0,
      };
      for (const v of slipData) {
        const l = docLines(v.inner, "vyd", "vydejkaItem");
        for (const [c, q] of l.qty) want.qty.set(c, (want.qty.get(c) ?? 0) + q);
        for (const [c, p] of l.prices) want.prices.set(c, p);
        want.total += l.total;
      }
      for (const [c, q] of want.qty) {
        const g = got.qty.get(c) ?? 0;
        if (Math.abs(g - q) > 0.001)
          warnings.push(`${c}: na faktuře ${g} ks, ve výdejce ${q} ks`);
        const gp = got.prices.get(c);
        const wp = want.prices.get(c);
        if (gp != null && wp != null && Math.abs(gp - wp) > 0.011)
          warnings.push(
            `${c}: cena na faktuře ${gp.toFixed(2)} Kč, ve výdejce ${wp.toFixed(2)} Kč`,
          );
      }
      for (const c of got.qty.keys())
        if (!want.qty.has(c)) warnings.push(`${c}: je na faktuře navíc`);
      if (Math.abs(got.total - want.total) > 1)
        warnings.push(
          `součet faktury ${got.total.toFixed(2)} Kč, výdejky ${want.total.toFixed(2)} Kč`,
        );
    } catch {
      warnings.push(
        "Fakturu se nepodařilo zkontrolovat – podívej se na ni v Pohodě.",
      );
    }
  }
  invoiceNumber = invoiceNumber || (invoiceId ? String(invoiceId) : "OK");
  if (/^\d/.test(invoiceNumber) && !invoiceNumber.startsWith(series))
    warnings.push(
      `faktura má číslo ${invoiceNumber}, čekal jsem řadu ${series}`,
    );
  await s.save({
    invoiceId,
    invoiceNumber,
    invoiceNote: warnings.length ? "⚠ " + warnings.join("; ") : null,
  });
  console.log(
    `[invoice] ${s.ext} → ${invoiceNumber}${warnings.length ? " ⚠ " + warnings.join("; ") : ""}`,
  );
  return { invoiceNumber, already: false, warnings };
}

/** Finished orders and POS sales of the last days with their výdejka / invoice state */
export async function listForInvoicing(days = 45) {
  const since = new Date(Date.now() - days * 864e5);
  const ords = await db.query.orders.findMany({
    where: and(
      eq(orders.status, "SYNCED_TO_POHODA"),
      sql`coalesce(${orders.syncedAt}, ${orders.completedAt}, ${orders.createdAt}) >= ${since}`,
    ),
    with: { items: { with: { product: true } } },
  });
  const sales = await db
    .select()
    .from(posQueue)
    .where(
      and(
        eq(posQueue.syncedToPohoda, true),
        sql`${posQueue.createdAt} >= ${since}`,
      ),
    );
  const rows = [
    ...ords.map((o) => {
      const lines = o.items.filter((i) => !i.removed && i.pickedQty > 0);
      const known = lines.every(
        (i) => i.priceOverride != null || i.priceVat != null,
      );
      return {
        kind: "order" as const,
        id: o.id,
        date: (o.syncedAt ?? o.completedAt ?? o.createdAt).toISOString(),
        orderNumber: o.orderNumber,
        customer: o.customerName,
        vydejka:
          o.vydejkaNumber ??
          (o.pohodaNote?.match(/^Výdejka ([^ ⚠(]+)/)?.[1] || null),
        note: o.pohodaNote,
        pcs: lines.reduce((s, i) => s + i.pickedQty, 0),
        total: known
          ? lines.reduce(
              (s, i) => s + (i.priceOverride ?? i.priceVat ?? 0) * i.pickedQty,
              0,
            )
          : null,
        custom: lines.some((i) => i.priceOverride != null),
        invoiceNumber: o.invoiceNumber,
        invoiceNote: o.invoiceNote,
      };
    }),
    ...sales.map((s) => {
      let items: PosCheckoutItem[] = [];
      try {
        items = JSON.parse(s.itemsJson);
      } catch {}
      return {
        kind: "pos" as const,
        id: s.id,
        date: s.createdAt.toISOString(),
        orderNumber: s.pohodaOrderNumber ?? "",
        customer: s.customerName || "Pokladna (Koncový zákazník)",
        vydejka: s.vydejkaNumber,
        note: `Pokladna · ${POS_PAY_LABEL[s.paymentMethod] ?? s.paymentMethod}${s.tier && s.tier !== "moc" ? " · " + s.tier.toUpperCase() : ""}`,
        pcs: items.reduce((a, i) => a + i.qty, 0),
        total: s.totalWithVat,
        custom: false,
        invoiceNumber: s.invoiceNumber,
        invoiceNote: s.invoiceNote,
      };
    }),
  ];
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

/** Currency of a příjemka; null / CZK = Czech crowns */
export type ReceivingCurrency = {
  foreignSupplier: boolean;
  currency: string | null;
  /** CZK for `rateAmount` units of the currency */
  rate: number | null;
  rateAmount: number | null;
  /** purchase without VAT (often from abroad): all lines 0 % */
  noVat?: boolean;
};

const isForeignCurrency = (
  c?: Partial<ReceivingCurrency> | null,
): c is ReceivingCurrency & { currency: string; rate: number } =>
  Boolean(c?.currency && c.currency !== "CZK" && c.rate && c.rate > 0);

export type ReceivingItem = {
  productId: number;
  code: string;
  name: string;
  qty: number;
  purchasingPrice: number;
  vatRate: number;
};

/** Creates a Příjemka (pri:prijemka) in Pohoda */
async function createPrijemkaInPohoda(input: {
  partnerName: string;
  note?: string | null;
  items: ReceivingItem[];
  operatorCode?: string | null;
  receivedAt?: Date;
  currency?: ReceivingCurrency | null;
}) {
  if (!input.items.length) throw new Error("Příjemka neobsahuje žádné položky");
  const partner = input.partnerName.trim() || "Dodavatel";
  // company chosen from the Pohoda address book -> the příjemka gets its full address and IČO
  const [known] = await db
    .select()
    .from(partners)
    .where(eq(partners.name, partner))
    .limit(1);
  const xml = prijemkaXml(input, known);
  const { item } = await pohodaRequest(xml);
  const details = item?.prijemkaResponse?.producedDetails;
  return { producedId: str(details?.id), producedNumber: str(details?.number) };
}

/** XML of a příjemka (separate so it can be checked without sending anything to Pohoda) */
export function prijemkaXml(
  input: Parameters<typeof createPrijemkaInPohoda>[0],
  known?: {
    city?: string | null;
    street?: string | null;
    zip?: string | null;
    ico?: string | null;
    dic?: string | null;
  },
) {
  const partner = input.partnerName.trim() || "Dodavatel";
  const cur = isForeignCurrency(input.currency) ? input.currency : null;
  const amount = cur?.rateAmount && cur.rateAmount > 0 ? cur.rateAmount : 1;
  const addressXml = [
    ["company", partner],
    ["city", known?.city],
    ["street", known?.street],
    ["zip", known?.zip],
    ["ico", known?.ico],
    ["dic", known?.dic],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `<typ:${k}>${esc(String(v))}</typ:${k}>`)
    .join("");
  const text = input.note?.trim()
    ? `Příjem zboží – ${input.note.trim()}`
    : `Příjem zboží (${partner})`;
  const itemsXml = input.items
    .map((it) => {
      const rateVat = input.currency?.noVat
        ? "none"
        : it.vatRate >= 20
          ? "high"
          : it.vatRate > 0
            ? "low"
            : "none";
      // foreign currency: the card's CZK purchase price converted at the příjemka's rate
      const czk = Number(it.purchasingPrice || 0);
      const price = cur
        ? `<pri:foreignCurrency><typ:unitPrice>${((czk / cur.rate) * amount).toFixed(2)}</typ:unitPrice></pri:foreignCurrency>`
        : `<pri:homeCurrency><typ:unitPrice>${czk.toFixed(2)}</typ:unitPrice></pri:homeCurrency>`;
      return `<pri:prijemkaItem><pri:text>${esc(it.name)}</pri:text><pri:quantity>${it.qty}</pri:quantity><pri:unit>ks</pri:unit><pri:payVAT>false</pri:payVAT><pri:rateVAT>${rateVat}</pri:rateVAT>${price}<pri:code>${esc(it.code)}</pri:code><pri:stockItem><typ:stockItem><typ:ids>${esc(it.code)}</typ:ids></typ:stockItem></pri:stockItem></pri:prijemkaItem>`;
    })
    .join("");
  // documents in a foreign currency carry the currency and rate in the summary; Pohoda converts to CZK
  const summaryXml = cur
    ? `<pri:prijemkaSummary><pri:foreignCurrency><typ:currency><typ:ids>${esc(cur.currency)}</typ:ids></typ:currency><typ:rate>${cur.rate}</typ:rate><typ:amount>${amount}</typ:amount></pri:foreignCurrency></pri:prijemkaSummary>`
    : "";
  const curNote = input.currency?.foreignSupplier
    ? ` | zahraniční dodavatel${cur ? `, ${cur.currency} kurz ${cur.rate}${amount !== 1 ? `/${amount}` : ""}` : ", CZK"}`
    : "";
  const vatNote = input.currency?.noVat ? " | bez DPH" : "";
  return envelope(
    `pri-${Date.now()}`,
    `<pri:prijemka version="2.0"><pri:prijemkaHeader><pri:date>${today()}</pri:date><pri:text>${esc(text)}</pri:text><pri:partnerIdentity><typ:address>${addressXml}</typ:address></pri:partnerIdentity><pri:intNote>${esc(`Naskenováno přes WMS čtečku${input.note ? " | " + input.note : ""}${curNote}${vatNote} | WMS: přijal=${signature(input.operatorCode, input.receivedAt)}`)}</pri:intNote></pri:prijemkaHeader><pri:prijemkaDetail>${itemsXml}</pri:prijemkaDetail>${summaryXml}</pri:prijemka>`,
  );
}

/**
 * Reads companies from the Pohoda address book (read-only) into partners, for the supplier picker.
 * Private persons (no company and no IČO) are skipped.
 */
export async function syncAddressBookFromPohoda() {
  const xml = envelope(
    "adb",
    `<lAdb:listAddressBookRequest version="2.0" addressBookVersion="2.0"><lAdb:requestAddressBook/></lAdb:listAddressBookRequest>`,
  );
  const { item } = await pohodaRequest(xml);
  const list: any[] = item?.listAddressBook?.addressbook ?? [];
  const rows = new Map<string, typeof partners.$inferInsert>();
  for (const a of list) {
    const h = a.addressbookHeader;
    const ad = h?.identity?.address ?? {};
    const company = str(ad.company);
    const ico = str(ad.ico);
    if (!company && !ico) continue;
    const name = company || str(ad.name);
    if (!name) continue;
    rows.set(name, {
      name,
      ico: ico || null,
      city: str(ad.city) || null,
      street: str(ad.street) || null,
      zip: str(ad.zip) || null,
      dic: str(ad.dic) || null,
      pohodaId: parseInt(str(h.id)) || null,
    });
  }
  const values = [...rows.values()];
  for (const chunk of chunks(values, 300)) {
    await db
      .insert(partners)
      .values(chunk)
      .onConflictDoUpdate({
        target: partners.name,
        set: {
          ico: sqlExcluded("ico"),
          city: sqlExcluded("city"),
          street: sqlExcluded("street"),
          zip: sqlExcluded("zip"),
          dic: sqlExcluded("dic"),
          pohodaId: sqlExcluded("pohoda_id"),
        },
      });
  }
  return { received: list.length, companies: values.length };
}

/** Saves a Příjemka into the queue; it is sent to Pohoda only from the Synchronizace screen */
export async function enqueuePrijemka(
  input: {
    partnerName: string;
    note?: string | null;
    items: ReceivingItem[];
    operatorCode?: string | null;
    currency?: ReceivingCurrency | null;
  },
  /** pass a transaction to make it part of a bigger change */
  exec: Pick<typeof db, "insert"> = db,
) {
  const totalPcs = input.items.reduce((s, i) => s + i.qty, 0);
  if (input.partnerName.trim()) {
    await exec
      .insert(partners)
      .values({ name: input.partnerName.trim() })
      .onConflictDoNothing();
  }
  const [row] = await exec
    .insert(receivingQueue)
    .values({
      partnerName: input.partnerName.trim() || "Dodavatel",
      note: input.note?.trim() || null,
      operatorCode: input.operatorCode ?? null,
      totalPcs,
      itemsJson: JSON.stringify(input.items),
      syncedToPohoda: false,
      foreignSupplier: Boolean(input.currency?.foreignSupplier),
      currency: isForeignCurrency(input.currency)
        ? input.currency.currency
        : input.currency?.foreignSupplier
          ? "CZK"
          : null,
      rate: isForeignCurrency(input.currency) ? input.currency.rate : null,
      rateAmount: isForeignCurrency(input.currency)
        ? input.currency.rateAmount || 1
        : null,
      noVat: Boolean(input.currency?.noVat),
    })
    .returning();
  return row;
}

/**
 * Sends the given příjemky. A příjemka whose last send got no answer is "uncertain":
 * it is skipped until someone checks Pohoda and sends it again with force (or deletes it).
 */
export async function pushQueuedPrijemkyToPohoda(
  onlyIds?: number[],
  force = false,
) {
  const pending = await getPendingChangesForPohoda();
  const results: {
    id: number;
    ok: boolean;
    partnerName: string;
    docNumber?: string;
    error?: string;
    totalPcs: number;
  }[] = [];
  for (const p of pending.prijemky) {
    if (onlyIds?.length && !onlyIds.includes(p.id)) continue;
    if (p.uncertain && !force) {
      results.push({
        id: p.id,
        ok: false,
        partnerName: p.partnerName,
        totalPcs: p.totalPcs,
        error: "Nejisté – nejdřív zkontroluj v Pohodě",
      });
      continue;
    }
    if (isPrijemkaSending(p.id)) continue;
    await whileSending("prijemka", p.id, async () => {
      try {
        const res = await createPrijemkaInPohoda({
          partnerName: p.partnerName,
          note: p.note,
          items: p.items,
          operatorCode: p.operatorCode,
          receivedAt: p.createdAt,
          currency: p.currency,
        });
        const numStr = res.producedNumber || res.producedId || "OK";
        await db
          .update(receivingQueue)
          .set({
            syncedToPohoda: true,
            pohodaDocNumber: numStr,
            uncertain: false,
            lastError: null,
          })
          .where(eq(receivingQueue.id, p.id));
        results.push({
          id: p.id,
          ok: true,
          partnerName: p.partnerName,
          docNumber: numStr,
          totalPcs: p.totalPcs,
        });
      } catch (e) {
        const msg = (e as Error).message;
        await db
          .update(receivingQueue)
          .set({ lastError: msg, uncertain: isNoAnswer(e) })
          .where(eq(receivingQueue.id, p.id));
        results.push({
          id: p.id,
          ok: false,
          partnerName: p.partnerName,
          totalPcs: p.totalPcs,
          error: msg,
        });
      }
    });
  }
  return results;
}

/** Removes a waiting příjemka from the queue (e.g. it was already created in Pohoda) */
export async function dropQueuedPrijemka(id: number) {
  await db
    .delete(receivingQueue)
    .where(
      and(eq(receivingQueue.id, id), eq(receivingQueue.syncedToPohoda, false)),
    );
}
