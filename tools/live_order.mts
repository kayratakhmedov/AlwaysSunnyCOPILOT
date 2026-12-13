/**
 * A live illustrated order without the web screen: the studio's own code, real
 * services, hard spending caps, and the owner's stops kept (script, storyboard).
 *
 *   npx tsx tools/live_order.mts create --data <dir> --usd 1.70 --claude-usd 0.50 \
 *       --topic "…" [--core "…"] [--theses "…"] [--duo MADINA,P08] [--length short|deep]
 *   npx tsx tools/live_order.mts status          --data <dir>
 *   npx tsx tools/live_order.mts revise --note "…" --data <dir> --usd 1.70 --claude-usd 0.50   # правка сценария словами
 *   npx tsx tools/live_order.mts resume          --data <dir> --usd 1.70 --claude-usd 0.50   # «Продолжить» после остановки
 *   npx tsx tools/live_order.mts approve-script  --data <dir> --usd 1.70 --claude-usd 0.50
 *   npx tsx tools/live_order.mts approve-storyboard --data <dir> --usd 1.70 --claude-usd 0.50
 *
 * --data is a folder of its own (orders, renders, ledgers): the caps count only
 * this folder's ledgers, so a fresh folder means "$X for this order". Every
 * command runs until the studio stops (waits for the owner, finishes or fails)
 * and prints the status, the cost so far and, at the script stop, the script.
 * Keys come from the environment or the session proxy; only names are printed.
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
const usd = flag("usd"), claudeUsd = flag("claude-usd");
if (cmd !== "status") {
  if (!usd || !claudeUsd) {
    console.error("Платный шаг: укажите --usd (WaveSpeed) и --claude-usd (Claude) — жёсткие лимиты по журналам этой папки.");
    process.exit(2);
  }
  process.env.WAVESPEED_BUDGET_USD = usd;
  process.env.STUDIO_CLAUDE_BUDGET_USD = claudeUsd;
  // The owner approves dollars; the job caps only guard the server defaults
  // and must not stop an approved episode half-drawn (pilot 2026-12-13).
  process.env.WAVESPEED_MAX_QWEN_CALLS ??= "200";
  process.env.WAVESPEED_MAX_VIDEO_CALLS ??= "100";
  process.env.WAVESPEED_MAX_AUDIO_CALLS ??= "200";
}

const store = await import("../server/orderStore.ts");
const { claudeSpentUsd } = await import("../server/llm.ts");
await store.initOrderStore();

const STOPS = new Set(["script_ready", "storyboard_ready", "waiting_visual_review", "completed", "failed", "concepts_ready"]);
const latest = () => store.listOrders()[0];

async function ledgerUsd(): Promise<number> {
  const { ledgerSummary } = await import("../server/waveSpeed.ts");
  return (await ledgerSummary()).heldUsd;
}

async function waitStop(id: string, startStatus?: string): Promise<void> {
  let seen = "";
  for (let k = 0; ; k++) {
    await new Promise((r) => setTimeout(r, 2000));
    const o = store.getOrder(id)!;
    const line = `${o.status} · ${o.stageMessage ?? ""}`;
    if (line !== seen) { console.log(`  ${new Date().toISOString().slice(11, 19)} ${line}`); seen = line; }
    if (STOPS.has(o.status) && (o.status !== startStatus || k > 5)) return;
  }
}

async function report(id: string) {
  const o = store.getOrder(id)!;
  console.log(`\nЗаказ ${o.id}: ${o.status} · ${o.stageMessage ?? ""}`);
  if (o.errorMessage) console.log(`Ошибка: ${o.errorMessage}`);
  console.log(`Расход: WaveSpeed ≈ $${(await ledgerUsd()).toFixed(2)} (лимит ${process.env.WAVESPEED_BUDGET_USD ?? "—"}), Claude $${claudeSpentUsd().toFixed(3)} (лимит ${process.env.STUDIO_CLAUDE_BUDGET_USD ?? "—"})`);
  if (o.costEstimate) console.log(`Смета студии: ${JSON.stringify(o.costEstimate)}`);
  if (o.status === "script_ready" || o.status === "storyboard_ready") {
    const out = path.join(process.env.STUDIO_DATA_DIR!, `script_${o.id}.md`);
    const lines = [
      `# ${o.titleRu ?? o.topic}`, "",
      o.logline ? `Конфликт: ${o.logline.conflictRu}\n\nРазвязка: ${o.logline.payoffRu}\n\nПредмет: ${o.logline.subjectEn ?? "—"}\n\nЗаголовки RU: ${(o.logline.titlesRu ?? []).join(" · ")}\n\nЗаголовки UZ: ${(o.logline.titlesUz ?? []).join(" · ")}\n` : "",
      `Факты: ${(o.verifiedFacts ?? []).join(" | ")}`, "",
      ...o.scenes.map((s, i) => {
        const p = s.editorialPanel;
        return `${i + 1}. [${p?.beat ?? ""} · ${p?.cut ?? ""} · ${p?.framing ?? ""} · ${s.targetSeconds} с] ${s.speakerRuId}: ${s.ruNarration}\n   UZ: ${s.uzNarration}\n   Картинка: ${s.visualDirection}${p?.detailEn ? `\n   Макро: ${p.detailEn}` : ""}`;
      }),
      "", `Предупреждения: ${(o.audit?.warnings ?? []).join(" | ") || "нет"}`,
    ];
    await fs.writeFile(out, lines.join("\n"));
    console.log(`Сценарий: ${out}`);
  }
}

if (cmd === "create") {
  const topic = flag("topic");
  if (!topic) { console.error("Нужна --topic"); process.exit(2); }
  const duo = flag("duo")?.split(",").map((s) => s.trim().toUpperCase()) as [string, string] | undefined;
  const length = flag("length") === "deep" ? "deep" : "short";
  const o = await store.createOrder({
    topic, theses: flag("theses") ?? "", coreMessage: flag("core") ?? "",
    durationMode: "standard", audience: "adults", editorialMode: "auto", visualProvider: "wavespeed",
    productionFormat: "illustrated", lengthMode: length, ...(duo ? { duoIds: duo } : {}),
  } as never);
  console.log(`Создан заказ ${o.id}`);
  await waitStop(o.id);
  await report(o.id);
} else {
  const o = latest();
  if (!o) { console.error("В папке нет заказов."); process.exit(1); }
  if (cmd === "approve-script") { await store.approveScript(o.id); await waitStop(o.id, "script_ready"); }
  else if (cmd === "revise") { await store.reviseScript(o.id, flag("note") ?? "Исправь замечания проверок студии"); await waitStop(o.id, "scripting"); }
  else if (cmd === "resume") { await store.resumeOrder(o.id); await waitStop(o.id, o.status); }
  else if (cmd === "approve-storyboard") { await store.approveStoryboard(o.id); await waitStop(o.id, "storyboard_ready"); }
  else if (cmd !== "status") { console.error(`Неизвестная команда ${cmd}`); process.exit(2); }
  await report(o.id);
}
process.exit(0);
