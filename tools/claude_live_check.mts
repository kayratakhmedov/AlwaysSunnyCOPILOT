// Live check of the Claude thinking roles. Run from the repo root.
//   npx tsx tools/claude_live_check.mts          -> one tiny call (well under $0.01)
//   npx tsx tools/claude_live_check.mts script   -> fact check + writers' room for a
//        pilot; stops at «Сценарий на утверждении». Claude only (≈ $0.4–0.6),
//        nothing is sent to WaveSpeed.
// Needs ANTHROPIC_API_KEY; GEMINI_API_KEY is not used by these steps.
import { runThinking, hasThinkingKey, THINKING_MODEL } from "../server/llm.ts";

if (!hasThinkingKey()) {
  console.error("ANTHROPIC_API_KEY не задан в этом процессе.");
  process.exit(1);
}

const mode = process.argv[2] ?? "probe";

const probe = await runThinking({
  role: "probe",
  system: "Отвечай одним словом.",
  prompt: "Столица Узбекистана?",
  effort: "low",
  maxTokens: 400,
});
console.log(`probe: ${probe.model} -> «${probe.text}» · $${probe.usage.usd.toFixed(4)}`);
if (mode !== "script") process.exit(0);

const store = await import("../server/orderStore.ts");
await store.initOrderStore();
const order = await store.createOrder({
  topic: process.argv[3] ?? "Первая роспись пиалы: рука дрогнула",
  theses:
    process.argv[5] ??
    "Пилот 10–15 секунд. Одна героиня в одной живой мастерской, три связанных действия с кистью и пиалой.",
  coreMessage: process.argv[4] ?? "Ошибку не прячут: из неё можно сделать часть рисунка.",
  durationMode: "pilot",
  audience: "youth",
  editorialMode: "auto",
  visualProvider: "wavespeed",
  approveScriptBeforeVisuals: true,
  idempotencyKey: `claude_check_${Date.now()}`,
});
console.log("order", order.id, "model", THINKING_MODEL);

const started = Date.now();
let last = "";
for (;;) {
  const o = store.getOrder(order.id)!;
  const line = `${o.status} | ${o.stageMessage}`;
  if (line !== last) {
    console.log(`${Math.round((Date.now() - started) / 1000)}s`, line);
    last = line;
  }
  if (["script_ready", "failed", "completed"].includes(o.status)) break;
  await new Promise((r) => setTimeout(r, 3000));
}

const o = store.getOrder(order.id)!;
if (o.status !== "script_ready") {
  console.log("STOP", o.status, o.errorMessage ?? "");
  process.exit(1);
}
console.log("\nФакты:");
o.verifiedFacts.forEach((f) => console.log(" -", f));
console.log("Источники:", o.sources.map((s) => s.uri).join(" | ") || "—");
const concept = o.storyConcepts?.[o.chosenConceptIndex ?? 0];
console.log("\nЗамысел:", concept?.logline);
console.log("Критик:", JSON.stringify(o.scriptCritique?.scores), o.scriptCritique?.verdict, o.scriptCritique?.mustFix ?? []);
for (const s of o.scenes) {
  console.log(`\nПлан ${s.index + 1} (${s.targetSeconds} с, ${s.characterId}): ${s.stagingRu}`);
  console.log(`  RU: ${s.ruNarration || "— без слов —"}`);
  console.log(`  UZ: ${s.uzNarration || "— so‘zsiz —"}`);
}
console.log(
  `\nClaude: $${(o.cost.thinkingUsd ?? 0).toFixed(3)} · ${o.cost.inputTokens} вх / ${o.cost.outputTokens} вых · писала ${o.scriptModel}`
);
console.log(`Оценка видео: $${o.costEstimate?.baseUsd} (с запасом $${o.costEstimate?.withReserveUsd})`);
process.exit(0);
