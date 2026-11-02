# Přesun WMS serveru na Mac mini (pokyny pro agenta na Macu)

Tenhle Mac mini (2015) bude stálý server skladové aplikace WMS-PDA pro čtečky Chainway.
Doteď běžela na Windows PC (192.168.1.18:5173, vývojový režim). Na Macu poběží
**produkční build** (`npm start`) a bude se startovat sám.

Projekt podrobně popisuje `Project information/project_overview.md`, přečti si ho.

## Rozdělení práce

- **Vývoj probíhá na PC.** Nové funkce (např. ceny a obrázky ze Shoptet feedu, B2B hladiny)
  se píšou a testují tam a posílají na GitHub.
- **Agent na Macu kód aplikace nemění** (`src/`, `scripts/`, schéma DB). Jen stahuje hotové
  verze (kapitola 5), spravuje server, síť, zálohy a `.env`. Když uživatel požádá o novou
  funkci nebo opravu kódu, odpověz, že se dělá na PC, a nic neupravuj.
- Lokální změny na Macu necommituj ani nepushuj. Pokud `git pull` hlásí konflikt, nic
  nepřepisuj a nahlas to uživateli.

## ⚠️ Pravidla – OSTRÁ Pohoda, nic nepokazit

- `.env` míří na **ostrou Pohodu** (mServer `prodFitpro`, 192.168.1.23:62626, IČO 08410976).
  Do Pohody se nesmí nic zapsat. Žádné testovací doklady, žádné odesílání fronty,
  žádné zkušební prodeje v pokladně, žádné přidávání EANů.
- Čtení z Pohody (status, stažení skladu/objednávek) je v pořádku.
- **Nikdy nespouštěj `scripts/wipe-data.mjs`.**
- Nikdy nekopíruj ani neotvírej složku `pgdata`, když server běží. Dva procesy nad jednou
  databází ji poškodí.
- `.env` obsahuje hesla (Pohoda, admin, Fio token). Nikdy ho necommituj, nevypisuj jeho
  hodnoty do chatu ani do logů. `.env`, `pgdata`, `backups` jsou v `.gitignore`.
- Až do přepnutí běží „ostrý“ server pořád na Windows PC a čtečky míří tam. Server na
  Macu do té doby slouží jen k ověření, že se spustí. Jeho data se při přepnutí přepíšou.

## 1. Příprava Macu

1. Zjisti verzi macOS (`sw_vers`). Mac mini 2015 má nejvýš macOS 12 Monterey.
2. Nainstaluj **Node.js 22 LTS** oficiálním instalátorem `.pkg` z nodejs.org (Homebrew na
   Monterey už není podporovaný). Ověř `node -v` (≥ 20.6, kvůli `--env-file`) a cestu
   `which node` (obvykle `/usr/local/bin/node`).
3. Vypni spánek a nastav automatický start po výpadku proudu:
   ```sh
   sudo pmset -a sleep 0 disksleep 0 displaysleep 10 autorestart 1 womp 1
   sudo pmset -a disablesleep 1
   pmset -g   # kontrola
   ```
4. Mac musí být připojený **kabelem** a mít v routeru (brána 192.168.1.138) **rezervovanou
   IP**. Kterou, řekne uživatel. Dál ji píšu jako `MAC_IP`.

## 2. Projekt

```sh
cd <složka s naklonovaným barcodeScanner>
git pull
npm ci
```

`.env` zkopíruje uživatel z PC. Na Macu v něm uprav:

| Klíč | Hodnota na Macu |
|---|---|
| `DATABASE_URL` | `pglite://./pgdata` (beze změny) |
| `BACKUP_DIR` | Windows cestu nahraď např. `/Users/<uživatel>/WMS-zalohy` (ideálně složka synchronizovaná do cloudu) |
| `ORIGIN` | **přidej** `ORIGIN=http://MAC_IP:3000`. Bez něj produkční server odmítne formuláře (přihlášení do /admin) jako cross-site. |
| `PORT` | volitelně, výchozí 3000 |
| `SHOPTET_FEED_URL` | **přidej** – adresu feedu dá uživatel (obsahuje tajný klíč, nikam ji nevypisuj). Bez ní se nestáhnou ceny ani obrázky z e-shopu. |
| `IMAGE_DIR` | volitelně, výchozí `./images` (obrázky produktů, cca 30 MB, v `.gitignore`) |

