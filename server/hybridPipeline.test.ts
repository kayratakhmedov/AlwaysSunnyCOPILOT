// The whole hybrid RU order on stand-in services: $0, real ffmpeg.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { VideoOrder, VisualAssetRecord, SceneItem } from "./types.js";
import { runHybridOrder, hybridBlockingIssues, hybridFramePrompt, hybridTalkPrompt, type HybridCtx } from "./hybridPipeline.js";
import { planHybridSlots, captionPieces, hybridFfmpegArgs, HYBRID_MIN_SPEED } from "./hybridRender.js";
import { estimateSpeechSec, HYBRID_BROLL_MODEL, HYBRID_TALK_MODEL, hybridIssues, toHybridScenes } from "./hybridScript.js";
import { HYBRID_BOARD } from "./fixtures/hybridBoard.js";
import { WAVESPEED_VIDEO_MODELS, clipSecondsFor } from "./waveSpeed.js";

const run = promisify(execFile);
const sha = async (f: string) => crypto.createHash("sha256").update(await fs.readFile(f)).digest("hex");
const durationOf = async (f: string) => Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f])).stdout.trim());

function freshOrder(): VideoOrder {
  return {
    id: "sun_hybrid_test", productionFormat: "hybrid", topic: "Свадьба в долг", theses: "", durationMode: "pilot", audience: "adults",
    editorialMode: "auto", wanMode: "auto", visualProvider: "wavespeed", imageModel: "google/nano-banana-2.1/edit",
    approveScriptBeforeVisuals: true, pitchFirst: false, status: "queued", stageMessage: "", progressPercent: 0,
    createdAt: "", updatedAt: "", verifiedFacts: [], sources: [], selectedCharacterIds: [], titleRu: "", titleUz: "", hookRu: "", hookUz: "",
    scenes: [], cost: { totalUsd: 0, inputTokens: 0, outputTokens: 0, ttsCharactersRu: 0, ttsCharactersUz: 0, renderSeconds: 0, modelsUsed: [], reusedAssetsCount: 0, gpuCostNote: "" } as never,
    outputs: {}, editHistory: [],
  } as VideoOrder;
}

function harness(dir: string) {
  let order = freshOrder();
  const calls = { writer: 0, voice: 0, frames: [] as Array<{ inputs: number; prompt: string }>, clips: [] as Array<Record<string, unknown>>, logs: [] as string[] };
  const ctx: HybridCtx = {
    get: () => order,
    update: (p) => { order = { ...order, ...p }; },
    log: (m) => calls.logs.push(m),
    orderDir: dir, visualsDir: path.join(dir, "visuals"),
    writeBoard: async () => { calls.writer++; return { board: HYBRID_BOARD, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, usd: 0.08 }, model: "writer" }; },
    addThinking: () => undefined,
    voice: async (scene, out) => {
      calls.voice++;
      await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `sine=frequency=220:duration=${estimateSpeechSec(scene.ruNarration)}`, "-ar", "24000", "-ac", "1", out]);
      return { chars: scene.ruNarration.length, engines: ["azure"] };
    },
    durationOf,
    padAudio: async (i, o, s) => { await run("ffmpeg", ["-y", "-v", "error", "-i", i, "-af", `apad=whole_dur=${s}`, "-t", String(s), o]); },
    styleRef: async () => path.resolve("style/courtyard.png"),
    screenClip: async () => [],
    syncCost: async () => undefined,
    probe: async (f) => ({ durationSec: await durationOf(f), width: 540, height: 960, sizeBytes: (await fs.stat(f)).size }),
    visual: {
      generateKeyframe: async (p) => {
        calls.frames.push({ inputs: p.inputImages.length, prompt: p.prompt });
        await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=orange:s=270x480", "-frames:v", "1", p.destPath]);
        return { kind: "start_frame", localPath: p.destPath, sha256: await sha(p.destPath), width: 270, height: 480, model: "stub", costNote: "", source: "mock_test" } as VisualAssetRecord;
      },
      generateMotionClip: async (p) => {
        const model = WAVESPEED_VIDEO_MODELS[p.videoModelId as keyof typeof WAVESPEED_VIDEO_MODELS];
        const seconds = clipSecondsFor(model, p.durationSeconds);
        calls.clips.push({ model: p.videoModelId, seconds, refs: p.referenceImagePaths?.length ?? 0, voice: p.voiceAudioPath, prompt: p.prompt });
        await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `testsrc=s=180x320:r=30:d=${seconds}`, "-pix_fmt", "yuv420p", p.destPath]);
        return { kind: "clip", localPath: p.destPath, sha256: await sha(p.destPath), width: 180, height: 320, durationSec: seconds, model: String(p.videoModelId), costNote: "", source: "mock_test" } as VisualAssetRecord;
      },
    },
  };
  return { ctx, calls, get: () => order, set: (p: Partial<VideoOrder>) => { order = { ...order, ...p }; } };
}

