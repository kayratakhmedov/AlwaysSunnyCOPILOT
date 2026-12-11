import { test } from "node:test";
import assert from "node:assert/strict";
import { peopleVerdict } from "./geminiPipeline";
import { pictureSfxEnabled, qualityProfile, studioQuality } from "./quality";

test("frame check: who is in the frame is decided by code, not by the model's yes/no", () => {
  // sun_mx7p4i2m: Haiku saw the old man of the scene in a two-shot meant for
  // Anvar alone, called him «допустимо как второй герой сцены», and all three
  // paid takes of the clip failed on him.
  const extra = peopleVerdict(["P01"], ["P01", "P04"], 0);
  assert.deepEqual(extra.extra, ["P04"]);
  assert.match(extra.note, /Лишние в кадре/);
  assert.ok(extra.fixEn.length > 0, "the redraw gets a fix in English");
  const missing = peopleVerdict(["P01", "P04"], ["P01"], 0);
  assert.deepEqual(missing.missing, ["P04"]);
  const stranger = peopleVerdict(["P01"], ["p01"], 1);
  assert.deepEqual(stranger.extra, [], "ids are compared case-insensitively");
  assert.equal(stranger.unknown, 1);
  const silent = peopleVerdict(["P01"], undefined, 0);
  assert.deepEqual([silent.extra, silent.missing, silent.note], [[], [], ""], "no list: the model's own answer stands");
});

test("quality profile: cheapest settings while the studio is in tests", () => {
  assert.equal(studioQuality({}), "draft");
  assert.deepEqual([qualityProfile({}).prunaResolution, qualityProfile({}).takes, pictureSfxEnabled({})], ["480p", 1, false]);
  const std = { STUDIO_QUALITY: "Standard" };
  assert.deepEqual([qualityProfile(std).prunaResolution, qualityProfile(std).takes, pictureSfxEnabled(std)], ["768p", 3, true]);
  assert.equal(pictureSfxEnabled({ ...std, WAVESPEED_SFX: "library" }), false, "an explicit WAVESPEED_SFX wins");
  assert.equal(pictureSfxEnabled({ WAVESPEED_SFX: "picture" }), true);
});

test("the paid clip follows the profile: 480p and its lower price in draft", async () => {
  const { WAVESPEED_VIDEO_MODELS } = await import("./waveSpeed");
  const pruna = WAVESPEED_VIDEO_MODELS["pruna-ai/p-video-2-pro/reference-to-video"];
  const before = process.env.STUDIO_QUALITY;
  try {
    delete process.env.STUDIO_QUALITY;
    const draft = pruna.buildInput({ image: "s.png", durationSec: 5, prompt: "p", seed: 1 });
    assert.equal(draft.resolution, "480p");
    assert.match(pruna.label, /480p/);
    const draftPrice = pruna.pricePerSecondUsd ?? 0;
    process.env.STUDIO_QUALITY = "standard";
    assert.equal(pruna.buildInput({ image: "s.png", durationSec: 5, prompt: "p", seed: 1 }).resolution, "768p");
    assert.ok(draftPrice < (pruna.pricePerSecondUsd ?? 0), "480p is cheaper than 768p");
  } finally {
    if (before === undefined) delete process.env.STUDIO_QUALITY;
    else process.env.STUDIO_QUALITY = before;
  }
});
