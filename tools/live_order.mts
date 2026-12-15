/**
 * A live order without the web screen: the studio's own code, real services,
 * hard spending caps, the owner's two stops kept (script, storyboard).
 *
 *   npx tsx tools/live_order.mts create --data <dir> --usd 4 --claude-usd 0.5 --topic "…" [--core "…"] [--theses "…|…"] [--language uz|ru]
 *   npx tsx tools/live_order.mts status             --data <dir>
 *   npx tsx tools/live_order.mts revise --note "…"  --data <dir> --usd 4 --claude-usd 0.5
 *   npx tsx tools/live_order.mts approve-script     --data <dir> --usd 4 --claude-usd 0.5 [--override]
 *   npx tsx tools/live_order.mts approve-storyboard --data <dir> --usd 4 --claude-usd 0.5
 *   npx tsx tools/live_order.mts resume             --data <dir> --usd 4 --claude-usd 0.5
 *
 * --data is a folder of its own (orders, ledgers): the caps count only this
 * folder's ledgers. Keys come from the environment or the session proxy; only
 * names are printed. ElevenLabs is used when ELEVENLABS_API_KEY and the
 * heroes' ELEVENLABS_VOICE_* are set; otherwise the b-roll slots stay pending.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { applyProxyKeys, ensureProxyRuntime } from "../server/proxyKeys.ts";

const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i > 0 ? argv[i + 1] : undefined; };
const data = flag("data");
if (!cmd || !data) {
  console.error("Нужно: <create|status|revise|resume|approve-script|approve-storyboard> --data <папка>");
  process.exit(2);
}
await ensureProxyRuntime();
const stand = applyProxyKeys(process.env, argv);
if (stand.length) console.log(`Ключи через прокси сессии: ${stand.join(", ")}`);

process.env.STUDIO_DATA_DIR = path.resolve(data);
await fs.mkdir(process.env.STUDIO_DATA_DIR, { recursive: true });
if (cmd !== "status") {
  const usd = flag("usd"), claudeUsd = flag("claude-usd");
  if (!usd || !claudeUsd) {
    console.error("Платный шаг: укажите --usd (WaveSpeed) и --claude-usd (Claude) — жёсткие лимиты по журналам этой папки.");
    process.exit(2);
  }
  process.env.WAVESPEED_BUDGET_USD = usd;
  process.env.STUDIO_CLAUDE_BUDGET_USD = claudeUsd;
  // The owner approves dollars; the job caps must not stop an approved episode half-drawn.
  process.env.WAVESPEED_MAX_IMAGE_CALLS ??= "40";
  process.env.WAVESPEED_MAX_VIDEO_CALLS ??= "40";
  process.env.WAVESPEED_MAX_AUDIO_CALLS ??= "40";
}

const store = await import("../server/orderStore.ts");
const { claudeSpentUsd } = await import("../server/llm.ts");
const { ledgerSummary } = await import("../server/waveSpeed.ts");
const { voiceSlot } = await import("../server/elevenLabs.ts");
const { CAST_IDS } = await import("../server/castRegistry.ts");
await store.initOrderStore();
const latest = () => store.listOrders()[0];

async function report(): Promise<void> {
  const o = latest();
  if (!o) { console.log("Заказов нет."); return; }
  const ws = await ledgerSummary().catch(() => ({ heldUsd: o.cost.wavespeedUsd }));
  console.log(`\n${o.id} · ${o.status} · ${o.stageMessage}`);
  console.log(`Расход: WaveSpeed ≈ $${ws.heldUsd.toFixed(2)} (лимит ${process.env.WAVESPEED_BUDGET_USD ?? "—"}), Claude $${claudeSpentUsd().toFixed(3)} (лимит ${process.env.STUDIO_CLAUDE_BUDGET_USD ?? "—"})`);
  console.log(`ElevenLabs: ${CAST_IDS.map((id) => `${id} ${voiceSlot(id).ready ? "готов" : `ждёт (${voiceSlot(id).reason})`}`).join("; ")}`);
  if (o.status === "script_ready") {
    console.log(o.costEstimate?.note ?? "");
    o.scenes.forEach((s, i) => console.log(`${String(i + 1).padStart(2)} ${s.shotMode === "talking_closeup" ? "MAGI" : "Wan "} ${s.speaker.padEnd(8)} ${s.line}`));
    const v = store.scriptCheck(o);
    if (v.blocking.length) console.log(`Блокирует:\n- ${v.blocking.join("\n- ")}`);
  }
  if (o.errorMessage && o.status === "failed") console.log(`Ошибка: ${o.errorMessage}`);
  if (o.output) console.log(`Видео: ${path.join(store.orderDir(o.id), `video-${o.language}.mp4`)} (${o.output.durationSec.toFixed(1)} с; без голоса ${o.output.voicePending})`);
}

const id = () => { const o = latest(); if (!o) throw Error("Заказов нет"); return o.id; };
switch (cmd) {
  case "status": break;
  case "create": {
    const topic = flag("topic");
    if (!topic) throw Error("--topic обязателен");
    const o = store.createOrder({ topic, coreMessage: flag("core"), theses: flag("theses")?.split("|"), language: flag("language") === "ru" ? "ru" : flag("language") === "uz" ? "uz" : undefined });
    await store.startRun(o.id);
    break;
  }
  case "revise": await store.reviseScript(id(), flag("note") ?? ""); break;
  case "approve-script": store.approveScript(id(), argv.includes("--override")); await store.startRun(id()); break;
  case "approve-storyboard": store.approveStoryboard(id()); await store.startRun(id()); break;
  case "resume": await store.startRun(id()); break;
  default: console.error(`Неизвестная команда: ${cmd}`); process.exit(2);
}
await report();
