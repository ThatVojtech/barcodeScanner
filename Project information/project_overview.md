# WMS-PDA – přehled projektu

**Co to je:** Skladová aplikace (WMS middleware) pro ruční terminál **Chainway PDA** (čtečka čárových kódů jako „keyboard wedge“) napojená na účetní systém **Stormware Pohoda** (přes mServer XML API) a na e-shop/B2B **Medusa** (fitprosport.cz) kvůli cenám a dohledávání EANů.

## Stack

| Vrstva | Technologie |
|---|---|
| Framework | SvelteKit 2 + **Svelte 5 (runes)**, `adapter-node` |
| UI | Tailwind 4, tmavé UI optimalizované pro malý displej + HW klávesnici |
| DB | Drizzle ORM; **PGlite** (embedded Postgres v `./pgdata`) – aktuálně v `.env` – nebo plný Postgres (`docker-compose.yml`) |
| Integrace | Pohoda mServer (XML, **Windows-1250** přes `iconv-lite`, `fast-xml-parser`), Medusa POS Price API |

Spuštění: `npm run dev` (vite `--host`, aby se PDA připojila po síti), produkce `npm run build && npm start`.

## Architektura

```mermaid
flowchart LR
    PDA["Chainway PDA (prohlížeč)"] -->|fetch /api/*| SK["SvelteKit server"]
    SK --> WMS["lib/server/wms.ts (logika skenování)"]
    SK --> POH["lib/server/pohoda.ts (XML klient)"]
    WMS --> DB[("PGlite / Postgres")]
    POH --> DB
    POH -->|XML win1250| MS["Pohoda mServer 192.168.1.23"]
    WMS -->|fallback EAN| MED["Medusa POS API"]
    SK -->|ceny, hladiny| MED
```

**Klíčový princip: offline-first fronta.** Každá zápisová operace nejdřív zkusí `checkPohodaStatus()` (GET `/status`, timeout 3 s). Když Pohoda neodpovídá, data se uloží lokálně (příznak `syncedToPohoda=false`, stav `PICKED`, tabulky `pos_queue` / `receiving_queue`) a později se odešlou hromadně z obrazovky **Synchronizace** (`POST /api/pohoda/push`). Layout každých 10 s ukazuje lištu „Pohoda nepřipojena / Ve frontě: N“.

## Datový model ([schema.ts](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/lib/server/db/schema.ts))

- **products** – zrcadlo skladových karet Pohody (`pohodaId`, `code`=SKU, `pohodaEan`, ceny, DPH, stav skladu). `eanDirty` = EAN v Pohodě je potřeba smazat/přepsat.
- **product_barcodes** – EANy → produkt s **násobitelem** (kus = 1, krabice = 6 …). `syncedToPohoda` = zda je EAN zapsaný v kartě Pohody (do Pohody jdou jen EANy s multiplier 1).
- **orders / order_items** – přijaté objednávky z Pohody. Stav `PENDING → PICKING → PICKED → SYNCED_TO_POHODA`. Položky podporují `removed` (vyřazeno) a `originalProductId` (záměna).
- **pos_queue**, **receiving_queue** – offline fronty prodejů a příjemek (položky jako JSON text).
- **partners** – dodavatelé/odběratelé pro našeptávač u příjemky.

> [!NOTE]
> Schéma existuje dvakrát: Drizzle `schema.ts` (pro `drizzle-kit push` na Postgres) a ruční SQL v [db/index.ts](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/lib/server/db/index.ts), které se pouští **jen pro PGlite** při startu (`ensureDb()` v `hooks.server.ts`) včetně `ALTER TABLE … IF NOT EXISTS` „migrací“.

## Moduly (obrazovky)

Domovská stránka = 5 dlaždic, ovládání klávesami `1–5`, `0` = zpět všude. Naskenování na home → `/lookup`.

| # | Route | Účel | API |
|---|---|---|---|
| 1 | `/picking`, `/picking/[id]` | Vychystávání objednávek (B2B/B2C taby, filtr zaplaceno/dobírka). Sken přičte `multiplier × count` k řádku, nikdy nepřekročí požadované množství (atomický UPDATE). Menu řádku: doplnit vše, reset, vyřadit/vrátit, **záměna** (skenem nebo hledáním). | `/api/picking/[id]/scan`, `/complete` |
| 2 | `/receiving` | Příjemka: výběr dodavatele, skenování, draft v `localStorage`. Lokálně hned navýší sklad, pak příjemka do Pohody nebo do fronty. | `/api/barcodes/[code]`, `/api/receiving`, `/api/partners` |
| 3 | `/lookup` | Info o produktu + správa EANů (editace násobitele, mazání), zobrazení cen z Medusy. | `/api/barcodes/[code]` GET/PATCH/DELETE, `/api/pos/price` |
| 4 | `/sync` | Push fronty do Pohody, náhled + stažení skladu, stažení objednávek. **Skryté nastavení** (5× tap na nadpis) = přemapování kláves POS. | `/api/pohoda/*` |
| 5 | `/pos` | Pokladna: košík, cenové hladiny MoC/Silver/Gold/Platinum (z Medusy, fallback prodejní cena z Pohody × DPH), ruční cena, platba hotově/QR → přijatá objednávka v Pohodě. | `/api/pos/price`, `/api/pos/checkout` |

