# tools/style_duel.mts

Командная строка теста «Щёлк»: quote, storyboard, fix, revoice, video, status.

Полный текст файла `tools/style_duel.mts` из репозитория `kayratakhmedov/AlwaysSunnyCOPILOT`, ветка `feature/wavespeed-provider`, коммит `baf896e`, 2026-12-04. 179 строк. Обзор студии — в `sonnet-studio-overview.md`.

```typescript
// The 2D/3D comparison «Щёлк» (server/styleDuel.ts): the same short scene in
// both looks, best of three takes, Claude picks. Run it with the studio
// server stopped (both write data/orders.json).
//
//   npx tsx tools/style_duel.mts quote                           free: the plan and the price of each step
//   npx tsx tools/style_duel.mts storyboard --confirm-usd 0.9    paid: both storyboards, no clips
//   npx tsx tools/style_duel.mts fix --confirm-usd 0.25          paid: only the frames the studio's own
//                                                               storyboard review marked, drawn again with its notes
//   npx tsx tools/style_duel.mts revoice                         free: voices again after a voice fix (zero new
//                                                               images and clips allowed), shot lengths anew
//   npx tsx tools/style_duel.mts video --confirm-usd 3.6         paid: clips, both releases, side by side
//
// In a cloud session: NODE_USE_ENV_PROXY=1 npx tsx tools/style_duel.mts <step> ... --proxy-keys
// (a paid step first checks Gemini, WaveSpeed and Claude with free requests).
//   npx tsx tools/style_duel.mts status                          free: the report of the last duel
//
// Options: --duel <id> (continue that duel), --takes <1–4> (storyboard step,
// default 3), --accept-paused (a shot paused by a check is taken as it is,
// like the owner's «Продолжить»), --proxy-keys (a cloud session whose proxy
// adds the WaveSpeed and Gemini keys to the requests: an unset variable gets
// a placeholder that the proxy replaces; the real key never enters here).
//
// Hard limit: the WaveSpeed ledger is shared by all orders, so the budget and
// the call caps are set to "already held + this step" before anything starts;
// the first job past them is refused before it is paid. Keys come from the
// environment (or the session proxy) and are never printed: only names.

const args = process.argv.slice(2);
const step = args[0] ?? "quote";
const opt = (name: string) => {
  const k = args.indexOf(`--${name}`);
  return k >= 0 ? args[k + 1] : undefined;
};
const flag = (name: string) => args.includes(`--${name}`);
const takes = Math.max(1, Math.min(4, Number(opt("takes") ?? 3) || 3));

const duel = await import("../server/styleDuel.ts");

const proxied: string[] = [];
if (flag("proxy-keys")) {
  for (const n of ["WAVESPEED_API_KEY", "GEMINI_API_KEY"]) {
    if (!process.env[n]?.trim()) {
      process.env[n] = "proxy-injected";
      proxied.push(n);
    }
  }
}

/**
 * Free reachability check before a paid step: listing and balance requests
 * only, status codes printed, keys never. A cloud session needs
 * NODE_USE_ENV_PROXY=1: without it Node bypasses the session proxy, Gemini
 * gets the placeholder instead of the key and WaveSpeed's host is not found
 * (the first live start of the duel stopped at the voices that way, $0 spent).
 */
async function probeServices(): Promise<string[]> {
  const problems: string[] = [];
  const probe = async (name: string, url: string, headers: Record<string, string>) => {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
      console.log(`  ${name}: HTTP ${r.status}`);
      if (r.status !== 200) problems.push(`${name}: HTTP ${r.status}`);
    } catch (err) {
      const cause = (err as { cause?: { code?: string } })?.cause?.code ?? (err instanceof Error ? err.message : String(err));
      console.log(`  ${name}: нет связи (${cause})`);
      problems.push(`${name}: нет связи (${cause})`);
    }
  };
  console.log("\nСвязь со службами (бесплатные запросы):");
  await probe("Gemini (озвучка)", "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" });
  await probe("WaveSpeed (баланс)", "https://api.wavespeed.ai/api/v3/balance", { Authorization: `Bearer ${process.env.WAVESPEED_API_KEY ?? ""}` });
  const claudeKey = process.env.STUDIO_ANTHROPIC_API_KEY?.trim() || process.env.ANTHROPIC_API_KEY?.trim() || "";
  await probe("Claude (список моделей)", "https://api.anthropic.com/v1/models?limit=1", { "x-api-key": claudeKey, "anthropic-version": "2023-06-01" });
  if (problems.length && proxied.length && process.env.NODE_USE_ENV_PROXY !== "1") {
    problems.push("в облачной сессии запускайте с NODE_USE_ENV_PROXY=1 (иначе Node идёт мимо прокси сессии)");
  }
  return problems;
}

function keys(): string[] {
  const has = (n: string) => Boolean(process.env[n]?.trim());
  const state = (n: string, missing: string) => (proxied.includes(n) ? "подставляет прокси сессии" : has(n) ? "задан" : missing);
  return [
    `WAVESPEED_API_KEY: ${state("WAVESPEED_API_KEY", "не задан — платные шаги не запустятся (в облачной сессии: --proxy-keys)")}`,
    `STUDIO_ANTHROPIC_API_KEY / ANTHROPIC_API_KEY: ${has("STUDIO_ANTHROPIC_API_KEY") || has("ANTHROPIC_API_KEY") ? "задан" : "не задан — проверки Claude не пройдут, шаг остановится на паузе"}`,
    `GEMINI_API_KEY: ${state("GEMINI_API_KEY", "не задан — озвучка не пройдёт (в облачной сессии: --proxy-keys)")}`,
  ];
}

async function printPlan(s: "storyboard" | "video") {
  const p = await duel.planDuelStep(s, takes, await duel.loadDuel(opt("duel")));
  console.log(`\nШаг ${s}: по смете $${p.estimateUsd.toFixed(2)} (WaveSpeed; Claude и Gemini — центы, считаются в отчёте)`);
  for (const l of p.lines) console.log(`  - ${l}`);
  return p;
}

if (step === "quote") {
  for (const l of keys()) console.log(l);
  await printPlan("storyboard");
  await printPlan("video");
  console.log("\nНичего не запущено и не оплачено.");
  process.exit(0);
}

if (step === "status") {
  const d = await duel.loadDuel(opt("duel"));
  if (!d) {
    console.log("Дуэлей ещё не было.");
    process.exit(0);
  }
  const { initOrderStore } = await import("../server/orderStore.ts");
  await initOrderStore();
  // Free: the comparison sheet and the report are rebuilt from what is on disk.
  if (d.order3d) d.storyboardSheet = (await duel.storyboardSheet(d)) ?? d.storyboardSheet;
  const r = await duel.writeDuelReport(d);
  console.log(await (await import("node:fs/promises")).readFile(r.md, "utf8"));
  process.exit(0);
}

if (step !== "storyboard" && step !== "fix" && step !== "revoice" && step !== "video") {
  console.error(`Неизвестный шаг «${step}». Шаги: quote, storyboard, fix, revoice, video, status.`);
  process.exit(2);
}

// The fix step's plan comes from the duel itself: what the review marked.
const fixDuel = step === "fix" ? await duel.loadDuel(opt("duel")) : undefined;
if (step === "fix" && !fixDuel) {
  console.error("Дуэль не найдена: сначала шаг storyboard. Ничего не запущено.");
  process.exit(2);
}

const confirm = Number(opt("confirm-usd"));
for (const l of keys()) console.log(l);
const problems = await probeServices();
if (problems.length) {
  console.error(`\nСвязь не проверена: ${problems.join("; ")}. Ничего не запущено и не оплачено.`);
  process.exit(2);
}
let plan: Awaited<ReturnType<typeof duel.planDuelStep>>;
if (step === "fix") {
  plan = await duel.planDuelFix(fixDuel!);
  console.log(`\nШаг fix: по смете $${plan.estimateUsd.toFixed(2)} (WaveSpeed; что перерисовать и как — решает проверка раскадровки студии)`);
  for (const l of plan.lines) console.log(`  - ${l}`);
  if (!plan.images.planned) {
    console.log("\nПерерисовывать нечего: проверка раскадровки замечаний не оставила. Ничего не запущено.");
    process.exit(0);
  }
} else if (step === "revoice") {
  plan = { step: "revoice", images: { planned: 0, max: 0 }, videos: { planned: 0, max: 0 }, audio: { planned: 0, max: 0 }, estimateUsd: 0, lines: [] };
  console.log("\nШаг revoice: бесплатно (озвучка Gemini и Claude — центы); новых изображений и клипов — ноль.");
} else {
  plan = await printPlan(step);
}
try {
  const armed = await duel.armDuelLimits(plan, step === "revoice" ? 0.01 : confirm);
  for (const l of armed.lines) console.log(l);
} catch (err) {
  console.error(`\n${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}
console.log("");
const log = (s: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${s}`);
const d =
  step === "storyboard"
    ? await duel.duelStoryboard({ takes, duelId: opt("duel"), acceptPaused: flag("accept-paused"), log })
    : step === "fix"
      ? await duel.duelFix({ duelId: fixDuel!.id, acceptPaused: flag("accept-paused"), log })
      : step === "revoice"
        ? await duel.duelRevoice({ duelId: opt("duel"), log })
      : await duel.duelVideo({ duelId: opt("duel"), acceptPaused: flag("accept-paused"), log });
const { ledgerSummary } = await import("../server/waveSpeed.ts");
const after = await ledgerSummary();
console.log(`\nДуэль ${d.id}. Журнал WaveSpeed теперь: $${after.heldUsd.toFixed(4)}.`);
for (const n of d.notes) console.log(`Остановка: ${n}`);
if (d.storyboardSheet) console.log(`Раскадровки рядом: ${d.storyboardSheet}`);
if (d.sideBySide) console.log(`Видео рядом: ${d.sideBySide}`);
console.log(`Отчёт: ${duel.duelDir(d.id)}/report.md`);
process.exit(0);
```
