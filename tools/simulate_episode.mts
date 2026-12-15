/**
 * A full order of the studio for $0: the same order store, pipeline, checks,
 * prompts, cut and captions as a live order; only the network is replaced
 * (server/simServices.ts). Uzbek Latin by default.
 *
 *   npx tsx tools/simulate_episode.mts --out <dir> [--draft] [--ru] [--elevenlabs] [--board <board.json>]
 *
 * --elevenlabs  pretend the three ElevenLabs voices are configured (TTS + STS stand-ins);
 *               without it the b-roll voice slots stay pending, as in a studio with no keys yet.
 * Writes <out>/report.md and the episode under <out>/orders/<id>/.
 */
import fs from "node:fs/promises";
import path from "node:path";

const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const out = path.resolve(flag("out") ?? "sim-out");
const draft = argv.includes("--draft");
const language = argv.includes("--ru") ? "ru" : "uz";
const withEleven = argv.includes("--elevenlabs");

// Everything the simulation writes stays in <out>: orders, ledgers, the library.
await fs.rm(out, { recursive: true, force: true });
await fs.mkdir(out, { recursive: true });
process.env.STUDIO_DATA_DIR = out;
process.env.STUDIO_CLAUDE_BUDGET_USD = "0";
for (const k of ["WAVESPEED_API_KEY", "ANTHROPIC_API_KEY", "STUDIO_ANTHROPIC_API_KEY", "ELEVENLABS_API_KEY", "GEMINI_API_KEY"]) delete process.env[k];

const store = await import("../server/orderStore.ts");
const { simVisualService, simVoices } = await import("../server/simServices.ts");
const { modelReadyImage, probeMedia, pixelFormat, hasAlpha } = await import("../server/media.ts");
const { frameReferences, CAST, missingCastFiles } = await import("../server/castRegistry.ts");
const { scriptIssues, metaOf, toScenes, lineSeconds, routeOf } = await import("../server/hybridScript.ts");
const { trimWindow } = await import("../server/speechTrim.ts");
const { uzbekForReaders } = await import("../server/uzbekScript.ts");
const { voiceSlot } = await import("../server/elevenLabs.ts");
const { planCut, lineGaps, voiceGainsDb, captionGroups } = await import("../server/hybridRender.ts");
const { cutSceneOf, framePrompt, magiPrompt, wanPrompt } = await import("../server/hybridPipeline.ts");
const { ARCANE_NEGATIVE_EN, WAN_NEGATIVE_EN } = await import("../server/look.ts");

const boardFile = flag("board") ?? path.join("server", "fixtures", language === "uz" ? "board_uz.json" : "board_ru.json");
const board = JSON.parse(await fs.readFile(boardFile, "utf8"));
await store.initOrderStore();
const order = store.createOrder({ topic: flag("topic") ?? `${board.title ?? "Toʻy kreditga"} (симуляция)`, theses: [], coreMessage: board.oneLinePremise ?? "", language });
const visual = simVisualService({ size: draft ? { w: 540, h: 960 } : { w: 1080, h: 1920 } });
const voices = simVoices(withEleven ? ["keeper", "daughter", "mechanic"] : []);
const ctx = store.liveCtx(order.id, {
  visual,
  voices,
  writeBoard: async () => ({ board, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, usd: 0 }, model: "simulation" }),
  prepareRef: (f) => modelReadyImage(f, path.join(out, "cache", "refs")),
  music: undefined,
  ensureSounds: async (names) => names,
  checkImageRoom: async () => undefined,
  measureEpisode: async (file, cuts) => {
    const { measureVideo, measureAudio, episodeWarnings, exportWarnings } = await import("../server/mediaMeter.ts");
    return [...episodeWarnings(await measureVideo(file), await measureAudio(file), cuts), ...(await exportWarnings(file, draft ? { w: 540, h: 960 } : { w: 1080, h: 1920 }))];
  },
  syncCost: async () => undefined,
  draft,
});

const t0 = Date.now();
// The scenes shown in full in the report: the keeper's last word and the first b-roll with a hero on screen.
const exampleTalk = board.scenes.length - 1;
const exampleRoll = Math.max(0, board.scenes.findIndex((b: { shotMode: string; onScreen?: string[] }) => b.shotMode === "broll_motion" && (b.onScreen ?? []).length > 0));
const stops: string[] = [];
stops.push(await store.startRun(order.id, ctx));
store.approveScript(order.id);
stops.push(await store.startRun(order.id, ctx));
// The owner redraws one frame at stop 2: only that scene is bought again.
const framesBefore = visual.log.frames.length;
const keep = store.getOrder(order.id)!.scenes.map((s) => s.frame?.sha256);
store.regenerateFrame(order.id, 1, { note: "warmer evening light" });
stops.push(await store.startRun(order.id, ctx));
const redrawOk = visual.log.frames.length === framesBefore + 1 && store.getOrder(order.id)!.scenes.every((s, i) => i === 1 || s.frame?.sha256 === keep[i]);
store.approveFrames(order.id);
let doubleRefused = false;
try { store.approveFrames(order.id); } catch { doubleRefused = true; }
stops.push(await store.startRun(order.id, ctx));
const o = store.getOrder(order.id)!;
if (o.status !== "completed") { console.error(o.errorMessage); process.exit(1); }

