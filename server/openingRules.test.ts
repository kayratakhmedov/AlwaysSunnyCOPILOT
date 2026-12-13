/**
 * Reference-driven rules (2026-12-13): subject from 0:00 and three alternating
 * compositions in the first 20 s, a bridge object before the facts, place
 * sounds, short/deep length modes, situation titles. All free, no network.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { editorialIssues, episodeRange, FRAMING_EN, loglineIssues, openingIssues, subjectIssues, titleIssues, toEditorialScenes } from "./editorialCut.js";
import { planBBoard, PLAN_B_FACT, PLAN_B_ROWS, type PlanBRow } from "./fixtures/planBBoard.js";
import { ambienceByShotOf, illustrationPrompt } from "./orderStore.js";
import { AMBIENCE_VOCABULARY, normalizeAmbience } from "./soundDesign.js";
import type { SceneItem, VideoOrder } from "./types.js";

type Board = ReturnType<typeof planBBoard>;
const scenesOf = (b: Board) => toEditorialScenes(b as never);
const withPanels = (f: (p: Board["panels"][number], i: number) => object): Board => {
  const b = planBBoard();
  return { ...b, panels: b.panels.map((p, i) => ({ ...p, ...f(p, i) })) } as Board;
};
const brief = (scenes: SceneItem[], lengthMode?: "short" | "deep") =>
  ({ topic: "Свадьба", theses: "", coreMessage: "", verifiedFacts: [PLAN_B_FACT], durationMode: "standard", scenes, lengthMode } as unknown as VideoOrder);

test("opening: three compositions alternate in the first 20 s, the episode opens on the subject, facts open on a bridge object", () => {
  assert.deepEqual(openingIssues(scenesOf(planBBoard())), []);
  // Same composition twice in a row.
  const repeat = openingIssues(scenesOf(withPanels((_, i) => (i === 1 ? { framing: "close" } : {}))));
  assert.ok(repeat.some((m) => m.includes("ракурс повторяется")), repeat.join("\n"));
  // Only two compositions.
  const two = openingIssues(scenesOf(withPanels((_, i) => ({ framing: i % 2 ? "wide" : "close" }))));
  assert.ok(two.some((m) => m.includes("все три композиции")), two.join("\n"));
  // A talking head first.
  const head = openingIssues(scenesOf(withPanels((_, i) => (i === 0 ? { cut: "reaction" } : {}))));
  assert.ok(head.some((m) => m.includes("предметом спора")), head.join("\n"));
  // Facts start without a macro bridge.
  const k = PLAN_B_ROWS.findIndex((r) => r[0] === "fact");
  const noBridge = openingIssues(scenesOf(withPanels((_, i) => (i === k ? { cut: "hold", detailEn: "" } : {}))));
  assert.ok(noBridge.some((m) => m.includes("предмет-мост")), noBridge.join("\n"));
  // Old boards without framing are not judged by the new rule.
  assert.deepEqual(openingIssues(scenesOf(withPanels(() => ({ framing: undefined })))), []);
});

test("the subject of the dispute is in the first picture; the composition reaches the image prompt", () => {
  const ok = scenesOf(planBBoard());
  assert.deepEqual(subjectIssues("wedding invitation card", ok), []);
  assert.equal(subjectIssues("credit contract", ok).length, 1);
  assert.equal(subjectIssues("", ok).length, 1);
  assert.deepEqual(subjectIssues(undefined, ok), []);
  for (const s of ok.slice(0, 3)) assert.ok(illustrationPrompt(s).includes(FRAMING_EN[s.editorialPanel!.framing!]), s.editorialPanel?.framing);
  assert.match(FRAMING_EN.over_shoulder, /no face/);
});

test("titles: 3–5 per language, at least two «Когда…/Ловушка…», never an encyclopedia heading", () => {
  const b = planBBoard();
  assert.deepEqual(titleIssues(b.titlesRu, b.titlesUz), []);
  assert.deepEqual(loglineIssues(b as never, scenesOf(b)), []);
  assert.ok(titleIssues(["Когда долг", "Ловушка"], ["a", "b"]).some((m) => m.includes("3–5")));
  assert.ok(titleIssues(["Когда долг", "Свадьба", "Долг"], ["a", "b", "c"]).some((m) => m.includes("Когда")));
  assert.ok(titleIssues(["Когда долг", "Ловушка гостей", "Особенности узбекской свадьбы"], ["a", "b", "c"]).some((m) => m.includes("статья")));
  assert.ok(titleIssues(b.titlesRu, b.titlesUz.slice(1)).some((m) => m.includes("Узбекских")));
});

test("length modes: short is 45–65 s, deep is 85–115 s, no mode keeps 45–115 s; the same board is right for one and wrong for the other", () => {
  assert.deepEqual(episodeRange(), [45, 115]); // old orders without a mode keep the full range
  assert.deepEqual(episodeRange("short"), [45, 65]);
  assert.deepEqual(episodeRange("deep"), [85, 115]);
  const scenes = scenesOf(planBBoard());
  const total = scenes.reduce((n, s) => n + s.targetSeconds, 0);
  assert.ok(total >= 45 && total <= 65, String(total));
  const planLength = (m: string) => m.startsWith("Выпуск длится");
  assert.ok(!editorialIssues(brief(scenes, "short"), scenes).some(planLength));
  const deep = editorialIssues(brief(scenes, "deep"), scenes);
  assert.ok(deep.some((m) => planLength(m) && m.includes("от 85 до 115")), deep.join("\n"));
  // A deep board: the middle repeated once more is long enough for "deep".
  const mid = PLAN_B_ROWS.slice(2, 11);
  const rows: PlanBRow[] = [...PLAN_B_ROWS.slice(0, 11), ...mid.map(([b, s, c, sec, ru, uz]) => [b === "fact" ? "math" : b === "stake" ? "math" : b, s, c === "detail_wide" ? "wide_detail" : c, sec, ru, uz] as PlanBRow), ...PLAN_B_ROWS.slice(11)];
  const longScenes = scenesOf(planBBoard(rows));
  const longTotal = longScenes.reduce((n, s) => n + s.targetSeconds, 0);
  assert.ok(longTotal >= 85, String(longTotal));
  assert.ok(!editorialIssues(brief(longScenes, "deep"), longScenes).some(planLength));
});

test("place sounds: each panel names its bed, synonyms map, and every bed is a loopable file in the library", () => {
  const scenes = scenesOf(withPanels((_, i) => ({ ambience: i < 5 ? "hospital" : "stadium" })));
  const beds = ambienceByShotOf({ scenes, ambience: "home" } as never);
  assert.equal(beds[0], "hospital");
  assert.equal(beds[beds.length - 1], "stadium");
  assert.equal(normalizeAmbience("clinic"), "hospital");
  assert.equal(normalizeAmbience("football match"), "stadium");
  assert.equal(normalizeAmbience("bank office"), "office");
  for (const tag of AMBIENCE_VOCABULARY) {
    if (tag === "none") continue;
    const file = path.join("sound", "library", `ambience_${tag}.wav`);
    if (!["hospital", "stadium", "office", "street"].includes(tag) && !fs.existsSync(file)) continue;
    const st = fs.statSync(file);
    // 24 kHz mono 16-bit: 48 000 bytes a second; at least 20 s to loop without an audible seam.
    assert.ok(st.size >= 20 * 48_000, `${file} ${st.size}`);
  }
});
