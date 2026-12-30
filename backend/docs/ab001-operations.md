# AB-001: provozní a bezpečnostní předání

Tento dokument popisuje stav k lokálnímu opravnému kolu. Nejde o potvrzení živé migrace, placeného pilotu ani nezávislou bezpečnostní/DB oponenturu.

## Co je v kódu

- `project_images.py` ověřuje skutečný JPEG/PNG/WebP formát, odmítá animaci, drží limit čtení na 10 MB, dekóduje EXIF orientaci a ukládá normalizovaný JPEG. Vlastnictví se kontroluje před list/detail/smazáním; signed URL se vytváří až po autorizaci.
- `visualization_brief.py` vytváří neměnné revize, validuje povolený pohled a zahrnuje omezení do promptu.
- `visualization_runs.py` ověřuje aktivní podklad, ukládá prompt/source/revizi/idempotency key, volá pouze existující provider adaptér po explicitní konfiguraci, ukládá provider request ID a výsledek do soukromého storage. Stav je `running`, `completed`, `failed` nebo `unknown`; retry stejného klíče vrací existující řádek.
- `migrations/ab001_visualizations.sql` obsahuje RLS politiky pro nové tabulky, soukromý bucket a owner-only storage policies, index jediného aktivního běhu a DB limity 5 podkladů/10 variant. Migrace se v tomto běhu nespustila.
- UI má samostatný fotografický režim za `VITE_AB001_ENABLED=true`. Bez něj zůstává původní textový režim bez veřejného inspiračního uploadu. Potvrzený brief lze editovat pouze vytvořením nové revize.

## Limity a blokace

Výchozí placená blokace zůstává aktivní. Nestačí neprázdný `AB001_MAX_COST_USD`: běh vyžaduje `AB001_GENERATION_ENABLED=true`, explicitní `AB001_TEST_ADAPTER=true`, kladný numerický schválený cap, schválený celkový rozpočet a kladné `AB001_APPROVED_RUN_LIMIT` a `AB001_APPROVED_DAILY_LIMIT`. Kód z těchto hodnot nevymýšlí cenu; produkční schválení, denní provozní pravidla, retence a cena jsou stále mimo tento běh.

## Důkazy a nedokončené ověření

| Kritérium | Stav | Důkaz / mezera |
|---|---|---|
| Validace obrázku, EXIF, animace, bounded read | implementováno; mock testy prošly | `project_images.py`, `tests/test_ab001_security_flow.py` |
| Vlastnictví a krátkodobé signed URL | implementováno zdrojově | integrační A/B Supabase test nebyl spuštěn |
| Brief/revize/omezení | implementováno; frontend kontrakt doplněn | živý backend nebyl spuštěn |
| Provider argumenty, request ID, storage, timeout/restart | implementováno jako adaptér; default blokován | provider mock nebyl v tomto runneru spuštěn, ostré API nebylo voláno |
| Atomický souběh a limity | připraveno v migraci přes index/trigger | migrace nebyla aplikována, DB race test proto není důkaz živé DB |
| Mazání/tombstone/retry | implementováno; mock testy prošly | živá storage integrace není spuštěna |
| Frontend průchod | 29 unit/komponentových testů prošlo | browserový průchod a screenshoty nejsou doloženy |
| Desktop/mobilní browser, focus/klávesnice | blokátor | v prostředí nebyl použit dostupný browser runner; nelze tvrdit hotové |

## Ověření v tomto runneru

- `.venv/bin/pytest -q` — **prošlo**, 55 testů.
- `.venv/bin/python -c "import server"` — **prošlo**.
- `cd frontend && npm --cache /tmp/npm-cache test -- --run` — **prošlo**, 5 souborů / 29 testů.
- `cd frontend && npm --cache /tmp/npm-cache run build` — **prošlo**, TypeScript i Vite build.
- Browserové screenshoty — **blokátor**, browser nebyl dostupný; žádné screenshoty nebyly vydávány za důkaz.

Před aktivací je nutná nezávislá bezpečnostní/DB oponentura, kontrola skutečného schématu `projects`, schválené nasazení migrace, A/B negativní testy s uživateli A/B a samostatné rozhodnutí o ceně/retenci.

## Opravné kolo: přesná hranice ověření

Idempotentní opakování se vrací před spotřebovanými limity. Jen úspěšný atomický
claim rezervace smí volat provider; legacy/local identifikátor se nepovažuje za
důkaz vzdáleného požadavku. `unknown` se automaticky neopakuje. Každá rezervace
nese `estimated_cost_usd`, provider a model; aplikace kontroluje součet proti
`AB001_APPROVED_BUDGET_USD` a migrace připravuje databázový budget trigger s
advisory lockem.

Výsledky UI jsou autorizované signed URL na 300 sekund a pouze pro přesný klíč
`visualizations/<run>/result.jpg`. Historie se obnovuje po reloadu/projektu,
porovnání používá `visualization_runs.result_url`, nikoli textové generování.
Mazání variant je soft-delete se stavem `deleted`, timestampem a auditním
uživatelem; běžící a neznámý běh nelze odstranit.

Po opravném kole je lokálně ověřeno: backend 55 testů, frontend 29 testů,
TypeScript/Vite build a `git diff --check`. Browser, živá DB/RLS/storage,
skutečný provider a expirace URL v browseru zůstávají neověřené kvůli absenci
schváleného živého prostředí a klíčů; migrace nebyla spuštěna.