// ---------------------------------------------------------------------------
// Report.
const lines: string[] = [];
const L = (s = "") => lines.push(s);
L(`# Симуляция заказа (${language}, $0)`);
L();
L(`Перерисовка одного кадра на точке 2: ${redrawOk ? "куплен один кадр, соседние не тронуты" : "ОШИБКА"}. Повторное «Утвердить кадры»: ${doubleRefused ? "отклонено" : "ПРОШЛО"}.`);
L(`Остановки владельца: ${stops.join(" → ")}. Время: ${((Date.now() - t0) / 1000).toFixed(0)} с. Сеть не использовалась.`);
L();
L(`## 1. Сценарий тройки`);
const issues = scriptIssues(toScenes(board, language), metaOf(board), language);
L(`Автопроверка студии: ${issues.length ? issues.join("; ") : "замечаний нет"}.`);
L(`Сцен ${o.scenes.length}: b-roll ${o.scenes.filter((s) => s.shotMode === "broll_motion").length}, говорящих ${o.scenes.filter((s) => s.shotMode === "talking_closeup").length}; финал — ${o.scenes.at(-1)!.speaker} (${o.scenes.at(-1)!.shotMode}).`);
L();
L("| # | Режим | Кто | Реплика (как видит зритель) | Речь, с | Клип |");
L("|---|---|---|---|---|---|");
o.scenes.forEach((s, i) => L(`| ${i + 1} | ${s.shotMode === "talking_closeup" ? "MAGI-2" : "Wan 2.2"} | ${CAST[s.speaker].nameRu} | ${language === "uz" ? uzbekForReaders(s.line) : s.line} | ${lineSeconds(s, language).toFixed(2)} | ${routeOf(s.shotMode, lineSeconds({ line: s.line }, language)).seconds} с |`));
L();
L(`## 2. Ассеты из assets/cast`);
L(`Файлы реестра на месте: ${missingCastFiles().length ? `НЕТ: ${missingCastFiles().join(", ")}` : "да"}.`);
let alphaLeft = 0, tooBig = 0, refs = 0;
for (const f of visual.log.frames) for (const img of f.inputImages) {
  refs++;
  if (hasAlpha(await pixelFormat(img.path))) alphaLeft++;
  const info = await probeMedia(img.path);
  if (Math.max(info.width, info.height) > 1536) tooBig++;
}
L(`Картинок-образцов ушло в Nano Banana: ${refs}; с прозрачностью: ${alphaLeft}; длиннее 1536 px: ${tooBig}.`);
o.scenes.forEach((s, i) => {
  const r = frameReferences({ shotMode: s.shotMode, speaker: s.speaker, emotion: s.emotion, onScreen: s.onScreen });
  L(`- сцена ${i + 1}: ${r.paths.map((p) => path.relative("assets/cast", p)).join(", ")}${r.styleOnly ? " (только стиль)" : ""}`);
});
L();
L(`## 3. Кадры`);
const sizes = new Set(o.scenes.map((s) => `${s.frame!.width}×${s.frame!.height}`));
L(`Размеры стартовых кадров: ${[...sizes].join(", ")}; все вертикальные: ${o.scenes.every((s) => s.frame!.height > s.frame!.width) ? "да" : "НЕТ"}.`);
L(`Кириллица в заданиях моделям: ${[...visual.log.frames.map((f) => f.prompt), ...visual.log.clips.map((c) => c.prompt.replace(/"[^"]*"/g, ""))].some((p) => /[Ѐ-ӿ]/.test(p)) ? "ЕСТЬ" : "нет"}.`);
L();
L(`## 4. speechTrim: говорящие планы MAGI-2`);
L("| # | Клип, с | Речь, с | Оставлено, с | Срезано воздуха, с |");
L("|---|---|---|---|---|");
o.scenes.forEach((s, i) => {
  if (s.shotMode !== "talking_closeup" || !s.speech) return;
  const w = trimWindow(s.speech);
  L(`| ${i + 1} | ${s.clip!.durationSec} | ${s.speech.start.toFixed(2)}–${s.speech.end.toFixed(2)} | ${w.from.toFixed(2)}–${w.to.toFixed(2)} | ${(s.clip!.durationSec! - (w.to - w.from)).toFixed(2)} |`);
});
L();
L(`## 5. Голоса и слоты ElevenLabs`);
L(`Реальные слоты в этой среде: ${(["keeper", "daughter", "mechanic"] as const).map((id) => `${id}: ${voiceSlot(id).ready ? "готов" : `ждёт (${voiceSlot(id).reason})`}`).join("; ")}.`);
L(`Режим симуляции: ${withEleven ? "голоса ElevenLabs подменены заглушкой (TTS + STS)" : "без ElevenLabs"}.`);
const count = (st: string) => o.scenes.filter((s) => s.voice?.status === st).length;
L(`Статусы: native_magi ${count("native_magi")}, elevenlabs_sts ${count("elevenlabs_sts")}, elevenlabs_tts ${count("elevenlabs_tts")}, pending_elevenlabs ${count("pending_elevenlabs")}.`);
L();
L(`## 6. Стыки и громкость`);
{
  const cut = o.scenes.map((s) => cutSceneOf(s, language, process.cwd()));
  const { pieces } = planCut(cut);
  const gaps = lineGaps(pieces);
  const gains = voiceGainsDb(cut);
  L(`Паузы между репликами, с: ${gaps.map((g) => g.toFixed(2)).join(", ")} (мин ${Math.min(...gaps).toFixed(2)}, макс ${Math.max(...gaps).toFixed(2)}; норма 0,25–0,45).`);
  L(`Уровень речи планов, дБ: ${o.scenes.map((s, i) => (s.speech?.levelDb !== undefined && !(s.shotMode === "broll_motion" && s.voice?.status !== "elevenlabs_tts") ? `${i + 1}: ${s.speech.levelDb}` : `${i + 1}: —`)).join("; ")}.`);
  L(`Поправка громкости к медиане, дБ: ${gains.map((g, i) => `${i + 1}: ${g > 0 ? "+" : ""}${g}`).join("; ")}.`);
}
L();
L(`## 7. Задания моделям, сцены ${exampleTalk + 1} и ${exampleRoll + 1}`);
{
  const t = o.scenes[exampleTalk];
  const r = o.scenes[exampleRoll];
  const ft = framePrompt(t), fr = framePrompt(r);
  L(`### Nano Banana 2.1, говорящий план (сцена ${exampleTalk + 1})`);
  L("Образцы: " + frameReferences(t).paths.map((p, k) => `${path.relative("assets/cast", path.relative(process.cwd(), p))} — «${ft.captions[k]}»`).join("; "));
  L("```text\n" + ft.prompt + "\n```");
  L(`Негатив: ${ARCANE_NEGATIVE_EN}`);
  L(`### MAGI-2 (сцена ${exampleTalk + 1})`);
  L("```text\n" + magiPrompt(t, language) + "\n```");
  L(`### Nano Banana 2.1, b-roll (сцена ${exampleRoll + 1})`);
  L("Образцы: " + frameReferences(r).paths.map((p, k) => `${path.relative("assets/cast", path.relative(process.cwd(), p))} — «${fr.captions[k]}»`).join("; "));
  L("```text\n" + fr.prompt + "\n```");
  L(`### Wan 2.2 ultra-fast (сцена ${exampleRoll + 1})`);
  L("```text\n" + wanPrompt(r) + "\n```");
  L(`Негатив: ${WAN_NEGATIVE_EN}`);
  L(`### Субтитры сцен ${exampleTalk + 1} и ${exampleRoll + 1}`);
  for (const s of [t, r]) L(`- «${s.line}» → ${captionGroups(s.line, 0, 3, language).map((g) => `[${g.text}]`).join(" ")}`);
}
L();
L(`## 8. Готовый ролик`);
const file = path.join(store.orderDir(o.id), `video-${language}${draft ? "-draft" : ""}.mp4`);
L(`Файл: ${file} — ${o.output!.durationSec.toFixed(1)} с, ${o.output!.width}×${o.output!.height}, ${(o.output!.sizeBytes / 1e6).toFixed(1)} МБ.`);
L(`Сумма клипов: ${o.scenes.reduce((x, s) => x + (s.clip!.durationSec ?? 0), 0).toFixed(1)} с → после обрезки ${o.output!.durationSec.toFixed(1)} с.`);
L(`Предупреждения конвейера: ${o.log.filter((l) => l.level !== "info").map((l) => l.message).join(" | ") || "нет"}.`);
await fs.writeFile(path.join(out, "report.md"), lines.join("\n") + "\n");
console.log(lines.join("\n"));
