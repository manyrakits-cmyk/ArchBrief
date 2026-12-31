# AB-001: provozní a bezpečnostní předání

Tento dokument popisuje stav k lokálnímu opravnému kolu. Nejde o potvrzení živé migrace, placeného pilotu ani nezávislou bezpečnostní/DB oponenturu.

## Co je v kódu

- `project_images.py` ověřuje skutečný JPEG/PNG/WebP formát, odmítá animaci, drží limit čtení na 10 MB, dekóduje EXIF orientaci a ukládá normalizovaný JPEG. Vlastnictví se kontroluje před list/detail/smazáním; signed URL se vytváří až po autorizaci.
- `visualization_brief.py` vytváří neměnné revize, validuje povolený pohled a zahrnuje omezení do promptu.
- `visualization_runs.py` odmítá chybějící, záporné i nekonečné ceny, kontroluje provider/model adaptéru před placenou hranicí a vrací existující idempotentní běh. Po potenciálním odeslání je stav vždy `unknown`, pokud nelze bezpečně doložit dokončení; `failed` se nepoužívá jako bezpečný retry po nejasném odeslání.
- `image_generator.py` odděluje `submit_image_request` od `resolve_image_request`, takže skutečný provider request ID lze uložit před čekáním na `get()`.
- `migrations/ab001_visualizations.sql` počítá v rozpočtu i tombstoned/deleted rezervace, zamyká projekt advisory lockem a kontroluje existenci policy i shodu provideru/modelu. Migrace se v tomto běhu nespustila.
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
| Frontend průchod | 30 unit/komponentových testů prošlo | browserový průchod a screenshoty nejsou doloženy |
| Desktop/mobilní browser, focus/klávesnice | blokátor | v prostředí nebyl použit dostupný browser runner; nelze tvrdit hotové |

## Ověření v tomto runneru

- `.venv/bin/pytest -q` — **prošlo**, 55 testů.
- `.venv/bin/python -c "import server"` — **prošlo**.
- `cd frontend && npm --cache /tmp/npm-cache test -- --run` — **prošlo**, 5 souborů / 30 testů.
- `cd frontend && npm --cache /tmp/npm-cache run build` — **prošlo**, TypeScript i Vite build.
- Browserové screenshoty — **blokátor**, browser nebyl dostupný; žádné screenshoty nebyly vydávány za důkaz.

Před aktivací je nutná nezávislá bezpečnostní/DB oponentura, kontrola skutečného schématu `projects`, schválené nasazení migrace, A/B negativní testy s uživateli A/B a samostatné rozhodnutí o ceně/retenci.

## Opravné kolo: přesná hranice ověření

Idempotentní opakování se vrací před spotřebovanými limity. Jen úspěšný atomický
claim rezervace smí volat provider; textový adaptér zůstává pouze pro původní
režim. AB-001 používá `generate_image_with_request`, který přes `fal_client.submit`
uchová skutečné provider-native request ID a model `fal-ai/flux/dev/image-to-image`.
`unknown` se automaticky neopakuje. Každá rezervace nese `estimated_cost_usd`,
provider a model; aplikace kontroluje součet proti rozpočtu a migrace vynucuje
policy řádek, advisory lock, celkový i denní limit. Chybějící policy rezervaci
zablokuje.

POST běhu po dokončení znovu použije owner-checked `list_runs`, takže nový
výsledek dostane autorizovanou signed URL bez ručního reloadu. URL platí 300
sekund a pouze pro přesný klíč `visualizations/<run>/result.jpg`; periodická
obnova seznamu obnovuje stav běhu i expirované URL. Historie se obnovuje po
reloadu/projektu a pozdní odpověď starého projektu se zahodí.
Mazání variant je soft-delete se stavem `deleted`, timestampem a auditním
uživatelem; běžící a neznámý běh nelze odstranit.

Chatový endpoint nyní předává brief do `process_message`, ale backend přijímá
jen potvrzenou revizi nalezenou ve vlastním projektu; snapshot z klienta se
nepovažuje za autoritu. Změna zadání vrací pouze neuložený draft, který UI
zobrazí k úpravě a novému potvrzení. Prompt běhu vzniká až z nové revize.

Po opravném kole je lokálně ověřeno: `.venv/bin/pytest -q` — **prošlo**, 68 testů (1 známé DeprecationWarning); frontendové testy — **prošlo**, 5 souborů / 30 testů;
TypeScript/Vite build, import serveru a `git diff --check`. Browser, živá
DB/RLS/storage, skutečný provider a expirace URL v browseru zůstávají
neověřené; provider seam je testován bez sítě přes mock na `fal_client.submit`,
migrace nebyla spuštěna. Je nutná bezpečnostní/DB oponentura a samostatné
schválení policy/ceny před jakoukoli aktivací.
