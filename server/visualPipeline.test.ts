/**
 * The visual path of a WaveSpeed episode end to end, with a fake image/video
 * service and the local Claude mock: no key, no money, nothing in data/.
 * Checks the order of work that keeps people in place between shots:
 * empty room → master frame (checked, redrawn once on a fail) → every new
 * start frame drawn from the master and the moment before.
 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { startMockClaude, type MockClaude } from "./mockClaudeApi";
import type { SceneItem, ShotPlan, VideoOrder, VisualAssetRecord } from "./types";

const execFileAsync = promisify(execFile);
const ORDER_ID = "sun_test_master";
let root: string;
let mock: MockClaude;
let sampleClip: string;

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-visual-test-"));
  process.env.STUDIO_DATA_DIR = path.join(root, "data");
  mock = await startMockClaude();
  process.env.CLAUDE_API_BASE_URL = mock.url;
  delete process.env.ANTHROPIC_API_KEY;
  process.env.STUDIO_ANTHROPIC_API_KEY = "sk-ant-mock-0000000000000000";
  sampleClip = path.join(root, "sample.mp4");
  await execFileAsync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", "color=c=orange:s=270x480:d=5:r=12", "-pix_fmt", "yuv420p", sampleClip,
  ]);
});

after(async () => {
  await mock.close();
  // Let the order store finish its last background save before cleaning up.
  await new Promise((resolve) => setTimeout(resolve, 500));
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

function plan(over: Partial<ShotPlan>): ShotPlan {
  return {
    participants: ["P08", "P07"],
    locationId: "home_living_room",
    locationDescription: "family living room with a low table",
    timeOfDay: "evening",
    lightingDirection: "warm lamp from the left",
    patternScaleNote: "",
    isNewLocation: false,
    shotSize: "medium",
    observableAction: "she pours tea",
    motionBeats: ["0-2s: she lifts the teapot", "2-4s: she pours"],
    handsAndProps: "teapot in her right hand",
    propStartState: "piala empty",
    propEndState: "piala full",
    cameraMotion: "locked",
    envMotion: "",
    recommendedWanMode: "wan_first_last",
    ...over,
  };
}

function scene(index: number, characterId: string, visibleIds: string[], shot: Partial<ShotPlan>): SceneItem {
  return {
    index,
    characterId,
    characterNameRu: characterId,
    characterNameUz: characterId,
    visibleIds,
    speakerRuId: characterId,
    speakerUzId: characterId,
    speechType: "on_screen",
    settingSheet: "family",
    sceneTitleRu: "t",
    sceneTitleUz: "t",
    visualDirection: "",
    action: "a",
    emotionBefore: "",
    emotionAfter: "",
    soundEvent: "",
    ruNarration: "",
    uzNarration: "",
    ruSubtitle: "",
    uzSubtitle: "",
    targetSeconds: 5,
    shotPlan: plan({ participants: visibleIds, ...shot }),
  };
}

type Call = { kind: string; reservationKey: string; captions: string[]; prompt: string };

function fakeService(calls: Call[]) {
  const record = async (
    kind: VisualAssetRecord["kind"],
    destPath: string,
    from: string
  ): Promise<VisualAssetRecord> => {
    await fs.mkdir(path.dirname(destPath), { recursive: true });
    await fs.copyFile(from, destPath);
    return {
      kind,
      localPath: destPath,
      sha256: "test",
      width: 768,
      height: 1344,
      model: "fake",
      costNote: "$0 (test)",
      source: "wavespeed",
      createdAt: new Date().toISOString(),
    } as VisualAssetRecord;
  };
  return {
    async generateKeyframe(p: {
      kind: VisualAssetRecord["kind"];
      reservationKey?: string;
      destPath: string;
      inputImages?: Array<{ path: string; caption?: string }>;
      prompt: string;
    }) {
      calls.push({
        kind: p.kind,
        reservationKey: p.reservationKey ?? "",
        captions: (p.inputImages ?? []).map((x) => x.caption ?? ""),
        prompt: p.prompt,
      });
      return record(p.kind, p.destPath, "style/family.png");
    },
    async generateMotionClip(p: { reservationKey?: string; destPath: string; prompt: string }) {
      calls.push({ kind: "clip", reservationKey: p.reservationKey ?? "", captions: [], prompt: p.prompt });
      return record("clip", p.destPath, sampleClip);
    },
  };
}

test("master frame comes first, is redrawn once after a failed check, and every new shot is drawn from it", async () => {
  const scenes = [
    // Wide: both at the table.
    scene(0, "P07", ["P07", "P08"], { shotSize: "wide" }),
    // Closer on her alone: a new framing of the same room — must not lose Rustam's place or grow her.
    scene(1, "P07", ["P07"], { shotSize: "medium_closeup" }),
    // Same framing continues: inherits the end frame, nothing is drawn.
    scene(2, "P07", ["P07"], { shotSize: "medium_closeup" }),
  ];
  const order = {
    id: ORDER_ID,
    status: "visual_generating",
    topic: "t",
    coreMessage: "m",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    visualProvider: "wavespeed",
    imageModel: "google/nano-banana-2.1/edit",
    videoModel: "bytedance/seedance-v1.5-pro/image-to-video-fast",
    scenes,
    sceneMap: {
      roomLayout: "low table in the middle, kitchen door on the right, camera at the doorway",
      placements: [
        { characterId: "P08", position: "sits at the head of the low table, left" },
        { characterId: "P07", position: "kneels at the right side of the table with the teapot" },
      ],
      keyProps: ["teapot", "two pialas on the table"],
    },
    cost: { inputTokens: 0, outputTokens: 0, totalUsd: 0, modelsUsed: [] },
    visualLogs: [],
  } as unknown as VideoOrder;
  await fs.mkdir(process.env.STUDIO_DATA_DIR!, { recursive: true });
  await fs.writeFile(path.join(process.env.STUDIO_DATA_DIR!, "orders.json"), JSON.stringify([order]));

  const store = await import("./orderStore");
  await store.initOrderStore();
  // The first Claude call of the visual path is the master check: it fails on scale.
  mock.queue.push({ json: { passed: false, scaleOk: false, notes: "Муборак на переднем плане вдвое больше Рустама" } });
  const calls: Call[] = [];
  const result = await store.generateWaveSpeedVisuals(ORDER_ID, fakeService(calls) as never);
  assert.equal(result, "ready");

  const keys = calls.map((c) => c.reservationKey.replace(`${ORDER_ID}:`, ""));
  assert.equal(calls[0].kind, "backdrop", "empty room first");
  assert.deepEqual(keys.slice(1, 3), ["master_frame", "master_frame_r1"], "master redrawn once with a new key");
  assert.match(calls[2].prompt, /rejected for this reason, avoid it: Муборак на переднем плане вдвое больше/);
  assert.deepEqual(calls[1].captions, ["empty_room", "P08", "P07"], "portraits in the order of the scene map");
  assert.match(calls[1].prompt, /sits at the head of the low table, left/);
  assert.match(calls[1].prompt, /Exactly 2 people/);

  const starts = calls.filter((c) => c.kind === "start_frame");
  assert.equal(starts.length, 2, "shot 3 continues shot 2 and inherits its last frame");
  assert.deepEqual(starts[0].captions, ["master_shot", "P07", "P08"], "first shot: master and both heroes");
  assert.equal(starts[1].captions[0], "master_shot");
  assert.equal(starts[1].captions[1], "previous_moment", "second shot also sees the state right before it");
  assert.match(starts[1].prompt, /nobody becomes bigger or smaller relative to the furniture/);
  assert.equal(calls.filter((c) => c.kind === "clip").length, 3);

  const saved = store.getOrder(ORDER_ID)!;
  const bible = saved.episodeVisualBible!;
  assert.equal(bible.masterAttempts, 1);
  assert.equal(bible.masterQa?.passed, true, "the redraw passed");
  assert.match(bible.masterAsset!.localPath, /master_home_living_room\.png$/);
  assert.equal(saved.scenes[2].visualAssets?.startFrame?.operation, "inherit:scene_1_end");
  assert.equal(saved.scenes[1].visualAssets?.keyframeQa?.scaleOk, true);

  // Every keyframe check of a shot also sees the master frame.
  const keyframeChecks = mock.requests.filter((r) => /Мастер-кадр сцены \(места и размеры\)/.test(JSON.stringify(r.body.messages ?? [])));
  assert.ok(keyframeChecks.length >= 4, `keyframe checks with the master: ${keyframeChecks.length}`);
  // Only the test folder was written.
  await fs.access(path.join(root, "data", "orders.json"));
});

test("a master frame that fails twice stops before any shot is paid", async () => {
  const store = await import("./orderStore");
  const saved = store.getOrder(ORDER_ID)!;
  const id = "sun_test_master_fail";
  const fresh = {
    ...saved,
    id,
    episodeVisualBible: undefined,
    scenes: saved.scenes.map((s) => ({ ...s, visualAssets: undefined })),
    visualLogs: [],
  } as VideoOrder;
  store.__putOrderForTests(fresh);
  mock.queue.push({ json: { passed: false, allPresent: false, notes: "Рустам отсутствует" } });
  mock.queue.push({ json: { passed: false, allPresent: false, notes: "Рустам снова отсутствует" } });
  const calls: Call[] = [];
  const result = await store.generateWaveSpeedVisuals(id, fakeService(calls) as never);
  assert.equal(result, "paused_review");
  assert.deepEqual(calls.map((c) => c.kind), ["backdrop", "backdrop", "backdrop"], "empty room + two master attempts, no shots");
  const paused = store.getOrder(id)!;
  assert.equal(paused.status, "waiting_visual_review");
  assert.match(paused.stageMessage ?? "", /Мастер-кадр не прошёл проверку и после повтора: Рустам снова отсутствует/);

  // «Продолжить» (resumeOrder clears the review flag): the owner takes the
  // frame as it is — no third master, shots go on.
  store.__putOrderForTests({ ...paused, visualReviewPending: false, status: "visual_generating" });
  const resumed = await store.generateWaveSpeedVisuals(id, fakeService(calls) as never);
  assert.equal(resumed, "ready");
  assert.equal(calls.filter((c) => c.reservationKey.includes("master_frame")).length, 2);
  assert.ok(calls.some((c) => c.kind === "start_frame"));
});
