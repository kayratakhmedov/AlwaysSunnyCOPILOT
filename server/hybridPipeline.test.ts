import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runHybrid, framePrompt, magiPrompt, wanPrompt, type HybridCtx } from "./hybridPipeline.js";
import { simVisualService, simVoices } from "./simServices.js";
import { modelReadyImage, probeMedia, hasAlpha, pixelFormat, mediaSeconds } from "./media.js";
import { speechSpanOf } from "./speechTrim.js";
import { toScenes, type Board } from "./hybridScript.js";
import type { CastId, Order } from "./types.js";

const board = JSON.parse(await fs.readFile("server/fixtures/board_uz.json", "utf8")) as Board;

function newOrder(): Order {
  return {
    id: "sim_uz", createdAt: "", updatedAt: "", topic: "Toʻy kreditga", theses: [], coreMessage: "", language: "uz", imageModel: "google/nano-banana-2.1/edit",
    status: "generating_script", autoApprove: false, stageMessage: "", progressPercent: 0, scriptApproved: false, storyboardApproved: false, scenes: [],
    cost: { claudeUsd: 0, wavespeedUsd: 0, elevenLabsChars: 0, totalUsd: 0 }, log: [],
  };
}

async function harness(ready: CastId[]) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-pipe-"));
  let order = newOrder();
  const visual = simVisualService();
  const voices = simVoices(ready);
  const ctx: HybridCtx = {
    get: () => order,
    update: (p) => { order = { ...order, ...p }; },
    log: (m, level = "info") => { order = { ...order, log: [...order.log, { at: "", level, message: m }] }; },
    orderDir: dir, visualsDir: path.join(dir, "visuals"), root: process.cwd(),
    visual,
    writeBoard: async () => ({ board, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, usd: 0.1 }, model: "sim" }),
    addClaude: (u) => { order = { ...order, cost: { ...order.cost, claudeUsd: order.cost.claudeUsd + (u?.usd ?? 0) } }; },
    prepareRef: (f) => modelReadyImage(f, path.join(dir, "refs")),
    speechSpan: speechSpanOf,
    voices,
    syncCost: async () => undefined,
    probe: probeMedia,
    draft: true,
  };
  return { ctx, dir, visual, voices, get: () => order, approve: (p: Partial<Order>) => { order = { ...order, ...p }; } };
}

test("prompts: Arcane look and today's Uzbekistan in frames; MAGI speaks the exact line with ASCII apostrophes; Wan never talks", () => {
  const s = toScenes(board, "uz");
  const f = framePrompt(s[1]);
  assert.match(f.prompt, /Arcane/);
  assert.match(f.prompt, /Tashkent|Uzbekistan/);
  assert.match(f.prompt, /no text/);
  assert.equal(f.captions.length, 2);
  const m = magiPrompt(s.at(-1)!, "uz");
  assert.match(m, /saying exactly: "Qo'shni bir kun gapiradi\. Qarz esa besh yil\."/);
  assert.match(m, /the only person in the frame/);
  assert.match(framePrompt(s.at(-1)!).prompt, /the only person in the frame/);
  // The b-roll frame of a visible speaker carries that speaker's emotion picture with its own caption.
  const roll = framePrompt({ ...s[0], emotion: "concern" });
  assert.equal(roll.captions.length, 2);
  assert.match(roll.captions[1], /concern expression/);
  assert.match(m, /Uzbek/);
  assert.doesNotMatch(m, /[Ѐ-ӿ]/);
  assert.match(wanPrompt(s[0]), /mouths stay closed/);
});

test("full uz order for $0 without ElevenLabs: two owner stops, cast refs flattened, MAGI own voice, b-roll slots pending, speech trimmed", async () => {
  const h = await harness([]);
  try {
    assert.equal(await runHybrid(h.ctx), "awaiting_script_approval");
    assert.equal(h.visual.log.frames.length, 0, "nothing paid before the script is approved");
    h.approve({ scriptApproved: true });
    assert.equal(await runHybrid(h.ctx), "awaiting_frames_approval");
    assert.equal(h.visual.log.frames.length, 11);
    assert.equal(h.visual.log.clips.length, 0, "no clip before the storyboard is approved");
    for (const f of h.visual.log.frames) {
      for (const img of f.inputImages) {
        assert.ok(!hasAlpha(await pixelFormat(img.path)), `${img.path} reached the model with alpha`);
        const info = await probeMedia(img.path);
        assert.ok(Math.max(info.width, info.height) <= 1536);
      }
      assert.doesNotMatch(f.prompt, /[Ѐ-ӿ]/);
    }
    h.approve({ storyboardApproved: true });
    assert.equal(await runHybrid(h.ctx), "completed");
    const o = h.get();
    const talk = h.visual.log.clips.filter((c) => c.withAudio);
    const roll = h.visual.log.clips.filter((c) => !c.withAudio);
    assert.equal(talk.length, 4);
    assert.ok(talk.every((c) => c.videoModelId === "sand-ai/magi-2/reference-to-video" && !c.voiceAudioPath), "MAGI gets no external voice");
    assert.ok(roll.every((c) => c.videoModelId === "wavespeed-ai/wan-2.2/i2v-720p-ultra-fast" && c.durationSeconds === 5));
    assert.equal(h.voices.log.tts.length + h.voices.log.sts.length, 0);
    assert.ok(o.scenes.filter((s) => s.shotMode === "broll_motion").every((s) => s.voice?.status === "pending_elevenlabs"));
    assert.ok(o.scenes.filter((s) => s.shotMode === "talking_closeup").every((s) => s.voice?.status === "native_magi" && s.speech && s.speech.start > 0.4));
    assert.equal(o.output?.voicePending, 7);
    assert.ok(o.log.some((l) => /ждут голосов ElevenLabs/.test(l.message)));
    // The trimmed talking pieces are shorter than their clips: the air is gone.
    const file = path.join(h.dir, "video-uz-draft.mp4");
    const clipsSec = o.scenes.reduce((a, s) => a + (s.clip?.durationSec ?? 0), 0);
    const got = await mediaSeconds(file);
    assert.ok(got < clipsSec - 5, `${got} vs clips ${clipsSec}`);
    assert.ok(Math.abs(got - o.output!.durationSec) < 0.2);
  } finally {
    await fs.rm(h.dir, { recursive: true, force: true });
  }
});

test("with ElevenLabs slots ready: b-roll voiced by TTS, MAGI voices recoloured by STS on the same timeline", async () => {
  const h = await harness(["keeper", "daughter", "mechanic"]);
  try {
    h.approve({ scriptApproved: true, storyboardApproved: true, scenes: toScenes(board, "uz") });
    assert.equal(await runHybrid(h.ctx), "completed");
    const o = h.get();
    assert.equal(h.voices.log.tts.length, 7);
    assert.equal(h.voices.log.sts.length, 4);
    assert.ok(o.scenes.every((s) => s.voice?.status === (s.shotMode === "broll_motion" ? "elevenlabs_tts" : "elevenlabs_sts")));
    assert.equal(o.output?.voicePending, 0);
    assert.ok(o.cost.elevenLabsChars > 200);
  } finally {
    await fs.rm(h.dir, { recursive: true, force: true });
  }
});
