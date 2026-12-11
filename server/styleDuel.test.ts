/**
 * The 2D/3D comparison «Щёлк»: its script follows the studio's shot rules,
 * each paid step plans only its own kind of job, and the hard limit is set
 * from what the shared ledger already holds. No network.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "duel-test-"));
process.env.STUDIO_DATA_DIR = DATA;
const LIMIT_VARS = ["WAVESPEED_BUDGET_USD", "WAVESPEED_MAX_QWEN_CALLS", "WAVESPEED_MAX_VIDEO_CALLS", "WAVESPEED_MAX_AUDIO_CALLS", "WAVESPEED_SFX"];

test("duel script: four short shots, no end frames, the speaker on camera, both languages", async () => {
  const duel = await import("./styleDuel");
  const vs = await import("./visualStyle");
  const { scenes, sceneMaps } = duel.buildDuelScript();
  assert.equal(scenes.length, 4);
  assert.deepEqual(scenes.map((s) => s.shotPlan?.shotSize), ["medium", "medium_closeup", "medium", "medium"], "sizes come from the Russian staging");
  assert.ok(scenes.every((s) => !vs.needsEndFrame(s)), "no shot needs a fixed final pose");
  assert.ok(scenes.every((s) => s.targetSeconds >= 2 && s.targetSeconds <= 5), "2–5 s on screen");
  assert.ok(scenes.every((s) => new Set([s.characterId, ...(s.visibleIds ?? [])]).size <= 2), "at most two people in a shot");
  for (const s of scenes.filter((x) => x.ruNarration)) {
    assert.ok(s.uzNarration.trim(), "every line in both languages");
    assert.equal(s.speechType, "on_screen");
    assert.ok(s.visibleIds?.includes(s.characterId), "the speaker is in the frame");
  }
  assert.equal(scenes[2].ruNarration, "", "the throw is a shot without words");
  assert.equal(sceneMaps.length, 1);
  assert.deepEqual(sceneMaps[0].placements.map((p) => p.characterId).sort(), ["P10", "P12"]);
  assert.equal(sceneMaps[0].ambience, "courtyard");
  // No Cyrillic in what goes to the image and video models.
  for (const s of scenes) assert.doesNotMatch(JSON.stringify(s.shotPlan), /[Ѐ-ӿ]/);
});

test("duel plan: the storyboard step makes no clip, the video step no frame", async () => {
  const duel = await import("./styleDuel");
  const sb = await duel.planDuelStep("storyboard", 3);
  assert.equal(sb.videos.max, 0);
  assert.equal(sb.images.planned >= 14 && sb.images.planned <= 17, true, `${sb.images.planned}`);
  assert.ok(sb.estimateUsd > 0.5 && sb.estimateUsd < 0.8, `${sb.estimateUsd}`);
  const v = await duel.planDuelStep("video", 3);
  assert.equal(v.images.max, 0);
  assert.equal(v.videos.planned, 24, "4 shots × 3 takes × 2 looks");
  // Draft profile (480p): $3.0–3.6 at 768p became ≈ $2.35.
  assert.ok(v.estimateUsd > 2 && v.estimateUsd < 2.6, `${v.estimateUsd}`);
  const one = await duel.planDuelStep("video", 1);
  assert.equal(one.videos.planned, 8);
});

test("duel limit: refuses without a sum or below the estimate; sets held + cap on the shared ledger", async () => {
  const duel = await import("./styleDuel");
  const saved = Object.fromEntries(LIMIT_VARS.map((k) => [k, process.env[k]]));
  try {
    fs.writeFileSync(
      path.join(DATA, "wavespeed-ledger.json"),
      JSON.stringify({
        version: 1,
        budgetMicros: 4_500_000,
        reservations: [
          { key: "a", orderId: "o1", stage: "image", modelId: "google/nano-banana-2.1/edit", amountMicros: 1_000_000, status: "completed", createdAt: "", updatedAt: "" },
          { key: "b", orderId: "o1", stage: "video", modelId: "pruna-ai/p-video-2-pro/reference-to-video", amountMicros: 2_000_000, status: "completed", createdAt: "", updatedAt: "" },
          { key: "c", orderId: "o2", stage: "video", modelId: "pruna-ai/p-video-2-pro/reference-to-video", amountMicros: 9_000_000, status: "rejected", createdAt: "", updatedAt: "" },
        ],
      })
    );
    const plan = await duel.planDuelStep("video", 3);
    await assert.rejects(duel.armDuelLimits(plan, Number.NaN), /Нужен --confirm-usd/);
    await assert.rejects(duel.armDuelLimits(plan, 1), /Ничего не запущено/);
    const armed = await duel.armDuelLimits(plan, 4);
    assert.equal(armed.heldUsd, 3, "a rejected reservation holds nothing");
    assert.equal(process.env.WAVESPEED_BUDGET_USD, "7.0000");
    assert.equal(process.env.WAVESPEED_MAX_VIDEO_CALLS, String(1 + 24), "held jobs + this step's clips");
    assert.equal(process.env.WAVESPEED_MAX_QWEN_CALLS, "1", "no new frame in the video step");
    assert.equal(process.env.WAVESPEED_SFX, "library");
    await assert.rejects(duel.armDuelLimits(plan, 18), /не может быть больше \$20/);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
