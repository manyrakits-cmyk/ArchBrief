# AB-001: provozní a bezpečnostní předání

Tento dokument popisuje stav k lokálnímu opravnému kolu. Nejde o potvrzení živé migrace, placeného pilotu ani nezávislou bezpečnostní/DB oponenturu.

## Co je v kódu

- `project_images.py` ověřuje skutečný JPEG/PNG/WebP formát, odmítá animaci, drží limit čtení na 10 MB, dekóduje EXIF orientaci a ukládá normalizovaný JPEG. Vlastnictví se kontroluje před list/detail/smazáním; signed URL se vytváří až po autorizaci.
- `visualization_brief.py` vytváří neměnné revize, validuje povolený pohled a zahrnuje omezení do promptu.
- `visualization_runs.py` ověřuje aktivní podklad, ukládá prompt/source/revizi/idempotency key, volá pouze existující provider adaptér po explicitní konfiguraci, ukládá provider request ID a výsledek do soukromého storage. Stav je `running`, `completed`, `failed` nebo `unknown`; retry stejného klíče vrací existující řádek.
- `migrations/ab001_visualizations.sql` obsahuje RLS politiky pro nové tabulky, soukromý bucket a owner-only storage policies, index jediného aktivního běhu a DB limity 5 podkladů/10 variant. Migrace se v tomto běhu nespustila.
- UI má samostatný fotografický režim za `VITE_AB001_ENABLED=true`. Bez něj zůstává původní textový režim bez veřejného inspiračního uploadu. Potvrzený brief lze editovat pouze vytvořením nové revize.

## Limity a blokace

Výchozí placená blokace zůstává aktivní. Nestačí neprázdný `AB001_MAX_COST_USD`: běh vyžaduje `AB001_GENERATION_ENABLED=true`, kladný numerický schválený cap a kladné `AB001_APPROVED_RUN_LIMIT` a `AB001_APPROVED_DAILY_LIMIT`. Kód z těchto hodnot nevymýšlí cenu; produkční schválení, denní provozní pravidla, retence a cena jsou stále mimo tento běh.

## Důkazy a nedokončené ověření

| Kritérium | Stav | Důkaz / mezera |
|---|---|---|
| Validace obrázku, EXIF, animace, bounded read | implementováno; testy čekají na pytest/Pillow | `project_images.py`, `tests/test_ab001_security_flow.py` |
| Vlastnictví a krátkodobé signed URL | implementováno zdrojově | integrační A/B Supabase test nebyl spuštěn |
| Brief/revize/omezení | implementováno; frontend kontrakt doplněn | živý backend nebyl spuštěn |
| Provider argumenty, request ID, storage, timeout/restart | implementováno jako adaptér; default blokován | provider mock nebyl v tomto runneru spuštěn, ostré API nebylo voláno |
| Atomický souběh a limity | připraveno v migraci přes index/trigger | migrace nebyla aplikována, DB race test proto není důkaz živé DB |
| Mazání/tombstone/retry | implementováno zdrojově | storage failure test čeká na backend test runtime |
| Frontend průchod | 28 unit/komponentových testů nyní v repozitáři | browserový průchod a screenshoty nejsou doloženy |
| Desktop/mobilní browser, focus/klávesnice | blokátor | v prostředí nebyl použit dostupný browser runner; nelze tvrdit hotové |

## Ověření v tomto runneru

- `cd backend && python3 -m pytest -q` — **nelze spustit**, `No module named pytest`.
- `cd backend && python3 -c "import server"` — **nelze spustit**, `No module named dotenv`.
- `cd frontend && npm --cache /tmp/npm-cache test` — **prošlo**, 5 souborů / 28 testů.
- `cd frontend && npm --cache /tmp/npm-cache run build` — **prošlo**, TypeScript i Vite build.
- Browserové screenshoty — **blokátor**, browser nebyl dostupný; žádné screenshoty nebyly vydávány za důkaz.

Před aktivací je nutná nezávislá bezpečnostní/DB oponentura, kontrola skutečného schématu `projects`, schválené nasazení migrace, A/B negativní testy s uživateli A/B a samostatné rozhodnutí o ceně/retenci.
