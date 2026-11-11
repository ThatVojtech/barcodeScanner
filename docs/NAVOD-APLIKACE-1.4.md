# Aplikace WMS na čtečkách – verze 1.4

Co je nového oproti 1.3:
- **Čtení karet fitka (NFC):** přilož kartu člena kdekoli v aplikaci → otevře se okno člena
  (permice, vstupy, průchody, nákupy) a tlačítko **Prodloužit** (QR nebo hotově).
- **📞 Volání:** odkaz s telefonem otevře vytáčení telefonu (na čtečce se SIM). Do 1.4 nefungovalo.

## Instalace (čtečky nemají Google Play)

1. Na čtečce otevři v Chrome adresu **http://192.168.1.115:8080** a stáhni **wms.apk**
   (nebo přímo http://192.168.1.115:8080/wms.apk).
2. Otevři stažený soubor → **Aktualizovat / Instalovat** (Android zná aplikaci, jen ji přepíše –
   nastavení a přihlášení zařízení zůstane).
3. Pokud Android napíše, že instalace z tohoto zdroje není povolená: **Nastavení → povolit
   „Instalovat neznámé aplikace“ pro Chrome** → zpět → Instalovat.
4. Na čtečce musí být zapnuté **NFC** (Nastavení → Připojená zařízení / Bezdrátové sítě → NFC).
5. Kontrola: v menu WMS je dlaždice **7 Fitko – karta člena**. Přilož kartu → objeví se člen.

## Návrat na verzi 1.3 (kdyby 1.4 dělala problémy)

Android neumí „přeinstalovat na starší verzi“, proto:
1. Nastavení → Aplikace → **WMS Sklad → Odinstalovat**.
2. V Chrome otevři **http://192.168.1.115:8080/wms-1.3.apk** a nainstaluj.
3. Při prvním spuštění se čtečka znovu **povolí v adminu** (Zařízení → Nový kód) – odinstalací se
   smaže přihlášení zařízení.

Soubory: ~/android-build/backup/ (wms-1.3-v5.apk, wms-1.4-v6.apk, zdrojáky 1.3).

## Vypnutí fitka bez přeinstalace

V `.env` na Macu nastav `GYM_ENABLED=0` a restartuj server – dlaždice i okno člena zmizí,
zbytek WMS běží beze změny. Celá WMS před fitkem je v gitu jako tag `pred-fitkem`.
