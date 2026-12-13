/**
 * The studio fixes its own findings before the owner sees a script (live pilot
 * 2026-12-13: one writer pass left 20 rule breaks and footnote-style lines).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { editorialIssues, hedgeIssues, toEditorialScenes } from "./editorialCut.js";
import { planBBoard, PLAN_B_FACT, PLAN_B_ROWS, type PlanBRow } from "./fixtures/planBBoard.js";
import { EDITORIAL_FIX_ROUNDS, VOICE_PACE_FIX_ROUNDS, voicePaceInstruction, writeCheckedBoard } from "./orderStore.js";
import type { SceneItem, VideoOrder } from "./types.js";

const order = { id: "o1", createdAt: "2026-12-13", topic: "Свадьба", theses: "", coreMessage: "", verifiedFacts: [PLAN_B_FACT],
  durationMode: "standard", lengthMode: "short", productionFormat: "illustrated", scenes: [] } as unknown as VideoOrder;

const boardOf = (rows: PlanBRow[]) => {
  const b = planBBoard(rows);
  return { scenes: toEditorialScenes(b as never), titleRu: b.titleRu, titleUz: b.titleUz,
    logline: { conflictRu: b.conflictRu, payoffRu: b.payoffRu, subjectEn: b.subjectEn, titlesRu: b.titlesRu, titlesUz: b.titlesUz },
    model: "test", usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, usd: 0.01 } };
};
// A held picture of 6 s in the explanation: a finding the writer can fix.
const broken = PLAN_B_ROWS.map((r, i) => (i === 3 ? [r[0], r[1], r[2], 6, r[4], r[5]] : r)) as PlanBRow[];

test("findings go back to the writer; the fixed board is kept and every call is paid", async () => {
  const asked: string[] = [];
  const queue = [boardOf(broken), boardOf(PLAN_B_ROWS)];
  const { board, spent } = await writeCheckedBoard(order, undefined, (async (_o: unknown, rev?: { instruction: string }) => {
    if (rev) asked.push(rev.instruction);
    return queue.shift()!;
  }) as never);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /Проверки студии нашли замечания/);
  assert.equal(board.scenes[3].targetSeconds, 3);
  assert.equal(spent.length, 1, "the replaced board is paid too");
});

test("the writer gets at most the set number of rounds and the board with the fewest findings wins", async () => {
  let calls = 0;
  const worse = PLAN_B_ROWS.map((r, i) => (i === 3 || i === 6 ? [r[0], r[1], r[2], 6, r[4], r[5]] : r)) as PlanBRow[];
  const { board, spent } = await writeCheckedBoard(order, undefined, (async () => (++calls === 1 ? boardOf(broken) : boardOf(worse))) as never);
  assert.equal(calls, 1 + EDITORIAL_FIX_ROUNDS);
  assert.equal(board.scenes[6].targetSeconds, 3, "the first, better board is kept");
  assert.equal(spent.length, EDITORIAL_FIX_ROUNDS);
});

test("a fact-desk caveat spoken by a hero is caught in RU and UZ; a plain line is not", () => {
  const rows = (ru: string, uz: string) => PLAN_B_ROWS.map((r, i) => (i === 5 ? [r[0], r[1], r[2], r[3], ru, uz, r[6]] : r)) as PlanBRow[];
  const scenes = (ru: string, uz: string) => toEditorialScenes(planBBoard(rows(ru, uz)) as never);
  assert.equal(hedgeIssues(scenes("По одной публикации — двадцать пять процентов. Не регулятор.", "Foiz yigirma besh.")).length, 1);
  assert.equal(hedgeIssues(scenes("Двадцать пять процентов годовых.", "Bitta maqolada yozilgan — yigirma besh foiz.")).length, 1);
  assert.equal(hedgeIssues(scenes("Местные СМИ писали — лимит не соблюдали.", "Limitga amal qilishmagan.")).length, 1);
  assert.deepEqual(hedgeIssues(toEditorialScenes(planBBoard() as never)), []);
});

test("a figure written with the source's minus sign (25−26%) matches the fact whatever dash the writer used", () => {
  const fact = "ФАКТ: Банки в среднем предлагают кредиты под 25−26% годовых сроком до пяти лет.";
  const k = PLAN_B_ROWS.findIndex((r) => r[0] === "fact");
  for (const figure of ["25−26%", "25–26%", "25-26%"]) {
    const rows = PLAN_B_ROWS.map((r, i) => (i === k ? [r[0], r[1], r[2], r[3], r[4], r[5], { fact: 1, figure }] : r)) as PlanBRow[];
    const scenes = toEditorialScenes(planBBoard(rows) as never);
    const issues = editorialIssues({ ...order, verifiedFacts: [fact] }, scenes);
    assert.ok(!issues.some((m) => m.includes("экранное число")), `${figure}: ${issues.join(" | ")}`);
  }
});

test("fact desk off (default): no ФАКТ line is demanded, a figure is not held to a source; on brings the rules back", async (t) => {
  const { factCheckOn, thesesAsNotes } = await import("./factMode.js");
  delete process.env.STUDIO_FACTCHECK;
  assert.equal(factCheckOn(), false);
  assert.deepEqual(thesesAsNotes("Свадьбы на сотни гостей; семьи берут кредиты"), ["ТЕЗИС: Свадьбы на сотни гостей", "ТЕЗИС: семьи берут кредиты"]);
  assert.match(thesesAsNotes("")[0], /^ТЕЗИС:/);
  const rows = PLAN_B_ROWS.map((r) => (r[6] && "fact" in (r[6] as object) ? [...r.slice(0, 6), { fact: 0, figure: "" }] : r)) as PlanBRow[];
  const scenes = toEditorialScenes(planBBoard(rows) as never);
  const off = { ...order, verifiedFacts: thesesAsNotes("Свадьбы на сотни гостей") };
  assert.ok(!editorialIssues(off, scenes).some((m) => /факт/i.test(m)), editorialIssues(off, scenes).join(" | "));
  process.env.STUDIO_FACTCHECK = "on";
  t.after(() => { delete process.env.STUDIO_FACTCHECK; });
  assert.ok(editorialIssues(off, scenes).some((m) => /факт/i.test(m)));
});

test("a voice that stretches a view goes back to the writer with plans and measured seconds", () => {
  const text = voicePaceInstruction([{ index: 13, actualRuSeconds: 4.21, actualUzSeconds: 4.6 }, { index: 16, actualRuSeconds: 3.9, actualUzSeconds: 4.02 }]);
  assert.match(text, /план 14 \(RU 4\.2 с, UZ 4\.6 с\)/);
  assert.match(text, /план 17/);
  assert.match(text, /2,8 с/);
  assert.match(text, /Остальные планы не меняй/);
  // The studio tries itself, but only a bounded number of times before the owner.
  assert.ok(VOICE_PACE_FIX_ROUNDS >= 1 && VOICE_PACE_FIX_ROUNDS <= 2);
});

test("the post-voice stop is preceded by the studio's own rewrite", async () => {
  const src = await (await import("node:fs/promises")).readFile(new URL("./orderStore.ts", import.meta.url), "utf8");
  const auto = src.indexOf("voicePaceInstruction(over)");
  const stop = src.indexOf('"Сократите реплики, которые растянули монтаж."');
  assert.ok(auto > 0 && stop > auto, "auto-shortening must run before the owner stop");
});

test("the job cap is checked before the first paid picture, like the money", async () => {
  const { callsShortfall } = await import("./waveSpeed.js");
  // Pilot 2026-12-13: cap 4, episode 20 pictures — stop before buying any.
  assert.deepEqual(callsShortfall({ needCalls: 20, doneByOrder: 0, leftCalls: 4 }), { needCalls: 20, leftCalls: 4 });
  // A resumed order counts the pictures it already has.
  assert.equal(callsShortfall({ needCalls: 20, doneByOrder: 4, leftCalls: 16 }), undefined);
  const src = await (await import("node:fs/promises")).readFile(new URL("./orderStore.ts", import.meta.url), "utf8");
  const check = src.indexOf("callsShortfall({ needCalls: paidIllustrations");
  const buy = src.indexOf("const visualStatus = await generateOrderVisuals(id, current, spaceService)");
  assert.ok(check > 0 && buy > check, "job-cap check must run before visuals are bought");
});

test("paid art is keyed by what it depicts, not by the studio's prompt wording", async () => {
  const { artContentKey } = await import("./orderStore.js");
  const scene = { visualDirection: "a wedding hall with rows of chairs", editorialPanel: { beat: "hook", cut: "hold", focusX: 0.5, focusY: 0.5, detailEn: "a stack of chairs" } } as never as SceneItem;
  const k = artContentKey(scene, "main", "m");
  assert.equal(artContentKey(scene, "main", "m"), k);
  assert.notEqual(artContentKey({ ...scene, visualDirection: "a bank office" }, "main", "m"), k, "new subject, new picture");
  assert.notEqual(artContentKey({ ...scene, visualAssets: { startRejectNote: "fewer chairs", startAttempts: 1 } } as SceneItem, "main", "m"), k, "owner correction, new picture");
  assert.notEqual(artContentKey(scene, "macro", "m"), k);
  // The prompt text (rules, style phrases) is not part of the key.
  const src = await (await import("node:fs/promises")).readFile(new URL("./orderStore.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /JSON\.stringify\(\[prompt, order\.imageModel/);
});

test("heroes are seen: at least 3 reactions and one for every speaking hero", async () => {
  const { reactionIssues } = await import("./editorialCut.js");
  const sc = (cut: string, who: string) => ({ speakerRuId: who, editorialPanel: { cut } }) as never as SceneItem;
  const allHold = Array.from({ length: 12 }, (_, i) => sc("hold", i % 2 ? "P08" : "MADINA"));
  const found = reactionIssues(allHold);
  assert.match(found.join(), /реакций 0, нужно не меньше 3/);
  assert.match(found.join(), /MADINA нет ни одной реакции/);
  const good = allHold.map((s, i) => (i === 3 || i === 6 || i === 11 ? sc("reaction", s.speakerRuId!) : s));
  assert.deepEqual(reactionIssues(good), []);
});
