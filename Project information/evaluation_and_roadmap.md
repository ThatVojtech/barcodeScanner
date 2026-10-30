# Vyhodnocení návrhů + EANy + roadmapa

## 🔴 Nejdřív: EANy – tvůj dojem je správný, a je to horší

Ověřeno na kopii lokální DB i živým (read-only) dotazem do Pohody.

**Co se děje:** Pohoda má na skladové kartě **jen jedno pole `EAN`**. Když přes čtečku přidáš další EAN „po kusech“ (násobitel 1), aplikace ho hned pošle do Pohody příkazem `stk:update` → **přepíše původní EAN**. Lokálně ve WMS jsou oba (proto čtečka pípne oba), ale v Pohodě vidíš vždy jen ten poslední.

Konkrétně přepsáno dnes:

| Produkt | Původní EAN v Pohodě (= EAN na e-shopu) | Teď v Pohodě |
|---|---|---|
| KL705 | 5903719216845 | 5903719253208 |
| KL709 | 5902610931512 | 5903719253529 |
| SV017 | 8594056371235 | 8594194411763 |
| B0015 | 5999076247974 | 5999076257621 |

Živě ověřeno: Pohoda u KL705 vrací `<stk:EAN>5903719253208</stk:EAN>`, Medusa pro KL705 stále vrací `barcode: 5903719216845` a nový EAN nezná (404). **Pohoda a e-shop se tedy rozjíždějí.**

**Krabicové EANy** (×4, ×12, ×20) do Pohody nejdou vůbec – existují jen ve WMS DB → o to důležitější je záloha.

**Navržená oprava:**
1. Do Pohody zapisovat EAN **jen když karta žádný nemá** (stejné pravidlo už má e-shop fallback v `resolveBarcode`, jen ruční učení ho nedodržuje).
2. Další EANy držet ve WMS (primární úložiště všech EANů vč. krabic) a na kartě produktu jasně ukazovat „hlavní (Pohoda)“ vs. „další (jen WMS)“.
3. Jednorázově **vrátit 4 původní EANy** do Pohody (máme je lokálně).
4. Opravit i smazání nečíselných kódů v `resolveBarcode`.
5. Bonus: 54 produktů má v Pohodě EAN, který ve WMS není – nejspíš duplicitní EAN na více kartách. Udělat přehled „kvalita dat“.

---

## Vyhodnocení tvých bodů

### 1. Lokální běh na PC ve skladu – ✅ dává smysl, s úpravami
- **Neprovozovat přes `vite dev` (port 5173)** – to teď běží. Pro provoz `npm run build` + `node build` (port 3000) jako služba Windows (NSSM / Plánovač „při spuštění“), aby naběhla sama po restartu.
- **Pevná IP PC** (DHCP rezervace v routeru) – vyřeší i problém „změní se IP“ u všech variant.
- **PGlite OK** pro jeden proces. Pozor: dev server + `node build` současně nad stejným `pgdata/` = riziko poškození.
- **Záloha – oprava návrhu:** zazipovat `pgdata/` za běhu může dát **nekonzistentní** kopii. Lepší: PGlite má `dumpDataDir()` → udělat zálohu přímo v aplikaci (denně + před každou synchronizací, rotace 30 dní) do složky, kterou si synchronizuje cloud disk.

### 2. PWA vs. Kiosk vs. APK – ✅ PWA, ale je tu háček
- Manifest už v projektu **je** (`display: fullscreen`).
- ⚠️ **Chrome nainstaluje PWA jen na HTTPS (nebo localhost).** Na `http://192.168.x.x` vznikne jen zástupce, který se otevře **v normální záložce s adresním řádkem**. Řešení:
  - a) na každém PDA `chrome://flags` → *Insecure origins treated as secure* → zadat adresu serveru (rychlé, funguje), nebo
  - b) HTTPS s vlastním certifikátem (mkcert / lokální CA nainstalovaná do PDA) – čistší, víc práce.
- Doplnit **PNG ikony 192/512** (SVG Chrome na Androidu nemusí akceptovat) a minimální service worker (zároveň umožní pěknou „offline“ stránku při výpadku Wi-Fi).
- **Fully Kiosk** – doporučuji jako doplněk, ne alternativu, pokud chcete zamknout terminál (skladníci neutečou na YouTube, autostart). S ním HTTPS řešit nemusíte.
- **APK** – nedává smysl, souhlas.

### 3. PINy skladníků + audit do Pohody – ✅ ano, udělat
- Tabulka `operators` (jméno, PIN, volitelně čárový kód visačky s prefixem např. `OP-12`, aby se nepletl s EANem).
- Přihlášení **na zařízení na směnu** (cookie), ne při každé objednávce; automatické odhlášení po X hodinách nečinnosti.
- Jméno do `intNote` objednávky **i** do textu/poznámky výdejky a příjemky.
- Navíc tabulka **`scan_log`** (kdo, co, kdy, kolik) → statistiky výkonu, dohledání chyb.
- Pozn.: je to identifikace, ne zabezpečení (API zůstává otevřené v LAN – pro sklad OK).

