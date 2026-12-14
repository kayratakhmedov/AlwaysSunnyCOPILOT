// Owner's brief 2026-12-14: the costly steps are off unless switched on.
import test from "node:test";
import assert from "node:assert/strict";
for (const k of ["STUDIO_AI_JUDGES", "STUDIO_END_FRAMES", "STUDIO_WRITERS_ROOM", "STUDIO_AUTO_RETAKES", "STUDIO_PREVIS", "STUDIO_GEMINI_WATCH", "CLAUDE_THINKING_EFFORT", "WAVESPEED_TAKES", "STUDIO_LANGS"]) delete process.env[k];
const mode = await import("./studioMode.js");
const { effortForRole } = await import("./llm.js");
const { needsEndFrame } = await import("./visualStyle.js");
const { takesFor } = await import("./orderStore.js");
const { inspectStoryboard } = await import("./geminiPipeline.js");
const { previsEnabled } = await import("./previs.js").catch(() => ({ previsEnabled: undefined }));

test("judges, end frames, critic rounds, retakes, previs and Gemini watch are off by default", async () => {
  assert.equal(mode.aiJudgesOn(), false);
  assert.equal(mode.endFramesOn(), false);
  assert.equal(mode.writersRoomFull(), false);
  assert.equal(mode.autoRetakesOn(), false);
  assert.equal(mode.previsOn(), false);
  assert.equal(mode.geminiWatchOn(), false);
  assert.deepEqual(mode.studioLangs(), ["ru"]);
  assert.equal(effortForRole("script"), "low");
  process.env.STUDIO_ANTHROPIC_API_KEY = "x";
  try {
    assert.equal(await inspectStoryboard({ scenes: [], coreMessage: "" }), undefined, "no paid storyboard judge");
  } finally { delete process.env.STUDIO_ANTHROPIC_API_KEY; }
  if (typeof previsEnabled === "function") assert.equal(await previsEnabled(), false);
});

test("every clip starts from one frame and has one take", () => {
  const scene = { shotPlan: { recommendedWanMode: "wan_first_last", observableAction: "she talks" } } as never;
  assert.equal(needsEndFrame(scene), false);
  assert.equal(takesFor(scene, {}), 1);
  process.env.STUDIO_END_FRAMES = "on";
  try { assert.equal(needsEndFrame(scene), true); } finally { delete process.env.STUDIO_END_FRAMES; }
});
