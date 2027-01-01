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
- `cd frontend && npm --cache /tmp/npm-cache test -- --run` — **prošlo**, 5 souborů / 31 testů.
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

Po opravném kole je lokálně ověřeno: `.venv/bin/pytest -q` — **prošlo**, 68 testů (1 známé DeprecationWarning); frontendové testy — **prošlo**, 5 souborů / 31 testů;
TypeScript/Vite build, import serveru a `git diff --check`. Browser, živá
DB/RLS/storage, skutečný provider a expirace URL v browseru zůstávají
neověřené; provider seam je testován bez sítě přes mock na `fal_client.submit`,
migrace nebyla spuštěna. Je nutná bezpečnostní/DB oponentura a samostatné
schválení policy/ceny před jakoukoli aktivací.

## Opravné kolo: revize zadání a integrační důkazy

Frontend nyní drží jeden stav potvrzené revize proti nepotvrzeným změnám. Chat,
ruční editace i potvrzování změny navyšují verzi rozpracování; tlačítko i
`startVisualization` kontrolují tuto verzi a potvrzený `brief_id`/`revision`
bezprostředně před odesláním. Chyba potvrzení stav neodemkne. Zrušení editace
obnoví přesně potvrzený brief. Běh proto používá snapshot ID, revizi a promptu
potvrzené revize, nikoli lokální draft.

Chat zachytí před prvním `await` session, projekt, navigaci, potvrzený brief,
draft a verzi změn. Odpověď, potvrzení, upload/smazání fotografie a načítání
historie se aplikují jen do stejného projektu a navigace; pozdní odpověď A se
nezapíše do B ani do nově upravené A. `finally` u běhu používá token konkrétního
požadavku, takže starý běh nemůže zaseknout nebo ukončit novější obrazovku.

Nový propojený endpointový test už nenahrazuje vlastní `_require_auth` ani
`visualization_runs.generate_image`. Používá fake Supabase/auth hranici,
mockovaný LLM, fal `submit` a stažení provider výstupu, ale skutečné aplikační
funkce briefu, autorizace projektu, generátoru běhu, signed URL, historie a
soft-delete. Ověřuje upload → brief → chat draft → novou revizi → běh → signed
URL → historii → smazání, počet submit/download volání a odmítnutí cizího
uživatele. Neověřuje živé Supabase RLS/policy ani skutečný storage/provider.

### Aktuální ověření

| Kritérium | Stav | Důkaz / mezera |
|---|---|---|
| Chatový draft a ruční editace blokují start | **splněno** | frontend propojený DOM test; gate je i v handleru |
| Potvrzení odemkne jen správnou revizi; chyba neodemkne | **splněno** | `ab001-flow.test.tsx`, úspěch revize 2 a neúspěšné potvrzení |
| Pozdní chat, A→B→A, upload/fotografie a potvrzení | **implementováno; částečně ověřeno** | tokeny/verze v `App.tsx`; DOM test nemá živý browser ani síť |
| Dvojklik, další varianta, reload running/unknown, expirovaná URL | **částečně splněno** | backend idempotence/unknown/signed URL a unit testy; browser reload/expirace nejsou ověřeny |
| Propojený endpointový průchod a cizí uživatel | **splněno v mockované integrační hranici** | `test_ab001_endpoint_flow.py`; živá DB/RLS/storage nejsou důkaz |
| Browser, mobil, témata | **neověřeno** | browser executable nebyl v povoleném prostředí dostupný |
| Živá migrace, DB race/RLS, storage/provider/účtování | **neověřeno** | migrace se nespustila, ostré klíče a placená volání nebyla použita |

V tomto běhu prošlo: `.venv/bin/pytest -q` — **68 testů**; import serveru —
**prošel**; `cd frontend && npm --cache /tmp/npm-cache test -- --run` —
**31 testů**; `cd frontend && npm --cache /tmp/npm-cache run build` —
**prošel**; `git diff --check` — **prošel**. Browserový průchod nebyl vydáván
za provedený. Po tomto běhu následuje nezávislá kontrola, nikoli automatické
nasazení.

## Oponentura souběhů — stav po tomto kole

Identita frontendové operace se zachytí před prvním `await` a obsahuje projekt,
navigační generaci, potvrzený brief/revizi a verzi draftu. App ji předává
fotografickému panelu a panelu briefu; pozdní success/error/finally se zahodí
při změně kontextu. Potvrzení kontroluje identitu po získání auth hlaviček i po
POST. Formulář zůstává editovatelný, ale odpověď po novější změně draftu se
odmítne a nový draft zůstane viditelný. Generování má zámek proti dvojkliku a
před POST znovu ověřuje kontext, revizi, verzi draftu, blokaci a token.

