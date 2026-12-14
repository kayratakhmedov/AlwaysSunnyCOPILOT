// Owner's updated TZ of 2026-12-14 ("под реальные возможности моделей"):
// style refs per shot type, Wan anchor and compact negative, MAGI-2 sees only
// the start frame, dynamics rules, the mandatory hook badge, and no dead stop
// at checkpoint 1 (one automatic writer fix, live check, owner override). Free.
import test from "node:test";
import assert from "node:assert/strict";
import type { SceneItem, VideoOrder } from "./types.js";
import {
  toHybridScenes, hybridIssues, hybridMetaOf, hybridWriterPrompt, applyHybridPatch, hybridPatchChanges, type HybridBoard,
} from "./hybridScript.js";
import {
  hybridBlockingIssues, hybridBrollPrompt, hybridCheckpointVerdict, hybridFixInstruction, hybridFramePrompt, hybridStyleSheet,
  hybridTalkPrompt, runHybridOrder, HYBRID_BROLL_NEGATIVE, WAN_STYLE_ANCHOR_EN, type HybridCtx,
} from "./hybridPipeline.js";
import { hookBadgeLook } from "./hybridRender.js";
import { HYBRID_BOARD } from "./fixtures/hybridBoard.js";

const meta = () => hybridMetaOf(HYBRID_BOARD);
const scenes = () => toHybridScenes(HYBRID_BOARD);
const patch = (list: SceneItem[], i: number, h: Partial<NonNullable<SceneItem["hybrid"]>>) =>
  list.map((s, k) => (k === i ? { ...s, hybrid: { ...s.hybrid!, ...h } } : s));
const broll = () => scenes().findIndex((s) => s.hybrid!.shotMode === "broll_motion");
const talk = () => scenes().findIndex((s) => s.hybrid!.shotMode === "talking_closeup");

test("Wan gets the 2D style anchor and the compact negative; MAGI-2 a single-image prompt", () => {
  const s = scenes()[broll()];
  assert.ok(hybridBrollPrompt(s).startsWith(s.hybrid!.motionPromptEn.trim()));
  assert.ok(hybridBrollPrompt(s).endsWith(WAN_STYLE_ANCHOR_EN));
  assert.match(WAN_STYLE_ANCHOR_EN, /2D ink-line illustration style and flat cel-shaded colors/);
  assert.equal(HYBRID_BROLL_NEGATIVE, "photorealistic, 3D render, CGI, live action, blurry, distorted hands");
  const tp = hybridTalkPrompt(scenes()[talk()]);
  assert.match(tp, /@Image1/);
  assert.doesNotMatch(tp, /@Image[2-9]|sheet/);
  assert.match(tp, /audio reference/);
});

test("every start frame follows the style sheet; papers and signs carry no readable words", () => {
  for (const s of scenes()) {
    const p = hybridFramePrompt(s);
    assert.match(p, /style reference/);
    assert.match(p, /no readable words or numbers/);
  }
  assert.match(hybridFramePrompt(scenes()[talk()]), /portrait reference/);
  const bazaar = { ...scenes()[0], hybrid: { ...scenes()[0].hybrid!, location: "Chorsu bazaar", visualPromptEn: "a market stall" } };
  assert.equal(hybridStyleSheet(bazaar), "bazaar");
  assert.equal(hybridStyleSheet(scenes()[talk()]), "courtyard");
});

test("b-roll dynamics: unsafe camera, finger work and readable text block; empty still life and missing depth advise", () => {
  const i = broll();
  const block = (h: Partial<NonNullable<SceneItem["hybrid"]>>) => hybridBlockingIssues(hybridIssues(patch(scenes(), i, h), meta()));
  const base = scenes()[i].hybrid!.motionPromptEn;
  assert.match(block({ motionPromptEn: `The camera orbits 360 degrees around the table. ${base}` }).join(" "), /опасная камера/);
  assert.match(block({ motionPromptEn: `A whip-pan to the door. ${base}` }).join(" "), /опасная камера/);
  assert.match(block({ motionPromptEn: `A hand is counting the banknotes on the counter. ${base}` }).join(" "), /мелкая моторика/);
  assert.match(block({ motionPromptEn: `A stamp mark appears on the contract. ${base}` }).join(" "), /мелкая моторика/);
  assert.match(block({ visualPromptEn: `${scenes()[i].hybrid!.visualPromptEn}, a sign that reads "Кредит"` }).join(" "), /читаемый текст/);
  assert.deepEqual(block({ motionPromptEn: `A ceiling fan turns slowly overhead. ${base}` }), [], "objects may turn; the camera may not spin");
  const advice = hybridIssues(patch(scenes(), i, { visualPromptEn: "a table with a teapot", motionPromptEn: base.replace(/Slow push-in toward/, "Light moves over") }), meta());
  assert.ok(advice.some((t) => /без человека/.test(t)));
  assert.ok(advice.some((t) => /без глубины/.test(t)));
  assert.ok(advice.some((t) => /нет движения камеры/.test(t)));
  assert.deepEqual(hybridBlockingIssues(advice), [], "these are advice");
});

test("talking acting: small finger gestures at the face are advice, not a stop", () => {
  const i = talk();
  const issues = hybridIssues(patch(scenes(), i, { motionPromptEn: `She taps a finger on her chin while thinking. ${scenes()[i].hybrid!.motionPromptEn}` }), meta());
  assert.ok(issues.some((t) => /жест пальцами у лица/.test(t)));
  assert.deepEqual(hybridBlockingIssues(issues), []);
});

