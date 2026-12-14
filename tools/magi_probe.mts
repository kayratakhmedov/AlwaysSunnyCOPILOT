/**
 * Live probe of one MAGI-2 talking shot through the studio's own hybrid
 * pipeline (runHybridOrder): Azure RU line → start frame (style sheet + one
 * portrait) → MAGI-2 clip (start frame + the line only) → the studio's render
 * with the clean Azure track laid over. No writer, no music, no sound library.
 *
 *   npx tsx tools/magi_probe.mts --data <dir> --usd 0.40 [--hero MADINA|P08] [--line "…"]
 *
 * The cap is hard: WAVESPEED_BUDGET_USD for this folder's ledger. The probe
 * stops before the clip when the line is longer than 4.0 s (a 5 s clip would
 * not fit $0.40 with the frame). Keys come from the environment or the
 * session proxy; only names are printed.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { applyProxyKeys, ensureProxyRuntime } from "../server/proxyKeys.ts";

const run = promisify(execFile);
const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const data = flag("data"), usd = flag("usd");
if (!data || !usd) { console.error("Нужно: --data <папка> --usd <лимит WaveSpeed>"); process.exit(2); }
await ensureProxyRuntime();
const stand = applyProxyKeys(process.env, argv);
if (stand.length) console.log(`Ключи через прокси сессии: ${stand.join(", ")}`);
process.env.STUDIO_DATA_DIR = path.resolve(data);
process.env.WAVESPEED_BUDGET_USD = usd;
process.env.WAVESPEED_MUSIC = "off";
process.env.WAVESPEED_SOUND = "off";
process.env.WAVESPEED_MAX_QWEN_CALLS ??= "5";
process.env.WAVESPEED_MAX_VIDEO_CALLS ??= "2";
await fs.mkdir(process.env.STUDIO_DATA_DIR, { recursive: true });

const MAGI_PROBE_MAX_SEC = 4.0;
const { runHybridOrder } = await import("../server/hybridPipeline.ts");
const { defaultWaveSpeedVisualService, ledgerSummary, DEFAULT_ORDER_IMAGE_MODEL } = await import("../server/waveSpeed.ts");
const { synthesizeAzure, buildSsml, azureVoiceFor } = await import("../server/azureTts.ts");
const { getPeopleFreeStyleReference } = await import("../server/styleReference.ts");
const { hybridStyleSheet } = await import("../server/hybridPipeline.ts");
const { toHybridScenes } = await import("../server/hybridScript.ts");
type Ctx = import("../server/hybridPipeline.ts").HybridCtx;
type Order = import("../server/types.ts").VideoOrder;

const hero = flag("hero") === "P08" ? "Rustam" : "Madina";
const line = flag("line") ?? "Двести гостей и пять лет долга. Серьёзно?";
const orderDir = path.join(process.env.STUDIO_DATA_DIR, "probe");
await fs.mkdir(orderDir, { recursive: true });
const duration = async (f: string) => Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f])).stdout.trim());

const scenes = toHybridScenes({
  titleRu: "Проба MAGI-2", hookSummary: "", oneLinePremise: "", locationsList: ["wedding hall"],
  scenes: [{
    shotMode: "talking_closeup", speaker: hero, emotion: "surprised", location: "wedding hall", setting: "uzbekistan",
    visualPromptEn: `${hero === "Madina" ? "the woman" : "the man"} at a wedding hall table, chest-up, facing camera, garlands and guests softly out of focus behind`,
    motionPromptEn: "A subtle handheld camera holds a medium close shot while warm light shifts softly over the table and the garlands sway gently in the background.",
    speechRu: line, ambience: "hall",
  }],
});
const statePath = path.join(process.env.STUDIO_DATA_DIR, "probe-order.json");
let order = {
  id: "magi_probe", productionFormat: "hybrid", visualProvider: "wavespeed", imageModel: DEFAULT_ORDER_IMAGE_MODEL,
  scriptApproved: true, storyboardApproved: false, scenes, cost: { totalUsd: 0 }, outputs: {},
  hybridMeta: { hookSummary: "", oneLinePremise: "", locationsList: ["wedding hall"] },
} as unknown as Order;

// A rerun keeps the paid start frame (same frame key) and voices only a changed line.
try {
  const saved = JSON.parse(await fs.readFile(statePath, "utf8")) as Order;
  const s0 = saved.scenes[0];
  order = { ...saved, storyboardApproved: false, scenes: [{ ...s0, ruNarration: line, ruSubtitle: line }] };
  console.log("   продолжаю прошлую пробу: кадр уже оплачен");
} catch { /* first run */ }
const ctx: Ctx = {
  get: () => order,
  update: (p) => { order = { ...order, ...p }; void fs.writeFile(statePath, JSON.stringify(order, null, 1)); },
  log: (m) => console.log(`  ! ${m}`),
  orderDir, visualsDir: path.join(orderDir, "visuals"),
  visual: defaultWaveSpeedVisualService as unknown as Ctx["visual"],
  addThinking: () => undefined,
  voice: async (scene, out) => {
    const ssml = buildSsml(scene.ruNarration, "ru", azureVoiceFor(scene.speakerRuId, "ru"));
    await fs.writeFile(out, await synthesizeAzure(ssml));
    return { chars: scene.ruNarration.length, engines: ["azure"] };
  },
  durationOf: duration,
  padAudio: async (i, o, s) => { await run("ffmpeg", ["-y", "-v", "error", "-i", i, "-af", `aresample=24000,apad=whole_dur=${s}`, "-t", String(s), o]); },
  styleRef: async (scene) => (await getPeopleFreeStyleReference(scene ? hybridStyleSheet(scene) : "courtyard")).path,
  syncCost: async () => undefined,
  probe: async (f) => ({ durationSec: await duration(f), width: 0, height: 0, sizeBytes: (await fs.stat(f)).size }),
};

const spent = async () => (await ledgerSummary()).heldUsd;
console.log("1) Голос Azure и стартовый кадр");
console.log(`   остановка: ${await runHybridOrder(ctx)} · WaveSpeed ≈ $${(await spent()).toFixed(2)}`);
const sec = order.scenes[0].hybrid!.audioDurationSec ?? 0;
console.log(`   реплика ${sec.toFixed(2)} с · кадр ${order.scenes[0].visualAssets?.startFrame?.localPath}`);
if (sec > MAGI_PROBE_MAX_SEC) {
  console.log(`   Стоп: реплика длиннее ${MAGI_PROBE_MAX_SEC} с — клип 5 с не влезет в лимит. Сократите --line.`);
  process.exit(1);
}
console.log("2) Клип MAGI-2 и монтаж");
order = { ...order, storyboardApproved: true };
console.log(`   остановка: ${await runHybridOrder(ctx)} · WaveSpeed ≈ $${(await spent()).toFixed(2)} (лимит $${usd})`);
console.log(`   клип: ${order.scenes[0].visualAssets?.clip?.localPath}`);
console.log(`   ролик: ${order.outputs.ru?.ready ? path.join(orderDir, "video-ru.mp4") : "—"} (${order.outputs.ru?.durationSec ?? 0} с)`);
if (order.scenes[0].hybrid?.clipWarnings?.length) console.log(`   замер: ${order.scenes[0].hybrid.clipWarnings.join("; ")}`);