### 4. Měkký zámek objednávky – ✅ ano, přesně tak
- `lockedBy`, `lockedAt`, heartbeat 30 s, expirace ~2 min, tlačítko „Převzít“.
- Uvolnění při odchodu přes `navigator.sendBeacon` na `pagehide` (funguje i při zavření appky).
- Zámek **kontrolovat i na serveru** v endpointu skenu (jinak by ho šlo obejít).
- Závisí na bodu 3 (potřebujeme vědět *kdo*). Přečerpání už teď brání atomický UPDATE, takže zámek je hlavně proti dvojí práci.

### 5. Hledání při záměně – ✅ diagnóza přesně sedí
Potvrzeno v [picking/[id]/+page.svelte#L140-L141](file:///c:/Users/admin/Documents/antigravity/epic-heisenberg/src/routes/picking/%5Bid%5D/+page.svelte#L140-L141). Oprava je jeden řádek. (Záměna skenem EANu funguje, nefunguje jen hledání textem.)

---

## Co umí Pohoda / Medusa (ověřeno read-only)

| Zdroj | Čtení | Zápis (dle kódu, funguje) |
|---|---|---|
| Pohoda – zásoby | ✅ karta vč. **5 cenových hladin** (Prodejní, Sleva 1, VO VIP, VO, FIT+TRE), rezervace, objednáno, výrobce, hmotnost | EAN (1 pole) |
| Pohoda – přijaté objednávky | ✅ | delete+add, nové (POS) |
| Pohoda – výdejky / příjemky | ✅ (vidím i ty z WMS: 25SV02932, 25SP00070) | ✅ vytváření |
| Pohoda – sklady | ✅ jen „Sklad 01“ | – |
| Pohoda – umístění (regály) | ❌ ve verzi dataPack 2 nepodporováno | – |
| Medusa POS API | ✅ cena, MoC + Silver/Gold/Platinum, obrázek, EAN, `package_qty` | ❌ jen čtení |

Zápisy do Pohody jsem záměrně **netestoval** – nejdřív potřebuji vědět, jestli je to ostrá nebo testovací účetní jednotka.

---

## Roadmapa „jak víno“

### A. Opravy (priorita)
1. EAN přepisování + obnova 4 EANů *(viz výše)*
2. Hledání při záměně (1 řádek)
3. Mazání nečíselných kódů v `resolveBarcode`
4. **Bezpečnější dokončení objednávky:** pokud se položky neměnily, aktualizovat jen hlavičku (`ord:update` na `intNote`) místo delete+add; delete+add jen při záměně/vyřazení a s kontrolou, že add prošel – jinak nevytvářet výdejku a nahlásit chybu.
5. Idempotentní push fronty (označit „odesílá se“ před odesláním, po chybě pokračovat dalšími položkami a vrátit souhrn).
6. Odstranit natvrdo zadaný API klíč a cesty ke scratch souborům.

### B. Provoz
7. Produkční běh jako služba + pevná IP + PWA/Kiosk nastavení
8. Automatické zálohy (`dumpDataDir`) + obnova jedním příkazem
9. **Automatická synchronizace na pozadí:** stahovat objednávky každých N minut a frontu odeslat sama, jakmile je Pohoda zpět online (teď je to ruční).

### C. Sklad
10. PINy + audit + `scan_log` + jednoduchý přehled výkonu
11. Měkké zámky objednávek
12. **Pozice/regál ve WMS** (Pohoda je neumí) → vychystávací seznam seřazený podle trasy skladem
13. **Částečné vychystání / „chybí“** – výdejka jen na to, co je, objednávka zůstane otevřená na zbytek
14. **Příjem proti vydané objednávce** dodavateli (kontrola co mělo přijít vs. co přišlo)
15. **Inventura** – sken regálu, porovnání se stavem, rozdíly jako příjemka/výdejka
16. Tisk štítků s interním EAN pro zboží bez kódu (Zebra/Bluetooth tiskárna)

### D. Pokladna
17. **QR Platba (SPAYD) na displeji** při volbě „QR“ – zákazník rovnou zaplatí z bankovní aplikace
18. Offline fallback cenových hladin z Pohody (5 hladin), když Medusa neodpovídá
19. Výběr B2B zákazníka (adresář) → správná hladina automaticky

### E. Medusa / e-shop
20. Pokud Medusu spravujete: endpoint pro zápis dalších EANů, aby e-shop znal i EANy naučené ve skladu.
