import "./legacyStudioMode.js";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { THINKING_MODEL, setThinkingClientForTests } from "./llm";
import { judgeTakes } from "./geminiPipeline";
import type { SceneItem } from "./types";

// The judge sees stills 0.7 s apart and called smooth live takes "jerky";
// two paid redos failed the same way. ffmpeg measures every frame: a jerk it
// does not see is not a defect. Lost props or faces still fail the take.
const dir = mkdtempSync(path.join(tmpdir(), "judge-"));
const still = path.join(dir, "f.png");
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:s=64x96", "-frames:v", "1", still]);
const frames = [0, 0.7, 1.4, 2.1].map((atSec) => ({ path: still, atSec }));

function verdictJson(take: Record<string, unknown>) {
  const text = JSON.stringify({
    takes: [{ take: 1, usable: false, score: 6, bodyOk: true, handsOk: true, facesOk: true, speakerOk: true, identityOk: true, styleOk: true, smoothOk: true, defects: "3,6–4,6 с: торс смещается скачком", ...take }],
    bestTake: 1,
    segmentStartSec: 0,
    notes: "единственный дубль",
    fixEn: "",
  });
  const msg = { model: THINKING_MODEL, content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 100, output_tokens: 100 } };
  const calls: Array<Record<string, unknown>> = [];
  return {
    calls,
    client: { beta: { messages: { create: async (p: Record<string, unknown>) => (calls.push(p), msg), stream: (p: Record<string, unknown>) => ({ finalMessage: async () => (calls.push(p), msg) }) } } },
  };
}

const scene = { characterId: "P10", visibleIds: ["P10"], action: "Anvar talks", ruNarration: "" } as unknown as SceneItem;

test("a jerk the frame meter disproves does not fail a take; a lost prop still does; the judge is told the measurement", async () => {
  const key = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = key || "test-placeholder";
  try {
    const smooth = verdictJson({ smoothOk: false });
    setThinkingClientForTests(smooth.client as never);
    const j = await judgeTakes({ scene, takes: [{ take: 1, durationSec: 8, frames, meterNote: "движение ровное на всех кадрах", meterSmooth: true }], onScreenSeconds: 6, wholeClip: false, look: "2d" });
    assert.equal(j!.verdicts[0].usable, true, "the meter overrules a jerk seen between stills");
    assert.equal(j!.report.passed, true);
    assert.match(JSON.stringify(smooth.calls[0]), /Замер ffmpeg по всем кадрам/);

    const realJump = verdictJson({ smoothOk: false });
    setThinkingClientForTests(realJump.client as never);
    const k = await judgeTakes({ scene, takes: [{ take: 1, durationSec: 8, frames, meterNote: "есть резкий переход около 3,9 с", meterSmooth: false }], onScreenSeconds: 6, wholeClip: false, look: "2d" });
    assert.equal(k!.verdicts[0].usable, false, "a measured jump stays a defect");

    const lostProp = verdictJson({ smoothOk: false, handsOk: false });
    setThinkingClientForTests(lostProp.client as never);
    const l = await judgeTakes({ scene, takes: [{ take: 1, durationSec: 8, frames, meterNote: "движение ровное на всех кадрах", meterSmooth: true }], onScreenSeconds: 6, wholeClip: false, look: "2d" });
    assert.equal(l!.verdicts[0].usable, false, "a lost prop is the judge's call");

    // every check passed, the judge only found a gesture under-played: usable, noted
    const weak = verdictJson({ defects: "6,9–8,0 с: жест к телевизору едва различим" });
    setThinkingClientForTests(weak.client as never);
    const w = await judgeTakes({ scene, takes: [{ take: 1, durationSec: 8, frames }], onScreenSeconds: 6, wholeClip: false, look: "2d" });
    assert.equal(w!.verdicts[0].usable, true, "an under-played gesture is not a paid redo");
    assert.match(w!.verdicts[0].defects, /едва различим/);
  } finally {
    setThinkingClientForTests(null);
    if (key === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = key;
  }
});

test("a redo the money left cannot pay for is not started: the take is kept for the owner", async () => {
  const { takeCostFromNote, canAffordRedo } = await import("./orderStore");
  assert.equal(takeCostFromNote("WaveSpeed · резерв $0.155000"), 0.155);
  assert.equal(takeCostFromNote(undefined), 0);
  assert.equal(canAffordRedo(0.155, 0.04), false, "live: $0.04 left, the take was thrown away and the redo refused");
  assert.equal(canAffordRedo(0.155, 0.2), true);
  assert.equal(canAffordRedo(0.155, undefined), true, "no limit set");
});