test("hybrid order: two owner stops, then Wan/MAGI clips by the line's length and one RU.mp4; a reshoot buys one clip", { timeout: 240_000 }, async () => {
  const prevDraft = process.env.STUDIO_DRAFT;
  process.env.STUDIO_DRAFT = "1";
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hybrid-"));
  try {
    const h = harness(dir);
    assert.equal(await runHybridOrder(h.ctx), "script_ready");
    assert.equal(h.calls.writer, 1, "one writer pass");
    assert.equal(h.calls.voice + h.calls.frames.length + h.calls.clips.length, 0, "nothing paid before checkpoint 1");
    assert.ok(h.get().costEstimate!.baseUsd > 2 && h.get().costEstimate!.baseUsd < 5, `estimate ${h.get().costEstimate!.baseUsd}`);
    assert.equal(h.get().hybridMeta?.oneLinePremise, HYBRID_BOARD.oneLinePremise);

    h.set({ scriptApproved: true });
    assert.equal(await runHybridOrder(h.ctx), "storyboard_ready");
    const scenes = h.get().scenes;
    assert.equal(h.calls.voice, scenes.length);
    assert.equal(h.calls.frames.length, scenes.length, "one start frame per scene");
    assert.equal(h.calls.clips.length, 0, "no clip before checkpoint 2");
    scenes.forEach((s, i) => {
      assert.ok(s.hybrid!.audioDurationSec! > 0);
      const talking = s.hybrid!.shotMode === "talking_closeup";
      assert.equal(h.calls.frames[i].inputs, talking ? 2 : 1, "every frame gets the style sheet; talking frames add one clean portrait");
      assert.doesNotMatch(h.calls.frames[i].prompt, /sticker|avatar|inset/i);
    });

    // A second run without approval buys nothing again.
    assert.equal(await runHybridOrder(h.ctx), "storyboard_ready");
    assert.equal(h.calls.frames.length, scenes.length);

    h.set({ storyboardApproved: true });
    assert.equal(await runHybridOrder(h.ctx), "completed");
    assert.equal(h.calls.clips.length, scenes.length, "one take per scene");
    h.get().scenes.forEach((s, i) => {
      const c = h.calls.clips[i];
      const sec = s.hybrid!.audioDurationSec!;
      if (s.hybrid!.shotMode === "talking_closeup") {
        assert.equal(c.model, HYBRID_TALK_MODEL);
        assert.equal(c.seconds, Math.max(4, Math.ceil(sec)));
        assert.equal(c.refs, 0, "MAGI-2 sees only the start frame and the line");
        assert.match(String(c.voice), /scene_\d+_ru_magi\.wav$/);
      } else {
        assert.equal(c.model, HYBRID_BROLL_MODEL);
        assert.equal(c.seconds, sec <= 4.8 ? 5 : 8);
        assert.equal(c.voice, undefined);
        assert.match(String(c.prompt), /2D ink-line illustration style and flat cel-shaded colors/);
      }
    });
    const out = path.join(dir, "video-ru-draft.mp4");
    const total = await durationOf(out);
    const expected = h.get().scenes.reduce((a, s) => a + s.hybrid!.audioDurationSec! + 0.25, 0);
    assert.ok(Math.abs(total - expected) < 0.35, `RU.mp4 ${total} s vs ${expected} s`);
    assert.equal(h.get().outputs.ru?.ready, true);
    await assert.rejects(fs.stat(path.join(dir, "video-uz.mp4")), "RU only");

    // «Переснять сцену №3»: one clip, the rest kept.
    const s3 = h.get().scenes[2];
    const re = [...h.get().scenes];
    re[2] = { ...s3, hybrid: { ...s3.hybrid!, reshoots: 1 }, visualAssets: { ...s3.visualAssets, clip: undefined } };
    h.set({ scenes: re });
    assert.equal(await runHybridOrder(h.ctx), "completed");
    assert.equal(h.calls.clips.length, scenes.length + 1);
    assert.equal(h.calls.frames.length, scenes.length, "no frame redrawn");
  } finally {
    if (prevDraft === undefined) delete process.env.STUDIO_DRAFT; else process.env.STUDIO_DRAFT = prevDraft;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("timeline: clips trimmed to the line or slowed by at most 8 %; never frozen", () => {
  const { slots, issues } = planHybridSlots([{ clipSec: 5, audioSec: 3.1 }, { clipSec: 4, audioSec: 3.9 }, { clipSec: 4, audioSec: 4.6 }]);
  assert.deepEqual(slots[0], { slotSec: 3.35, speed: 1, sourceSec: 3.35 });
  assert.ok(slots[1].speed >= HYBRID_MIN_SPEED && slots[1].speed < 1 && slots[1].slotSec === 4.15);
  assert.equal(slots[2].speed, HYBRID_MIN_SPEED);
  assert.equal(issues.length, 1, "a clip that cannot cover its line is refused, not frozen");
  const args = hybridFfmpegArgs({
    scenes: [{ clipPath: "a.mp4", clipSec: 5, voicePath: "a.wav", audioSec: 3.1, text: "Раз два три", location: "courtyard", sfx: [] }],
    slots: [slots[0]], assPath: "c.ass", badgeFiles: [undefined], libraryDir: "sound/library", outPath: "o.mp4",
  }).join(" ");
  assert.doesNotMatch(args, /tpad|zoompan/);
  assert.match(args, /loudnorm=I=-16/);
  assert.match(args, /-crf 19|-crf 26/);
  assert.match(args, /-pix_fmt yuv420p/);
});

test("captions follow the words in pieces of up to three", () => {
  const p = captionPieces("Двести гостей, кредит на пять лет и стулья в рассрочку.", 3.6);
  assert.ok(p.length >= 3);
  assert.ok(p.every((x) => x.text.split(" ").length <= 3));
  assert.equal(p[0].t0, 0);
  assert.ok(Math.abs(p[p.length - 1].t1 - 3.6) < 1e-6);
});

test("prompts: heroes drawn inside the scene from one portrait; MAGI gets only the frame and the line", () => {
  const scenes: SceneItem[] = toHybridScenes(HYBRID_BOARD);
  const talk = scenes.find((s) => s.hybrid!.shotMode === "talking_closeup")!;
  assert.match(hybridFramePrompt(talk), /portrait reference/);
  assert.match(hybridFramePrompt(talk), /inside the scene/);
  for (const s of scenes) assert.match(hybridFramePrompt(s), /no readable words|style reference/);
  const tp = hybridTalkPrompt(talk);
  assert.match(tp, /@Image1/);
  assert.doesNotMatch(tp, /@Image2/);
  assert.match(tp, /audio reference/);
  assert.doesNotMatch(tp, /\b(no|not|without|never)\b/i);
  const magi = WAVESPEED_VIDEO_MODELS["sand-ai/magi-2/reference-to-video"];
  const input = magi.buildInput({ image: "F", referenceImages: ["S", "E"], voiceAudio: "V", durationSec: 5, prompt: tp, seed: 1 });
  assert.deepEqual(input.images, ["F", "S", "E"]);
  assert.deepEqual(input.audios, ["V"]);
  assert.equal(input.aspect_ratio, "9:16");
  assert.equal(input.duration, 5);
  const wan = WAVESPEED_VIDEO_MODELS["wavespeed-ai/wan-2.2/i2v-720p-ultra-fast"];
  assert.equal(clipSecondsFor(wan, 5), 5);
  assert.equal(clipSecondsFor(wan, 6), 8);
  assert.equal(wan.buildInput({ image: "F", durationSec: 8, prompt: "p", seed: 1 }).duration, 8);
});

test("approval is blocked only by known waste (Russian in prompts, stickers, lines too long)", () => {
  const scenes = toHybridScenes(HYBRID_BOARD);
  const meta = { hookSummary: "x", oneLinePremise: "y", locationsList: HYBRID_BOARD.locationsList };
  const bad = [...scenes];
  bad[1] = { ...bad[1], hybrid: { ...bad[1].hybrid!, visualPromptEn: "двор и стулья" } };
  const blocking = hybridBlockingIssues(hybridIssues(bad, meta));
  assert.equal(blocking.length, 1);
  assert.match(blocking[0], /по-английски/);
  const soft = [...scenes];
  soft[0] = { ...soft[0], hybrid: { ...soft[0].hybrid!, motionPromptEn: "short motion" } };
  assert.deepEqual(hybridBlockingIssues(hybridIssues(soft, meta)), [], "a short motion prompt is advice, not a stop");
});

test("checkpoint 2 tells the owner when the real voice makes the episode longer than 60 s", async () => {
  const { hybridVoicedLengthIssue } = await import("./hybridScript.js");
  const scenes = toHybridScenes(HYBRID_BOARD);
  assert.equal(hybridVoicedLengthIssue(scenes), undefined, "not voiced yet: nothing to say");
  const at = (sec: number) => scenes.map((s) => ({ ...s, hybrid: { ...s.hybrid!, audioDurationSec: sec } }));
  assert.equal(hybridVoicedLengthIssue(at(4.5)), undefined);
  assert.match(hybridVoicedLengthIssue(at(6))!, /дольше 60/);
  assert.match(hybridVoicedLengthIssue(at(2.5))!, /короче 45/);
});
