# Pilot portrait assets: MADINA and P08 (Rustam)

**Status: imported and integrated 2026-12-13** (all 20 PNG, SHA256 verified against PILOT_MADINA_RUSTAM_MANIFEST.json). The earlier note "PNG import pending" is resolved; see «Интеграция» below.

Target: `feature/wavespeed-provider`. Exact paths: `cast/packs/<ID>/portrait/front/<emotion>.png`. Rustam is `P08`, never `RUSTAM`. Both use original supplied character references as visual guidance. Existing turnaround/emotions/reference assets must remain intact.

10 states per ID: neutral, joy, sadness, anger, surprise, fear, speaking, skepticism, explaining, discontent. These file names are proposed keys; compare with actual runtime enum and map aliases explicitly. Do not silently change the existing enum. `speaking` is ordinary dialogue, `explaining` is a deliberate explanatory gesture, `discontent` is restrained dissatisfaction, `anger` is stronger anger.

20 separate RGBA PNGs, 1250x1530 after transparent padding; native generated art 1122x1402. Outer alpha zero, single connected opaque component. Preserve natural negative spaces (hair and gestures); do not fill enclosed transparent regions blindly. Native face width is below the original 650 px target: visual quality and runtime acceptance are pending; do not claim final QA. See `PILOT_MADINA_RUSTAM_MANIFEST.json` for hashes.

Claude: extract this ZIP at repository root, verify all 20 paths and SHA256 against the manifest, inspect existing sprite selection / emotion enum / compositor and implement only missing mappings with neutral fallback. Keep other characters and existing reference files unchanged. Test the two characters in a vertical 1080x1920 pilot with emotional transitions and verify framing, consistent scale and identity. Do not claim integration until tests pass. Review git diff and commit only intended files to `feature/wavespeed-provider`. No Base64 needed when using normal git file transfer.

## Интеграция (13.12.2026)

- 20 файлов на месте, SHA256 совпадают с манифестом. Старые `turnaround.png`, `emotions.png` и референсы не тронуты.
- Имена эмоций не переименованы. Соответствие задано явно в `tools/sprite_check.py` (`ALIASES`): neutral → calm, sadness → sad, anger → angry, surprise → surprised, fear → afraid, speaking → talking, skepticism → skeptical, discontent → displeased. Список эмоций студии (`PACK_EMOTIONS`, 7 штук) не менялся. explaining, skeptical и displeased лежат в пачке, но студия их пока не запрашивает.
- Холст 1250×1530 принят с предупреждением. Голову студия измеряет по альфе и берёт одну рамку на героя: медиану по всем фронтальным портретам (`sprite_face_box` в `cast/pack_index.json`). Так эмоции стыкуются без скачка.
- Фигура не срезана нижним краем — это предупреждение, не брак: студия берёт с портрета только голову. Просветы в волосах и между руками — тоже предупреждение. Дыра в середине лица — брак.
- Если у героя есть спрайты, но нужной эмоции нет, берётся его нейтральный спрайт, а не лист эмоций.
- Пара героев закрепляется за заказом: `duoIds: ["MADINA", "P08"]` в API или «Кто спорит» на экране заказа (там перечислены герои с готовыми спрайтами). Сценарист спорит только этими двумя и сам решает, кто герой 1.
- Проверки: `server/pilotPair.test.ts`. Симуляция 1080×1920: `npx tsx tools/simulate_episode.mts --illustrated --duo MADINA,P08 --out <папка>` — 0 находок.
