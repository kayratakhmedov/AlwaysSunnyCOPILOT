# Переменные окружения Sunny Studio

Все переменные, которые читает код студии (коммит `baf896e`, 2026-12-04): имя, где читается, первая строка кода. Значений здесь нет: ключи хранятся только в Secrets среды и никогда не попадают в git, логи или задания моделям.

Кроме перечисленных, роли Claude читают имена, собранные в коде: `CLAUDE_THINKING_MODEL_<РОЛЬ>` и `CLAUDE_THINKING_EFFORT_<РОЛЬ>` (роли: SCRIPT, FACTCHECK, PROMPT_TRANSLATE, ANIMATION_DIRECTOR, TAKE_JUDGE и другие из `server/llm.ts`).

| Переменная | Где читается | Первое использование |
|---|---|---|
| `ANTHROPIC_API_KEY` | `tools/style_duel.mts` | секрет: значение задаётся только в Secrets, не в git и не в логах |
| `CLAUDE_API_BASE_URL` | `server/llm.ts` | `server/llm.ts:327` — `baseURL: process.env.CLAUDE_API_BASE_URL?.trim() \|\| "https://api.anthropic.com",` |
| `CLAUDE_REFUSAL_FALLBACK` | `server/llm.ts` | `server/llm.ts:333` — `let fallbacksEnabled = process.env.CLAUDE_REFUSAL_FALLBACK !== "0";` |
| `CLAUDE_THINKING_EFFORT` | `server/llm.ts` | `server/llm.ts:106` — `const v = (process.env[key] ?? process.env.CLAUDE_THINKING_EFFORT ?? "high").trim();` |
| `CLAUDE_THINKING_MODEL` | `server/llm.ts` | `server/llm.ts:62` — `export const THINKING_MODEL = process.env.CLAUDE_THINKING_MODEL?.trim() \|\| "claude-haiku-5-5";` |
| `CLAUDE_WEB_SEARCH_TOOL` | `server/llm.ts` | `server/llm.ts:124` — `export const WEB_SEARCH_TOOL = process.env.CLAUDE_WEB_SEARCH_TOOL?.trim() \|\| "web_search_20250305";` |
| `STUDIO_FACTCHECK` | `server/factMode.ts` | `on` — фактчек включён (поиск фактов, строки ФАКТ, сверка чисел, оценка аудитора). По умолчанию выключен (владелец, 13.12.2026): сценарист опирается на тезисы, без точных дат, законов и статистики. |
| `FACTCHECK_PROVIDER` | `server/geminiPipeline.ts` | `server/geminiPipeline.ts:459` — `const v = process.env.FACTCHECK_PROVIDER?.trim().toLowerCase();` |
| `AZURE_SPEECH_KEY` | `server/azureTts.ts` | секрет: ключ ресурса Azure Speech; в облачной сессии ключ подставляет прокси, в переменной — любая заглушка |
| `AZURE_SPEECH_REGION` | `server/azureTts.ts` | регион ресурса, у владельца `switzerlandwest`; не секрет |
| `STUDIO_QUALITY` | `server/quality.ts` | `studioQuality()` — `draft` (по умолчанию, пока идут тесты: 480p, 1 дубль, звуки из библиотеки) или `standard` (768p, 3 дубля, шумы по видео) |
| `STUDIO_PROXY_KEYS` | `server/proxyKeys.ts` | облачная сессия Claude Code: ключи в прокси сессии, студия ставит заглушки сама (по `CCR_AGENT_PROXY_ENABLED`); `1` — включить вручную, `off` — выключить |
| `STUDIO_PREVIS` | `server/previs.ts` | `previsEnabled()` — `off` выключает болванку Blender в заказах; по умолчанию включена, если Blender установлен |
| `STUDIO_GEMINI_WATCH` | `server/geminiWatch.ts` | `off` выключает просмотр готового ролика Gemini (картинка и звук); по умолчанию включён, если есть `GEMINI_API_KEY` |
| `STUDIO_CLAUDE_BUDGET_USD` | `server/llm.ts` | жёсткий лимит расходов на Claude, накопительный по журналу `data/claude-ledger.json`; при достижении запросы не отправляются, заказ останавливается. Без переменной не считается |
| `GEMINI_WATCH_MODEL` | `server/geminiWatch.ts` | модель просмотра вместо `gemini-3.5-flash` → `gemini-3.5-pro` |
| `BLENDER_BIN` | `server/previs.ts` | путь к Blender, по умолчанию `blender` |
| `TTS_PROVIDER` | `server/azureTts.ts` | `auto` (по умолчанию: Azure, если заданы ключ и регион, иначе Gemini), `azure`, `gemini` |
| `GEMINI_API_KEY` | `server.ts`, `server/geminiPipeline.ts`, `tools/style_duel.mts`, `tools/wavespeed_live_check.mts` | секрет: значение задаётся только в Secrets, не в git и не в логах |
| `GEMINI_FACT_MODEL` | `server/geminiPipeline.ts` | `server/geminiPipeline.ts:420` — `const FACT_GEMINI_MODELS = [process.env.GEMINI_FACT_MODEL?.trim() \|\| "gemini-3.5-flash", "gemini-3.5-flash-lite"];` |
| `GEMINI_LISTEN_MODEL` | `server/geminiPipeline.ts` | `server/geminiPipeline.ts:354` — `for (const model of [process.env.GEMINI_LISTEN_MODEL?.trim() \|\| FACT_GEMINI_MODELS[0], ...FACT_GEMINI_MODELS.slice(1)]) {` |
| `HF_TOKEN` | `server/gradioSpaces.ts` | секрет: значение задаётся только в Secrets, не в git и не в логах |
| `NODE_ENV` | `server.ts` | `server.ts:647` — `const isProd = process.env.NODE_ENV === "production";` |
| `NODE_USE_ENV_PROXY` | `tools/style_duel.mts` | `tools/style_duel.mts:74` — `if (problems.length && proxied.length && process.env.NODE_USE_ENV_PROXY !== "1") {` |
| `PRUNA_VOICE_REF` | `server/waveSpeed.ts` | `server/waveSpeed.ts:101` — `return process.env.PRUNA_VOICE_REF === "on";` |
| `SOUND_LISTEN` | `server/geminiPipeline.ts` | `server/geminiPipeline.ts:389` — `if (!process.env.GEMINI_API_KEY?.trim() \|\| process.env.SOUND_LISTEN === "off") return undefined;` |
| `STUDIO_ACCESS_CODE` | `server.ts` | секрет: значение задаётся только в Secrets, не в git и не в логах |
| `STUDIO_ANTHROPIC_API_KEY` | `tools/style_duel.mts` | секрет: значение задаётся только в Secrets, не в git и не в логах |
| `STUDIO_DATA_DIR` | `server/defectJournal.ts`, `server/orderStore.ts`, `server/styleDuel.ts`, `server/waveSpeed.ts` | `server/defectJournal.ts:21` — `const root = process.env.STUDIO_DATA_DIR?.trim() \|\| path.join(process.cwd(), "data");` |
| `STUDIO_LIBRARY_ROOT` | `server/libraryRoot.ts` (звуки, 3D-портреты, 3D-места) | `server/libraryRoot.ts` — корень сохраняемых библиотек; по умолчанию папка проекта. Симуляция ставит свою папку. |
| `STUDIO_LOOK` | `server/look.ts` | `server/look.ts:25` — `return lookStore.getStore() ?? parseLook(process.env.STUDIO_LOOK?.trim()) ?? "2d";` |
| `SUBTITLE_FONT` | `server/videoRenderer.ts` | `server/videoRenderer.ts:643` — `´Style: Caption,${process.env.SUBTITLE_FONT?.replace(/[,\n]/g, " ").trim() \|\| "Noto Sans"},56,&H00FFFFFF,&H000000FF,&H00121820,&H90000000,-1,0,0,0,100,100,0,…` |
| `TTS_DELIVERY` | `server/geminiPipeline.ts` | `server/geminiPipeline.ts:854` — `const how = process.env.TTS_DELIVERY === "off" ? "" : (delivery ?? "").trim();` |
| `UZ_ALPHABET` | `server/uzbekScript.ts` | `server/uzbekScript.ts:65` — `const v = (process.env.UZ_ALPHABET ?? "auto").trim().toLowerCase();` |
| `WAVESPEED_API_KEY` | `server.ts`, `server/waveSpeed.ts`, `tools/style_duel.mts`, `tools/wavespeed_live_check.mts` | секрет: значение задаётся только в Secrets, не в git и не в логах |
| `WAVESPEED_BUDGET_USD` | `server/styleDuel.ts`, `server/waveSpeed.ts` | `server/styleDuel.ts:372` — `process.env.WAVESPEED_BUDGET_USD = budgetUsd.toFixed(4);` |
| `WAVESPEED_FOLEY` | `server/orderStore.ts` | `server/orderStore.ts:3385` — `if (process.env.WAVESPEED_FOLEY === "on") {` |
| `WAVESPEED_GENERATE_AMBIENCE` | `server/orderStore.ts` | `server/orderStore.ts:1756` — `if (process.env.WAVESPEED_GENERATE_AMBIENCE === "off") return;` |
| `WAVESPEED_GENERATE_SFX` | `server/orderStore.ts` | `server/orderStore.ts:1707` — `if (!spec \|\| process.env.WAVESPEED_GENERATE_SFX === "off") {` |
| `WAVESPEED_IMAGE_MODEL` | `server/orderStore.ts`, `server/styleDuel.ts`, `server/waveSpeed.ts` | `server/orderStore.ts:692` — `params.imageModel ?? process.env.WAVESPEED_IMAGE_MODEL ?? DEFAULT_ORDER_IMAGE_MODEL` |
| `WAVESPEED_MUSIC` | `server/orderStore.ts` | `server/orderStore.ts:3376` — `if (process.env.WAVESPEED_MUSIC !== "off") {` |
| `WAVESPEED_PRUNA_MODE` | `server/waveSpeed.ts` | `server/waveSpeed.ts:107` — `const PRUNA_MODE = process.env.WAVESPEED_PRUNA_MODE === "speed" ? "speed" : "cost";` |
| `WAVESPEED_SFX` | `server/quality.ts`, `server/styleDuel.ts` | `server/quality.ts` — `pictureSfxEnabled()`: `library` или `picture` перекрывают профиль качества |
| `WAVESPEED_SOUND` | `server/orderStore.ts` | `server/orderStore.ts:3349` — `if (visualProvider === "wavespeed" && process.env.WAVESPEED_SOUND !== "off") {` |
| `WAVESPEED_TAKES` | `server/orderStore.ts` | `takesFor()` — число дублей; если не задано, берётся из профиля качества (черновик 1, обычное 3) |
| `WAVESPEED_VIDEO_MODEL` | `server/waveSpeed.ts` | `server/waveSpeed.ts:338` — `const candidates = [requested, process.env.WAVESPEED_VIDEO_MODEL, DEFAULT_WAVESPEED_VIDEO_MODEL];` |

## .env.example (шаблон без значений)

```bash
# Server-side Gemini API key (configured automatically in AI Studio Settings > Secrets)
GEMINI_API_KEY=

# Fact check: claude (default, Claude Haiku 5.5 with web search, ~$0.04),
# auto (Google Search through Gemini first, Claude if Google is unavailable),
# google (Google only, never a paid search).
STUDIO_FACTCHECK=
FACTCHECK_PROVIDER=

# Optional Hugging Face token for personal free ZeroGPU quota (set via Settings > Secrets)
HF_TOKEN=

# Optional owner passcode for private studio access (if omitted, studio opens directly for workspace owner)
STUDIO_ACCESS_CODE=


# WaveSpeed (paid). Key goes to Settings > Secrets, never to git.
WAVESPEED_API_KEY=
# Global spend cap for the whole WaveSpeed ledger (all orders), USD. Default 0.23, hard max 20.
WAVESPEED_BUDGET_USD=
# Global caps on number of jobs (defaults: 3 video, 4 image).
WAVESPEED_MAX_WAN_CALLS=
WAVESPEED_MAX_QWEN_CALLS=
```