Řízený DOM test přímo renderuje skutečný `VisualizationBriefPanel` a zadržuje
auth hlavičky i odpověď: ověřuje editaci během potvrzení, odmítnutí staré
odpovědi, zachování novějšího draftu a jeden požadavek při dvojkliku. Propojený
endpointový test ověřuje dvě úspěšné varianty (`flow-1`, `flow-2`) a opakování
`flow-1` bez druhého provider call, prompt potvrzené revize, signed URL,
historii, smazání a cizího uživatele.

Záměrně není vydáváno za ověřené: browserový desktop/mobilní průchod, témata a
focus/klávesnice mimo DOM/jsdom testy, A→B→A v celém skutečném App shellu,
živá Supabase DB/RLS, živý storage, expirace signed URL a skutečný provider.
Migrace nebyla spuštěna, ostré klíče ani placená volání nebyly použity.

## Oponentura osmého kola — výsledek navazujícího kola

Opraven byl skutečný obousměrný tok výchozí fotografie: změna selectu předává
do `onDraftChange` novou hodnotu `source_image_id`, takže potvrzovací POST už
nemůže sestavit payload ze starého closure stavu. Regresní test vede přes
produkční `ModelPanel` a `VisualizationBriefPanel`, kontroluje viditelný druhý
výběr, draft, POST payload a výslednou potvrzenou revizi.

Fotografické uploady a mazání už nejsou podmíněné `briefId`, `revision` ani
`draftVersion`. Každá fotografická operace má vlastní pořadí a akci; stále se
kontroluje projekt a navigační generace. App aplikuje upload jako funkční
append a mazání jako funkční filter, takže starý snapshot seznamu nepřepíše
mezikrok novější operace. Starý success, error i `finally` proto nemohou
změnit nový pohled ani jeho busy stav.

### Kritéria A–F

| Kritérium | Stav | Přesný důkaz / mezera |
|---|---|---|
| A. Druhá fotografie přes produkční rodič–dítě tok | **splněno** | `frontend/src/test/ab001-flow.test.tsx`, test `connects the second-photo selection through the production parent callback into confirmation`: 1 test, ověření `photo-b`, POST `source_image_id`, potvrzená revize 2. Test je cílený na původní stale-source regresi; starou verzi jsme znovu nespouštěli jako samostatný checkout. |
| B. Zadržený upload/mazání, brief, chyba, A→B→A a souběh | **nesplněno** | Prošlo pokrytí upload success po změně draftu, aktuální chyby a starého navigation `finally` proti nové operaci. Chybí plná řízená DOM kontrola skutečného App, samostatný zadržený delete success/error a návrat A→B→A s dokončením obou operací. |
| C. Řízená DOM kontrola skutečného App | **nesplněno** | Komponentové testy neprohlašuji za App důkaz. Chybí ověření authHeaders před starým generovacím POST, dvojité generace v App, dalšího klíče, starého chatu, A→B→A potvrzení/fotografií/generování, running/unknown bez nového účtování a expirované URL. Browser není uváděn jako důvod; tyto testy nebyly doplněny. |
| D. Propojený endpointový adaptér | **splněno** | `backend/tests/test_ab001_endpoint_flow.py::test_real_endpoints_cover_photo_chat_reconfirm_run_history_and_delete`: 1 test, upload, dvě varianty, opakovaný klíč bez druhého provider call, potvrzený prompt/revize, signed URL, historie, soft-delete, cizí uživatel. Externí provider/download jsou mockované; aplikační adaptér a endpointy skutečné. |
| E. Odpověď na nálezy a bezpečnostní sebekontrola | **splněno** | Opravené nálezy jsou výše a v implementaci; vlastnictví projektu/fotografií/běhů, private storage, signed URL, tombstone náklady a unknown retry jsou popsány a kryty zdrojovými/mock testy. Živá DB/RLS/storage/provider a nezávislá oponentura zůstávají samostatné brány. |
| F. Kontroly a dokumentace | **splněno** | Backend `.venv/bin/pytest -q`: **68 passed, 1 DeprecationWarning**; import serveru: **prošel**; frontend `npm --cache /tmp/npm-cache test -- --run`: **36 passed / 5 souborů**; build: **prošel**; `git diff --check`: **prošel**. Browser, mobil, témata, živá DB/RLS/storage/provider a živá expirace URL: **neověřeno**. |

Toto kolo neautorizuje merge, deploy ani produkční aktivaci. Nebyly použity
ostré klíče, placená volání, živá migrace ani změna konfigurace.