Ceník (e-shop + B2B + obrázky + sklad z Pohody) se stahuje sám každý den v 6:00 a po prvním
startu nové verze hned, pokud dnes ještě neproběhl. Stav je v aplikaci v Synchronizaci.
Do Pohody se při tom nic nezapisuje.

Ostatní klíče nech beze změny. Zkontroluj, že soubor nemá BOM a že ho pak nikdo necommitne.

Pak:

```sh
npm run build
curl -s -o /dev/null -w "%{http_code}\n" --max-time 10 http://192.168.1.23:62626/xml   # mServer musí být dosažitelný (jakákoli HTTP odpověď)
```

## 3. Automatický start (launchd)

Vytvoř `/Library/LaunchDaemons/cz.fitprosport.wms.plist` (doplň cesty a uživatele):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>cz.fitprosport.wms</string>
  <key>UserName</key><string>UZIVATEL</string>
  <key>WorkingDirectory</key><string>/Users/UZIVATEL/CESTA/barcodeScanner</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>--env-file=.env</string>
    <string>build</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>/Users/UZIVATEL/CESTA/barcodeScanner/server.log</string>
  <key>StandardErrorPath</key><string>/Users/UZIVATEL/CESTA/barcodeScanner/server.log</string>
</dict>
</plist>
```

```sh
sudo chown root:wheel /Library/LaunchDaemons/cz.fitprosport.wms.plist
sudo chmod 644 /Library/LaunchDaemons/cz.fitprosport.wms.plist
sudo launchctl bootstrap system /Library/LaunchDaemons/cz.fitprosport.wms.plist
# restart:  sudo launchctl kickstart -k system/cz.fitprosport.wms
# stop:     sudo launchctl bootout system/cz.fitprosport.wms
```

Pokud je zapnutý firewall macOS, povol příchozí spojení pro `node`.

Ověření (jen čtení):
```sh
curl -s http://localhost:3000/admin/login -o /dev/null -w "%{http_code}\n"   # 200
tail -n 50 server.log
```
`server.log` přidej do `.git/info/exclude`, pokud se objeví v `git status`.

Ze stejné sítě musí jít otevřít `http://MAC_IP:3000/admin/login`. Přihlášení do adminu
(heslo `ADMIN_PASSWORD` z `.env`) ověří, že `ORIGIN` sedí.

## 4. Přepnutí (až řekne uživatel)

Data (produkty, EANy, fronty, operátoři, zaregistrovaná zařízení) se přenášejí zálohou z PC:

1. Na PC se zastaví server a udělá se poslední záloha `wms-*.tar.gz`. To dělá Claude na PC.
   Uživatel soubor přenese na Mac.
2. Na Macu:
   ```sh
   sudo launchctl bootout system/cz.fitprosport.wms
   node scripts/restore-backup.mjs /cesta/k/wms-XXXX.tar.gz ./pgdata-restored
   mv pgdata pgdata-test-$(date +%s) 2>/dev/null; mv pgdata-restored pgdata
   sudo launchctl bootstrap system /Library/LaunchDaemons/cz.fitprosport.wms.plist
   ```
3. Kontrola: v adminu jsou operátoři, `/api/pohoda/status` hlásí `online:true`. Pohoda je
   svázaná přes IČO+URL (tabulka `app_meta`) a URL se nemění, takže zámek projde.
4. Čtečky se přepnou na `http://MAC_IP:3000`. Kvůli nové adrese se jednou znovu
   přihlásí kódem z /admin.

## 5. Aktualizace kódu později

```sh
git pull && npm ci && npm run build && sudo launchctl kickstart -k system/cz.fitprosport.wms
```

## Co nahlásit uživateli

Verzi macOS a Node, `MAC_IP`, výsledek curl na mServer, jestli jde `/admin/login` z jiného
zařízení v síti, a cokoli, co neprošlo.
