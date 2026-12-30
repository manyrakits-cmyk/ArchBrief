# AB-001 provozní a migrační checklist

## Stav před aktivací

AB-001 je implementováno jako připravený kód, ale nová schémata nejsou aplikována a placené generování je bezpečně vypnuté. Aktivace vyžaduje samostatné provozní schválení, soukromý bucket a konkrétní autorizovaný limit. `AB001_MAX_COST_USD` je pouze konfigurace po schválení; jeho hodnota není v repozitáři.

Fal adaptér vychází z oficiální dokumentace fal client setup/inference: serverový klient čte `FAL_KEY`, podporuje `run`, `submit` a queue requesty, a referenční obrázek se předává jako URL. Ověření: https://fal.ai/docs/documentation/model-apis/inference/client-setup a https://fal.ai/docs/documentation/model-apis/inference. Cena a retence nebyly ověřeny a zůstávají blokátorem aktivace. Výsledek poskytovatele nebyl v tomto běhu volán.

## Migrace

1. Zkontrolovat skutečné `projects` schema a UUID typy.
2. Administrátor provede `backend/migrations/ab001_visualizations.sql` v schváleném prostředí.
3. Vytvořit soukromý bucket s prefixem uživatele/projektu a politikami vlastnictví.
4. Ověřit RLS/přístupové politiky negativními testy uživatele A/B.
5. Nastavit `AB001_GENERATION_ENABLED=true` a schválené `AB001_MAX_COST_USD` až po schválení denního a běhového limitu.

Migrace se zde nespouštěla. Bez ní UI načte prázdný stav a existující chat/export zůstává použitelný.

## Rollback

Nejdříve nastavit `AB001_GENERATION_ENABLED=false`. Zablokovat nové běhy, dokončit nebo označit neznámé provider requesty, poté znepřístupnit a opakovatelně odstranit objekty a záznamy AB-001. Teprve po kontrole vazeb odstranit tabulky v pořadí `visualization_runs`, `visualization_briefs`, `project_images`. Starý chat a stará textová vizualizace se nemají měnit.

## Ověření v tomto runneru

| Akceptační kritérium | Stav | Důkaz |
|---|---|---|
| Validace formátu, 10 MB, 24 MP, orientace/EXIF, resize | implementováno; testováno mock/unit | `project_images.normalize_image`, `test_ab001_contract.py`; Pillow nebyl v prostředí nainstalován |
| Vlastnictví projektu/session/assetu | implementováno; neověřeno integračně | kontrola `user_id` v serveru/agentovi; chybí pytest runtime |
| Brief bez generování, potvrzení a revize | implementováno; testováno unit zdrojově | `visualization_brief.py`, nový kontraktní test |
| Provider dostane vybraný obraz | připraveno; neověřeno | placený provider nebyl volán |
| Idempotence a jeden aktivní běh | implementováno v kontraktu; neověřeno DB integrací | `visualization_runs.py` |
| Trvalý soukromý výsledek | neověřeno/blokováno | migrace/storage/provozní schválení chybí |
| Mazání a částečné selhání storage | implementováno; neověřeno integračně | kompenzační stav `delete_failed` |
| Reálný browser, viewporty, témata, klávesnice | blokováno | `chromium`, `chromium-browser`, `google-chrome` ani `playwright` nejsou dostupné; screenshot nevznikl |
| Regrese původního chatu, půdorysu, exportu | neověřeno v runneru | frontend/backend test runner chybí závislosti |
| Placený pilot interiér/exteriér | blokováno | výslovně mimo autorizaci; cena/retence nedoloženy |

### Přesné příkazy a výsledky

- `cd backend && python -m pytest` — blokováno: `python: command not found`.
- `cd backend && python3 -m pytest` — blokováno: `No module named pytest`.
- `cd backend && python -c "import server"` — blokováno: `python: command not found`.
- `cd backend && python3 -c "import server"` — blokováno: `No module named dotenv`.
- `cd frontend && npm --cache /tmp/npm-cache test` — blokováno: `vitest: not found`.
- `cd frontend && npm --cache /tmp/npm-cache run build` — blokováno: `tsc: not found`.
- Browserové ověření — blokováno chybějícím browserem/testovací knihovnou; nebylo vydáváno za ověřené.

Před ostrým provozem musí koordinátorka provést nezávislou bezpečnostní/DB oponenturu, aplikovat schválenou migraci, ověřit storage, cenu/retenci a následně dodat browserové i providerové důkazy. Tento dokument není prohlášením o nezávislé kontrole.
