// Owner's addendum of 2026-12-14: delivery modes, anti-slop, Uzbek setting,
// dense MAGI blocks, fast b-roll cuts, location sound. All free, no network.
import test from "node:test";
import assert from "node:assert/strict";
import type { SceneItem } from "./types.js";
import {
  toHybridScenes, hybridIssues, narrativeIssues, hybridMetaOf, hybridWriterPrompt, type HybridBoard,
} from "./hybridScript.js";
import { hybridBlockingIssues, hybridFramePrompt, UZ_SETTING_EN } from "./hybridPipeline.js";
import { planBrollPieces, hybridFfmpegArgs, planHybridSlots } from "./hybridRender.js";
import { HYBRID_BOARD } from "./fixtures/hybridBoard.js";

const meta = (b: HybridBoard = HYBRID_BOARD) => hybridMetaOf(b);
const withLine = (scenes: SceneItem[], i: number, line: string) =>
  scenes.map((s, k) => (k === i ? { ...s, ruNarration: line, ruSubtitle: line } : s));

test("the reference board passes in its own delivery (debate) and names it", () => {
  const scenes = toHybridScenes(HYBRID_BOARD);
  assert.equal(meta().narrativeMode, "debate");
  assert.deepEqual(hybridIssues(scenes, meta()), []);
});

test("neuro-slop templates and textbook question–answer pairs stop approval", () => {
  const scenes = toHybridScenes(HYBRID_BOARD);
  for (const line of [
    "А вы знали, что свадьба в долг длится пять лет?",
    "Давайте разберёмся, откуда берутся эти долги.",
    "Это не просто праздник, это кредит на пять лет вперёд.",
    "В современном мире свадьбы стоят всё дороже и дороже.",
  ]) {
    const issues = hybridIssues(withLine(scenes, 4, line), meta());
    assert.ok(hybridBlockingIssues(issues).some((t) => /нейрослопа/.test(t)), line);
  }
  let qa = withLine(scenes, 4, "Пять лет — это сколько платежей?");
  qa = withLine(qa, 5, "Шестьдесят.");
  assert.ok(hybridBlockingIssues(hybridIssues(qa, meta())).some((t) => /учебниковый/.test(t)));
  // A real question answered with a thought is speech, not a textbook.
  let live = withLine(scenes, 4, "И сколько это в месяц?");
  live = withLine(live, 5, "Половина зарплаты, и так шестьдесят раз подряд без выходных.");
  assert.ok(!hybridIssues(live, meta()).some((t) => /учебниковый/.test(t)));
});

test("present-day scenes look like Uzbekistan: American bank stock is stopped, a foreign example is allowed", () => {
  const scenes = toHybridScenes(HYBRID_BOARD);
  const us = scenes.map((s, k) => (k === 1 ? { ...s, hybrid: { ...s.hybrid!, visualPromptEn: "a marble bank hall with teller bars and a stack of US dollars" } } : s));
  assert.ok(hybridBlockingIssues(hybridIssues(us, meta())).some((t) => /чужая среда/.test(t)));
  const abroad = withLine(us, 1, "В Америке свадьбу тоже берут в кредит, но в долларах и на год.");
  assert.ok(!hybridIssues(abroad, meta()).some((t) => /чужая среда/.test(t)));
  assert.ok(hybridFramePrompt(scenes[1]).includes(UZ_SETTING_EN));
  assert.ok(!hybridFramePrompt(abroad[1]).includes(UZ_SETTING_EN), "the foreign example keeps its own setting");
});

test("MAGI-2 gets only dense 4–7 s blocks; a short line on a talking shot is stopped", () => {
  const scenes = toHybridScenes(HYBRID_BOARD);
  const short = withLine(scenes, 0, "Двести гостей!");
  assert.ok(hybridBlockingIssues(hybridIssues(short, meta())).some((t) => /говорящий план MAGI-2/.test(t)));
  const shortBroll = withLine(scenes, 1, "Банк рад.");
  assert.ok(!hybridIssues(shortBroll, meta()).some((t) => /MAGI-2/.test(t)), "short lines live on b-roll");
});