Neznámý EAN kdekoli → [LearnModal](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/lib/components/LearnModal.svelte) = přiřazení EANu k produktu s násobitelem (kus → hned push do Pohody, je-li online).

## Klientské helpery

- [scanner.svelte.ts](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/lib/scanner.svelte.ts) – globální keydown listener: rychlá sekvence (< 50 ms mezi znaky) + Enter = sken; jednotlivá pomalá klávesa = `onKey`. Ignoruje psaní do inputů.
- [feedback.svelte.ts](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/lib/feedback.svelte.ts) – pípnutí (Web Audio), vibrace, zelený flash, červený fullscreen alert (potvrzení Enterem s 600ms ochranou proti „propípnutí“).
- [keybinds.svelte.ts](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/lib/keybinds.svelte.ts) – mapování kláves POS v `localStorage`.

## Integrace s Pohodou ([pohoda.ts](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/lib/server/pohoda.ts))

- `pohodaRequest` – UTF-8 → win1250 → POST s hlavičkou `STW-Authorization` → parse `responsePack`, chyby vyhazuje.
- **Pull:** `syncStockFromPohoda` (listStock → upsert products, EANy jako „Kus (Pohoda)“, výrobci → partners), `syncOpenOrdersFromPohoda` (listOrder za posledních `POHODA_ORDERS_DAYS`; přeskakuje vyřízené dle `isExecuted` nebo `stav=` v `intNote`; přepisuje jen objednávky ve stavu `PENDING`).
- **Push:** `pushBarcodesToPohoda` (`stk:update` EAN), `completeOrderInPohoda`, `createPosOrderInPohoda`, `createPrijemkaInPohoda`.
- **Dokončení objednávky** (nejsložitější část): 1) stáhne objednávku jako XML, regexy z ní odstraní exportní tagy, upraví `intNote` (`stav=Vyřizena | WMS: vyřazeno…, záměna…`), smaže vyřazené / přepíše zaměněné položky a pošle **delete + add** (Pohoda neumí update položek); 2) vytvoří **výdejku** – režim `link` (navázaná na objednávku) nebo `items` (explicitní položky).

## Postřehy a rizika

> [!WARNING]
> **Destruktivní side-effect v `resolveBarcode`** ([wms.ts#L21-L22](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/lib/server/wms.ts#L21-L22)): při každém neznámém skenu smaže z `product_barcodes` všechny nečíselné kódy. `learnBarcode` přitom nečíselné kódy (Code128, QR…) uložit dovolí → po dalším neznámém skenu zmizí.

> [!CAUTION]
> **Delete + add objednávky v Pohodě** ([pohoda.ts#L696-L713](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/lib/server/pohoda.ts#L696-L713)): pokud delete projde a add selže, objednávka v Pohodě zmizí; chyba se jen zaloguje (`console.warn`) a pokračuje se výdejkou. XML se upravuje regexy, což je křehké vůči změnám formátu.

- **Bezpečnost:** žádná autentizace na API; `allowedHosts: true`; POS API klíč je natvrdo jako fallback v kódu ([wms.ts#L10](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/lib/server/wms.ts#L10), [pos/price](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/routes/api/pos/price/+server.ts#L9)) i v `.env.example`.
- **Pozůstatek z vývoje:** [api/partners](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/routes/api/partners/+server.ts#L16-L19) čte XML z natvrdo zadané cesty ve scratch složce jiné AI konverzace.
- **Push není transakční:** `/api/pohoda/push` jede EANy → POS → příjemky → objednávky sekvenčně; první chyba zastaví zbytek. Při úspěchu v Pohodě, ale pádu před `UPDATE syncedToPohoda`, hrozí duplicitní doklad.
- **Nekonzistentní defaulty:** `POHODA_ORDERS_DAYS` – kód 500, `.env.example` 60, `.env` 90. Docker Postgres vs. `.env` s PGlite.
- Příjemka navyšuje lokální sklad hned; přepíše se až dalším stažením skladu z Pohody (to je asi záměr).
- Žádné testy, README ani migrace (`drizzle/` neexistuje); git má jediný „Initial commit“. Ve workspace jsou commitnuté/ležící `build/`, `.svelte-kit/`, `pgdata/` (v `.gitignore`, OK).