test("the writer is told the model limits", () => {
  const p = hybridWriterPrompt({ topic: "t", theses: [], coreMessage: "", verifiedFacts: [] } as never);
  for (const re of [/передний план/, /orbit, 360, whip-pan/, /не считать купюры/, /брови, прищур/, /без читаемых слов/, /плашка-хук обязательна/]) assert.match(p, re);
});

test("scene 1 must carry a 2–4 word hook badge; the render shows it bigger", () => {
  assert.equal(scenes()[0].hybrid!.badgeText, "Свадьба в кредит");
  for (const bad of ["", "Кредит", "Свадьба в кредит на пять лет"])
    assert.match(hybridBlockingIssues(hybridIssues(patch(scenes(), 0, { badgeText: bad }), meta())).join(" "), /плашка-хук/, bad || "(empty)");
  assert.deepEqual(hybridBlockingIssues(hybridIssues(patch(scenes(), 0, { badgeText: "Ничья = чемпион?" }), meta())), []);
  assert.ok(hookBadgeLook("Свадьба в кредит").size > 64);
  assert.ok(hookBadgeLook("Свадьба в кредит на годы").size < hookBadgeLook("Ничья?").size, "longer hooks shrink to fit 1080 px");
});

test("checkpoint 1 verdict: override only after the owner's own edit, never over hard blocks", () => {
  const soft = hybridIssues(patch(scenes(), 0, { badgeText: "" }), meta());
  assert.equal(hybridCheckpointVerdict(soft, 0).overridable, false, "no own edit yet");
  assert.equal(hybridCheckpointVerdict(soft, 1).overridable, true);
  const hard = hybridIssues(patch(scenes(), 1, { visualPromptEn: "двор и стулья" }), meta());
  const v = hybridCheckpointVerdict(hard, 3);
  assert.equal(v.overridable, false);
  assert.match(v.hard.join(" "), /по-английски/);
  assert.deepEqual(hybridCheckpointVerdict(hybridIssues(scenes(), meta()), 0).blocking, []);
});

test("owner patch: the same pure code saves and checks a draft", () => {
  const s = scenes()[0];
  assert.equal(hybridPatchChanges(s, { badgeText: s.hybrid!.badgeText }), false);
  const n = applyHybridPatch(s, { badgeText: "  Ничья = чемпион? ", motionPromptEn: "Slow push-in toward the hall." });
  assert.equal(n.hybrid!.badgeText, "Ничья = чемпион?");
  assert.equal(n.hybrid!.motionPromptEn, "Slow push-in toward the hall.");
  assert.equal(s.hybrid!.badgeText, "Свадьба в кредит", "the source scene is untouched");
  assert.equal(hybridPatchChanges(s, { speechRu: "Новая реплика героя." }), true);
});

/** A board whose scene 1 lost its hook badge and scene 3 spins the camera. */
const brokenBoard = (): HybridBoard => ({
  ...HYBRID_BOARD,
  scenes: HYBRID_BOARD.scenes.map((b, i) => (i === 0 ? { ...b, badgeText: "" } : i === 2 ? { ...b, motionPromptEn: `The camera orbits around the tables. ${b.motionPromptEn}` } : b)),
});

function writerCtx(answers: HybridBoard[]) {
  let order = { id: "t", productionFormat: "hybrid", scenes: [], narrativeMode: "auto", topic: "t", theses: [], coreMessage: "", verifiedFacts: [] } as unknown as VideoOrder;
  const calls: Array<string | undefined> = [];
  const logs: string[] = [];
  const ctx = {
    get: () => order,
    update: (p: Partial<VideoOrder>) => { order = { ...order, ...p }; },
    log: (m: string) => logs.push(m),
    addThinking: () => undefined,
    libraryDir: "sound/library",
    writeBoard: async (_o: unknown, rev?: { instruction: string }) => {
      calls.push(rev?.instruction);
      const board = answers[Math.min(calls.length - 1, answers.length - 1)];
      return { board, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, usd: 0.08 }, model: "writer" };
    },
  } as unknown as HybridCtx;
  return { ctx, calls, logs, get: () => order };
}

test("blocking notes after the writer's pass trigger exactly one automatic fix pass with those notes", async () => {
  const w = writerCtx([brokenBoard(), HYBRID_BOARD]);
  assert.equal(await runHybridOrder(w.ctx), "script_ready");
  assert.equal(w.calls.length, 2, "one automatic retry");
  assert.equal(w.calls[0], undefined);
  assert.match(w.calls[1]!, /ТОЛЬКО поля/);
  assert.match(w.calls[1]!, /плашка-хук/);
  assert.match(w.calls[1]!, /опасная камера/);
  assert.equal(w.get().hybridMeta?.writerPasses, 2);
  assert.equal(w.get().errorMessage, undefined, "the fixed plan reaches the owner without a stop");
});

test("a clean first pass costs no retry; a fix that does not help stops after one retry", async () => {
  const ok = writerCtx([HYBRID_BOARD]);
  await runHybridOrder(ok.ctx);
  assert.equal(ok.calls.length, 1);
  assert.equal(ok.get().hybridMeta?.writerPasses, 1);
  const stuck = writerCtx([brokenBoard(), brokenBoard(), HYBRID_BOARD]);
  await runHybridOrder(stuck.ctx);
  assert.equal(stuck.calls.length, 2, "never a third pass");
  assert.match(String(stuck.get().errorMessage), /плашка-хук/, "what remains is shown to the owner");
  assert.match(hybridFixInstruction(["a", "b"]), /1\. a\n2\. b/);
});