test("delivery modes: a storyteller needs one narrator, a debate needs both voices and turns", () => {
  const scenes = toHybridScenes(HYBRID_BOARD);
  assert.match(narrativeIssues(scenes, "storyteller").join(), /один рассказчик ведёт/);
  const narrated = scenes.map((s, i) => (i < 2 ? s : { ...s, hybrid: { ...s.hybrid!, speakerId: "MADINA" as const } }));
  assert.deepEqual(narrativeIssues(narrated, "storyteller"), []);
  assert.match(narrativeIssues(narrated, "debate").join(), /Живой спор/);
  assert.deepEqual(narrativeIssues(scenes, "debate"), []);
  // The order's explicit choice wins over the writer's word; "auto" keeps the writer's.
  assert.equal(hybridMetaOf({ ...HYBRID_BOARD, narrativeMode: "debate" }, "storyteller").narrativeMode, "storyteller");
  assert.equal(hybridMetaOf({ ...HYBRID_BOARD, narrativeMode: "debate" }, "auto").narrativeMode, "debate");
  const order = { topic: "t", theses: "", verifiedFacts: [] };
  assert.match(hybridWriterPrompt({ ...order, narrativeMode: "auto" }), /СТОРИТЕЛЛЕР[\s\S]*ЖИВОЙ СПОР/);
  assert.doesNotMatch(hybridWriterPrompt({ ...order, narrativeMode: "storyteller" }), /ЖИВОЙ СПОР/);
});

test("sound: every place gets its room tone; no swish by default, at most two when switched on, never on the first beat", () => {
  const board: HybridBoard = {
    ...HYBRID_BOARD,
    scenes: HYBRID_BOARD.scenes.map((b, i) => ({ ...b, sfx: ["whoosh"], ambience: i === 2 ? undefined : b.ambience, location: i === 2 ? "chaikhana" : b.location })),
  };
  const swishOf = (list: SceneItem[]) => list.map((s, i) => (s.hybrid!.sfx?.includes("whoosh") ? i : -1)).filter((i) => i >= 0);
  const scenes = toHybridScenes(board);
  assert.deepEqual(swishOf(scenes), [], "clean hard cuts by default");
  assert.equal(scenes[2].hybrid!.ambience, "chaikhana");
  const prev = process.env.STUDIO_HYBRID_WHOOSH;
  process.env.STUDIO_HYBRID_WHOOSH = "on";
  try {
    const on = swishOf(toHybridScenes(board));
    assert.equal(on.length, 2);
    assert.ok(!on.includes(0));
  } finally {
    if (prev === undefined) delete process.env.STUDIO_HYBRID_WHOOSH; else process.env.STUDIO_HYBRID_WHOOSH = prev;
  }
});

test("b-roll plays its clip whole by default (no internal jump cuts, no punch-in); the optional split cuts in word pauses", () => {
  const [slot] = planHybridSlots([{ clipSec: 8, audioSec: 6.6 }]).slots;
  const pieces = planBrollPieces(slot, 8);
  assert.ok(pieces.length >= 2 && pieces.every((p) => p.dur >= 1.5 && p.dur <= 4));
  assert.ok(Math.abs(pieces.reduce((a, p) => a + p.dur, 0) - slot.slotSec) < 0.01, "no silence added, no time lost");
  assert.ok(pieces[1].from > pieces[0].to, "the second fragment is a later moment of the clip");
  assert.ok(pieces.every((p) => !p.punch), "no artificial zoom inside one picture");
  const words = [{ w: "раз", t0: 0, t1: 1.2 }, { w: "два", t0: 1.3, t1: 3.0 }, { w: "три", t0: 3.4, t1: 6.6 }];
  const snapped = planBrollPieces(slot, 8, words);
  assert.ok(snapped.some((p) => Math.abs(p.at - 3.2) < 0.01), `cut in the pause at 3.2 s: ${snapped.map((p) => p.at)}`);
  const [short] = planHybridSlots([{ clipSec: 5, audioSec: 3.2 }]).slots;
  assert.equal(planBrollPieces(short, 5).length, 1);
  const args = (mode: "talking_closeup" | "broll_motion") => hybridFfmpegArgs({
    scenes: [{ mode, clipPath: "a.mp4", clipSec: 8, voicePath: "a.wav", audioSec: 6.6, text: "раз два три", location: "street", sfx: [] }],
    slots: [slot], assPath: "c.ass", badgeFiles: [undefined], libraryDir: "sound/library", outPath: "o.mp4",
  }).join(" ");
  assert.doesNotMatch(args("broll_motion"), /:v\]split=|scale=1242/, "default: one continuous clip per scene");
  const prev = process.env.STUDIO_BROLL_SPLIT;
  process.env.STUDIO_BROLL_SPLIT = "on";
  try {
    assert.match(args("broll_motion"), /:v\]split=2/);
    assert.doesNotMatch(args("broll_motion"), /scale=1242/);
    assert.doesNotMatch(args("talking_closeup"), /:v\]split=/);
  } finally {
    if (prev === undefined) delete process.env.STUDIO_BROLL_SPLIT; else process.env.STUDIO_BROLL_SPLIT = prev;
  }
});
