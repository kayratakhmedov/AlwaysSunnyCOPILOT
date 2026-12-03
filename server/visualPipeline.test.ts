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

type Call = { kind: string; reservationKey: string; captions: string[]; prompt: string; seconds?: number; refs?: string[] };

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
    async generateMotionClip(p: {
      reservationKey?: string;
      destPath: string;
      prompt: string;
      durationSeconds?: number;
      referenceImagePaths?: string[];
    }) {
      calls.push({
        kind: "clip",
        reservationKey: p.reservationKey ?? "",
        captions: [],
        prompt: p.prompt,
        seconds: p.durationSeconds,
        refs: (p.referenceImagePaths ?? []).map((x) => path.basename(x)),
      });
      return record("clip", p.destPath, sampleClip);
    },
  };
}

test("master frame comes first, is redrawn once after a failed check, every new shot is drawn from it, and the storyboard stops before clips", async () => {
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
  mock.queue.push({ json: { passed: false, scaleOk: false, notes: "Муборак на переднем плане вдвое больше Рустама", fixEn: "Muborak in the foreground is twice Rustam's size: draw them at one scale." } });
  const calls: Call[] = [];
  const result = await store.generateWaveSpeedVisuals(ORDER_ID, fakeService(calls) as never);
  assert.equal(result, "paused_storyboard", "frames only: clips wait for the storyboard approval");

  const keys = calls.map((c) => c.reservationKey.replace(`${ORDER_ID}:`, ""));
  assert.equal(keys[0], "lineup", "the line-up sheet first: one scale for the whole episode");
  assert.deepEqual(calls[0].captions, ["P07", "P08"]);
  assert.match(calls[0].prompt, /Left to right: Muborak[^;]*\(adult woman, about 163 cm\); Rustam[^;]*\(adult man, about 176 cm\)/);
  assert.equal(calls[1].kind, "backdrop", "then the empty room");
  assert.deepEqual(keys.slice(2, 4), ["master_frame", "master_frame_r1"], "master redrawn once with a new key");
  // The redraw gets the checker's English instruction, not the Russian notes.
  assert.match(calls[3].prompt, /rejected for this reason, avoid it: Muborak in the foreground is twice Rustam's size/);
  assert.doesNotMatch(calls[3].prompt, /[\u0400-\u04ff]/);
  assert.deepEqual(calls[2].captions, ["empty_room", "lineup", "style_palette", "P08", "P07"], "line-up, the approved sheet as palette, then portraits in the order of the scene map");
  assert.match(calls[2].prompt, /Image 3 is the studio's approved style sheet/);
  assert.match(calls[2].prompt, /Image 2 shows everybody of the episode standing side by side at one scale/);
  assert.match(calls[2].prompt, /sits at the head of the low table, left/);
  assert.match(calls[2].prompt, /Exactly 2 people/);

  const starts = calls.filter((c) => c.kind === "start_frame");
  assert.equal(starts.length, 2, "shot 3 continues shot 2 and inherits its last frame");
  assert.deepEqual(starts[0].captions, ["master_shot", "P07", "P08"], "first shot: master and both heroes");
  assert.equal(starts[1].captions[0], "master_shot");
  assert.equal(starts[1].captions[1], "previous_moment", "second shot also sees the state right before it");
  assert.match(starts[1].prompt, /nobody becomes bigger or smaller relative to the furniture/);
  assert.equal(calls.filter((c) => c.kind === "end_frame").length, 3);
  assert.equal(calls.filter((c) => c.kind === "clip").length, 0, "no clip is paid before the storyboard is approved");

  const saved = store.getOrder(ORDER_ID)!;
  assert.equal(saved.status, "storyboard_ready");
  const bible = saved.episodeVisualBible!;
  assert.equal(bible.masterAttempts, 1);
  assert.equal(bible.masterQa?.passed, true, "the redraw passed");
  assert.match(bible.masterAsset!.localPath, /master_home_living_room\.png$/);
  assert.equal(saved.scenes[2].visualAssets?.startFrame?.operation, "inherit:scene_1_end");
  assert.equal(saved.scenes[1].visualAssets?.keyframeQa?.scaleOk, true);

  // Every keyframe check of a shot also sees the master frame.
  const keyframeChecks = mock.requests.filter((r) => /Мастер-кадр сцены \(места и размеры\)/.test(JSON.stringify(r.body.messages ?? [])));
  assert.ok(keyframeChecks.length >= 4, `keyframe checks with the master: ${keyframeChecks.length}`);
  // The storyboard check saw the master, the line-up and both frames of every shot, with the lines.
  const sb = mock.requests[mock.requests.length - 1].body;
  const sbContent = sb.messages[0].content as Array<Record<string, any>>;
  assert.equal(sbContent.filter((b) => b.type === "image").length, 2 + 3 * 2);
  assert.match(JSON.stringify(sbContent), /Лист роста: все герои выпуска рядом в одном масштабе/);
  assert.match(JSON.stringify(sbContent), /План 3 .*продолжает предыдущий план тем же кадром/);
  assert.deepEqual(sb.output_config.format.schema.required, ["storyReadable", "storyNotes", "junctions", "shots", "notes"]);
  assert.equal(saved.storyboardReview?.passed, true);
});

test("a storyboard remark sends the named shot back once, with the reason, and its frame-for-frame successor too", async () => {
  const store = await import("./orderStore");
  const before = store.getOrder(ORDER_ID)!;
  store.__putOrderForTests({ ...before, storyboardReview: undefined, status: "visual_generating" });
  // The next Claude call is the storyboard check: all frames are already there.
  mock.queue.push({
    json: {
      junctions: [{ shot: 2, ok: false, problem: "Рустам исчез со своего места слева" }],
      shots: [{ shot: 1, ok: true, problem: "" }],
      notes: "Стык 1→2 рвётся",
    },
  });
  const calls: Call[] = [];
  const result = await store.generateWaveSpeedVisuals(ORDER_ID, fakeService(calls) as never);
  assert.equal(result, "paused_storyboard");
  const keys = calls.map((c) => `${c.kind}:${c.reservationKey.replace(`${ORDER_ID}:`, "")}`);
  assert.deepEqual(keys, [
    "start_frame:scene_1_start_frame_r1",
    "end_frame:scene_1_end_frame_r1",
    "end_frame:scene_2_end_frame_r1",
  ], "new keys everywhere: the ledger would return the old picture for a known key; shot 3 inherits the new end frame");
  assert.match(calls[0].prompt, /rejected for this reason, avoid it: Рустам исчез со своего места слева/);
  const after = store.getOrder(ORDER_ID)!;
  assert.deepEqual(after.storyboardAutoRedrawn, [{ shot: 2, reason: "Рустам исчез со своего места слева" }]);
  assert.equal(after.storyboardAttempts, 1);
  assert.equal(after.storyboardReview?.passed, true, "checked again after the redraw");
  assert.equal(after.status, "storyboard_ready");
  assert.deepEqual(store.collectQaOverrides(after), []);
});

test("after approval only the clips are made — no frame is drawn again", async () => {
  const store = await import("./orderStore");
  store.__putOrderForTests({ ...store.getOrder(ORDER_ID)!, storyboardApproved: true, status: "visual_generating" });
  const calls: Call[] = [];
  const result = await store.generateWaveSpeedVisuals(ORDER_ID, fakeService(calls) as never);
  assert.equal(result, "ready");
  assert.deepEqual(calls.map((c) => c.kind), ["clip", "clip", "clip"]);
  assert.deepEqual(calls[0].refs, [], "Seedance takes no reference images");
});

test("Pruna clips last as long as the shot and see the master frame and every visible hero", async () => {
  const store = await import("./orderStore");
  const before = store.getOrder(ORDER_ID)!;
  store.__putOrderForTests({
    ...before,
    videoModel: "pruna-ai/p-video-2-pro/reference-to-video",
    status: "visual_generating",
    // Shot lengths fixed at voicing: a long line, a short one, a silent one.
    scenes: before.scenes.map((s, i) => ({ ...s, shotSeconds: [8, 5, 6][i] })),
  });
  const calls: Call[] = [];
  const result = await store.generateWaveSpeedVisuals(ORDER_ID, fakeService(calls) as never);
  assert.equal(result, "ready");
  const clips = calls.filter((c) => c.kind === "clip");
  assert.equal(clips.length, 3, "a new model means new clips; frames are kept");
  assert.equal(calls.filter((c) => c.kind !== "clip").length, 0);
  assert.deepEqual(clips.map((c) => c.seconds), [8, 5, 6]);
  assert.deepEqual(clips[0].refs, ["master_home_living_room.png", "P07.png", "P08.png"]);
  assert.deepEqual(clips[1].refs, ["master_home_living_room.png", "P07.png"]);
  assert.match(clips[0].prompt, /1 — the master shot of this room/);
  assert.match(clips[0].prompt, /Only these people: .*Muborak.*Rustam/);
  assert.match(clips[0].reservationKey, /pruna-ai\/p-video-2-pro/);
});

test("a master frame that fails twice stops before any shot is paid", async () => {
  const store = await import("./orderStore");
  const saved = store.getOrder(ORDER_ID)!;
  const id = "sun_test_master_fail";
  const fresh = {
    ...saved,
    id,
    episodeVisualBible: undefined,
    storyboardReview: undefined,
    storyboardApproved: undefined,
    storyboardAttempts: undefined,
    storyboardAutoRedrawn: undefined,
    scenes: saved.scenes.map((s) => ({ ...s, visualAssets: undefined })),
    visualLogs: [],
  } as VideoOrder;
  store.__putOrderForTests(fresh);
  mock.queue.push({ json: { passed: false, allPresent: false, notes: "Рустам отсутствует" } });
  mock.queue.push({ json: { passed: false, allPresent: false, notes: "Рустам снова отсутствует" } });
  const calls: Call[] = [];
  const result = await store.generateWaveSpeedVisuals(id, fakeService(calls) as never);
  assert.equal(result, "paused_review");
  assert.deepEqual(calls.map((c) => c.kind), ["backdrop", "backdrop", "backdrop", "backdrop"], "line-up, empty room, two master attempts — no shots");
  const paused = store.getOrder(id)!;
  assert.equal(paused.status, "waiting_visual_review");
  assert.match(paused.stageMessage ?? "", /Мастер-кадр не прошёл проверку и после повтора: Рустам снова отсутствует/);

  // «Продолжить» (resumeOrder clears the review flag): the owner takes the
  // frame as it is — no third master, shots go on up to the storyboard.
  store.__putOrderForTests({ ...paused, visualReviewPending: false, status: "visual_generating" });
  const resumed = await store.generateWaveSpeedVisuals(id, fakeService(calls) as never);
  assert.equal(resumed, "paused_storyboard");
  assert.equal(calls.filter((c) => c.reservationKey.includes("master_frame")).length, 2);
  assert.ok(calls.some((c) => c.kind === "start_frame"));
  // The accepted defect is not forgotten: it goes into the final report.
  assert.deepEqual(store.collectQaOverrides(store.getOrder(id)!), ["Мастер-кадр принят несмотря на проверку: Рустам снова отсутствует"]);
});

test("two places and an extra: a portrait for the extra, one line-up, plates and a master for each place", async () => {
  const store = await import("./orderStore");
  const id = "sun_test_two_places";
  const extra = {
    id: "EX1_TWOPL",
    nameRu: "Продавец Бахтиёр",
    nameUz: "Sotuvchi Baxtiyor",
    gender: "male" as const,
    ageYears: 55,
    roleRu: "продавец лепёшек",
    appearanceEn: "stocky man with a grey moustache, white apron over a dark blue shirt, black doppi cap",
  };
  const scenes = [
    scene(0, "P07", ["P07", "P08"], { shotSize: "wide", locationId: "home_living_room" }),
    { ...scene(1, "P07", ["P07", "EX1_TWOPL"], { shotSize: "medium", locationId: "street_bakery", locationDescription: "mahalla street with a tandir bakery stall" }), cutReason: "scene_change" },
  ];
  const order = {
    id,
    status: "visual_generating",
    topic: "t",
    coreMessage: "m",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    visualProvider: "wavespeed",
    imageModel: "google/nano-banana-2.1/edit",
    videoModel: "pruna-ai/p-video-2-pro/reference-to-video",
    scenes,
    extras: [extra],
    sceneMaps: [
      { locationId: "home_living_room", roomLayout: "low table, kitchen door right", placements: [{ characterId: "P08", position: "at the table" }, { characterId: "P07", position: "by the door" }], keyProps: [] },
      { locationId: "street_bakery", roomLayout: "bakery stall on the left, street to the right", placements: [{ characterId: "EX1_TWOPL", position: "behind the stall" }, { characterId: "P07", position: "in front of the stall" }], keyProps: ["tandir oven"] },
    ],
    cost: { inputTokens: 0, outputTokens: 0, totalUsd: 0, modelsUsed: [] },
    visualLogs: [],
  } as unknown as VideoOrder;
  store.__putOrderForTests(order);
  const calls: Call[] = [];
  assert.equal(await store.generateWaveSpeedVisuals(id, fakeService(calls) as never), "paused_storyboard");
  const keys = calls.map((c) => c.reservationKey.replace(`${id}:`, ""));
  assert.deepEqual(keys.slice(0, 6), ["extra_EX1_TWOPL", "lineup", "backdrop_v2", "master_frame", "backdrop_street_bakery_v2", "master_street_bakery"]);
  assert.deepEqual(calls[0].captions, ["style_only"], "the extra is drawn in the studio style, not copied from a hero");
  assert.match(calls[0].prompt, /a 55-year-old man, stocky man with a grey moustache/);
  assert.deepEqual(calls[1].captions, ["P07", "P08", "EX1_TWOPL"], "the line-up has everybody, the extra too");
  assert.match(calls[4].prompt, /mahalla street with a tandir bakery stall/, "the street gets its own empty plate");
  assert.deepEqual(calls[5].captions, ["empty_room", "lineup", "style_palette", "EX1_TWOPL", "P07"], "street master: its plate, the line-up, the palette, the people of the street");
  const starts = calls.filter((c) => c.kind === "start_frame");
  assert.equal(starts[1].captions[0], "master_shot");
  const saved = store.getOrder(id)!;
  assert.match(saved.extras![0].portraitPath!, /extra_EX1_TWOPL\.png$/);
  assert.match(saved.episodeVisualBible!.locations!.street_bakery.masterAsset!.localPath, /master_street_bakery\.png$/);
  // The street shot's frame check compares with the street master, not the home one.
  const streetCheck = mock.requests.filter((r) => /Продавец Бахтиёр/.test(JSON.stringify(r.body.messages ?? [])) && /Мастер-кадр сцены \(места и размеры\)/.test(JSON.stringify(r.body.messages ?? [])));
  assert.ok(streetCheck.length >= 1);

  store.__putOrderForTests({ ...store.getOrder(id)!, storyboardApproved: true, status: "visual_generating" });
  const clipCalls: Call[] = [];
  assert.equal(await store.generateWaveSpeedVisuals(id, fakeService(clipCalls) as never), "ready");
  const clips = clipCalls.filter((c) => c.kind === "clip");
  assert.deepEqual(clips[1].refs, ["master_street_bakery.png", "P07.png", "extra_EX1_TWOPL.png"], "the street clip sees the street master and the extra");
  const est = store.estimateOrderCost({ ...order, episodeVisualBible: undefined, extras: [{ ...extra, portraitPath: undefined }] } as VideoOrder);
  assert.match(est.note, /2 план/);
});
