// Live check of the Claude thinking roles. Run from the repo root.
//   npx tsx tools/claude_live_check.mts          -> one tiny call (well under $0.01)
//   npx tsx tools/claude_live_check.mts smoke    -> + one JSON-schema call with an image
//        and one web search (≈ $0.03–0.05): every API feature the studio uses.
//   npx tsx tools/claude_live_check.mts script   -> + fact check and writers' room for a
//        pilot; stops at «Сценарий на утверждении». Claude only (≈ $0.4–0.6),
//        nothing is sent to WaveSpeed.
// Reads ANTHROPIC_API_KEY or STUDIO_ANTHROPIC_API_KEY. Prints only the variable
// name, never the key.
import {
  THINKING_MODEL,
  hasThinkingKey,
  js,
  runThinking,
  runThinkingJson,
  thinkingKeySource,
} from "../server/llm.ts";

// Short, key-free message instead of a stack trace.
process.on("uncaughtException", (err) => {
  console.error(`ОШИБКА: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

if (!hasThinkingKey()) {
  console.error(
    "Ключ Claude не найден: ни ANTHROPIC_API_KEY, ни STUDIO_ANTHROPIC_API_KEY не заданы в этом процессе."
  );
  process.exit(1);
}
console.log(`key: ${thinkingKeySource()} (value hidden) · model ${THINKING_MODEL}`);

const mode = process.argv[2] ?? "probe";
let spent = 0;

const probe = await runThinking({
  role: "probe",
  system: "Отвечай одним словом.",
  prompt: "Столица Узбекистана?",
  effort: "low",
  maxTokens: 400,
});
spent += probe.usage.usd;
console.log(
  `probe: ${probe.model} -> «${probe.text}» · ${probe.usage.inputTokens} in / ${probe.usage.outputTokens} out · $${probe.usage.usd.toFixed(4)}`
);
if (mode === "probe") process.exit(0);

const vision = await runThinkingJson<{ characterHolds: string; isIllustration: boolean }>({
  role: "smoke_vision",
  system: "Отвечай кратко.",
  prompt: "Что держит персонаж (2–4 слова)? Это иллюстрация?",
  images: [{ path: "cast/references/P03.png", maxSide: 384 }],
  schema: js.obj({ characterHolds: js.str, isIllustration: js.bool }),
  effort: "low",
  maxTokens: 1500,
});
spent += vision.usage.usd;
console.log(`json+image: ${JSON.stringify(vision.data)} · $${vision.usage.usd.toFixed(4)}`);

const search = await runThinking({
  role: "smoke_search",
  system: "Отвечай одной строкой по-русски.",
  prompt:
    "Одним поиском найди, как называется официальный портал законодательства Узбекистана. Ответь одной строкой.",
  webSearch: { maxUses: 1 },
  effort: "low",
  maxTokens: 2000,
});
spent += search.usage.usd;
console.log(
  `web search: «${search.text.slice(0, 160)}» · searches ${search.usage.webSearches} · pages found ${
    search.searchedSources.length
  } (cited inline ${search.citedSources.length}) · $${search.usage.usd.toFixed(4)}`
);
console.log(`smoke total: $${spent.toFixed(4)}`);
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
console.log("order", order.id);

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
console.log(
  "Критик:",
  JSON.stringify(o.scriptCritique?.scores),
  o.scriptCritique?.verdict,
  o.scriptCritique?.mustFix ?? []
);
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
