import "./legacyStudioMode.js";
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
    "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=270x480:d=5:r=12", "-pix_fmt", "yuv420p", sampleClip,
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

// With Blender installed every master and start frame also gets the shot's blockout, last.
const BLOCKOUT: string[] = (await import("./previs")).previsEnabled() ? ["layout_blockout"] : [];
type Call = { kind: string; reservationKey: string; captions: string[]; prompt: string; seconds?: number; refs?: string[]; start?: string };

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
      startFramePath?: string;
    }) {
      calls.push({
        kind: "clip",
        reservationKey: p.reservationKey ?? "",
        captions: [],
        prompt: p.prompt,
        seconds: p.durationSeconds,
        refs: (p.referenceImagePaths ?? []).map((x) => path.basename(x)),
        start: p.startFramePath ? path.basename(p.startFramePath) : undefined,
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
    // One take per shot here: these tests check frames and references; the
    // choice among takes has its own test below.
    clipTakes: 1,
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
  assert.deepEqual(calls[2].captions, ["empty_room", "lineup", "style_palette", "P08", "P07", ...BLOCKOUT], "line-up, the approved sheet as palette, then portraits in the order of the scene map");
  assert.match(calls[2].prompt, /Image 3 is the studio's approved style sheet/);
  assert.match(calls[2].prompt, /Image 2 shows everybody of the episode standing side by side at one scale/);
  assert.match(calls[2].prompt, /sits at the head of the low table, left/);
  assert.match(calls[2].prompt, /Exactly 2 people/);

  const starts = calls.filter((c) => c.kind === "start_frame");
  assert.equal(starts.length, 2, "shot 3 continues shot 2 and inherits its last frame");
  assert.deepEqual(starts[0].captions, ["master_shot", "P07", "P08", ...BLOCKOUT], "first shot: master and both heroes");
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
  // Shot 3 continues shot 2: its clip starts from the real last frame shown of shot 2.
  assert.equal(calls[2].start, "scene_2_start_real.png");
  assert.equal(calls[1].start, "scene_1_start.png");
  const saved = store.getOrder(ORDER_ID)!;
  assert.match(saved.scenes[2].visualAssets?.realStartFrame?.operation ?? "", /^real:scene_1_/);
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
  // Spare slots carry the main hero from the turnaround (3/4 and side).
  assert.deepEqual(clips[0].refs, ["master_home_living_room.png", "P07.png", "P08.png", "view_three_quarter.png", "view_side.png"]);
  assert.deepEqual(clips[1].refs, ["master_home_living_room.png", "P07.png", "view_three_quarter.png", "view_side.png"]);
  // The animation director's motion text, then only the order of the references.
  assert.match(clips[0].prompt, /^Muborak, the woman on the left, lifts the white teapot/);
  assert.match(clips[0].prompt, /The opening keyframe is the first frame and the ending keyframe is the last frame/);
  assert.match(clips[0].prompt, /Reference images in order: 1 — master shot of this room \(places and sizes\); 2 — Muborak; 3 — Rustam; 4 — Muborak, three-quarter view; 5 — Muborak, side view\.$/);
  // The reference list grew by two turnaround views; still far from the old template.
  assert.ok(clips[0].prompt.split(/\s+/).length < 125, "short task, not the old 250-word template");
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
    clipTakes: 1,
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
  assert.deepEqual(calls[5].captions, ["empty_room", "lineup", "style_palette", "EX1_TWOPL", "P07", ...BLOCKOUT], "street master: its plate, the line-up, the palette, the people of the street");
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
  assert.deepEqual(clips[1].refs, ["master_street_bakery.png", "P07.png", "extra_EX1_TWOPL.png", "view_three_quarter.png", "view_side.png"], "the street clip sees the street master and the extra");
  const est = store.estimateOrderCost({ ...order, episodeVisualBible: undefined, extras: [{ ...extra, portraitPath: undefined }] } as VideoOrder);
  assert.match(est.note, /2 план/);
});

test("best of three: a speaking shot gets three takes, Claude keeps the best usable one and its best part; a free shot has no end frame", async () => {
  const store = await import("./orderStore");
  const id = "sun_test_best_of_three";
  const speaking: SceneItem = {
    ...scene(0, "P08", ["P08", "P07"], { shotSize: "medium", recommendedWanMode: "wan_fast", observableAction: "Rustam leans forward and explains, showing a flick of the wrist" }),
    ruNarration: "Не плечом. Запястьем — щёлк!",
    uzNarration: "Yelkadan emas. Bilakdan — chirt!",
    shotSeconds: 3,
  };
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
    clipTakes: 3,
    scenes: [speaking],
    sceneMap: { roomLayout: "low table, door right", placements: [{ characterId: "P08", position: "left" }, { characterId: "P07", position: "right" }], keyProps: [] },
    cost: { inputTokens: 0, outputTokens: 0, totalUsd: 0, modelsUsed: [] },
    visualLogs: [],
  } as unknown as VideoOrder;
  store.__putOrderForTests(order);
  const frames: Call[] = [];
  assert.equal(await store.generateWaveSpeedVisuals(id, fakeService(frames) as never), "paused_storyboard");
  assert.equal(frames.filter((c) => c.kind === "end_frame").length, 0, "no end frame: the model moves freely");
  const director = store.getOrder(id)!.scenes[0].visualAssets?.motionPrompt;
  assert.match(director?.text ?? "", /^Muborak, the woman on the left/, "the director's task is ready with the storyboard");
  const directorCall = mock.requests.filter((r) => r.body.output_config?.format?.schema?.required?.join() === "prompt").pop();
  const directorText = JSON.stringify(directorCall?.body.messages ?? []);
  assert.match(directorText, /лучший отрезок ~3,0 с/, "the director knows only ~3 s of the 5 s clip go on screen");
  assert.match(directorText, /без слов no, not, never/);

  // The judge: take 1 slides backwards, take 2 is the best, take 3 is fine but flatter.
  const judge = (body: Record<string, any>) =>
    body.output_config?.format?.schema?.properties?.bestTake
      ? {
          takes: [
            { take: 1, usable: false, score: 3, bodyOk: false, handsOk: true, facesOk: true, speakerOk: true, identityOk: true, styleOk: true, smoothOk: true, defects: "1,0–1,5 с: Рустам едет назад" },
            { take: 2, usable: true, score: 8, bodyOk: true, handsOk: true, facesOk: true, speakerOk: true, identityOk: true, styleOk: true, smoothOk: true, defects: "" },
            { take: 3, usable: true, score: 6, bodyOk: true, handsOk: true, facesOk: true, speakerOk: true, identityOk: true, styleOk: true, smoothOk: true, defects: "" },
          ],
          bestTake: 2,
          segmentStartSec: 4.5,
          notes: "дубль 2 живее",
          fixEn: "",
        }
      : undefined;
  mock.responders.push(judge);
  try {
    store.__putOrderForTests({ ...store.getOrder(id)!, storyboardApproved: true, status: "visual_generating" });
    const calls: Call[] = [];
    assert.equal(await store.generateWaveSpeedVisuals(id, fakeService(calls) as never), "ready");
    const clips = calls.filter((c) => c.kind === "clip");
    assert.equal(clips.length, 3);
    assert.deepEqual(
      clips.map((c) => c.reservationKey.replace(`${id}:`, "")),
      ["scene_0_clip:pruna-ai/p-video-2-pro/reference-to-video", "scene_0_clip:pruna-ai/p-video-2-pro/reference-to-video_t2", "scene_0_clip:pruna-ai/p-video-2-pro/reference-to-video_t3"],
      "each take has its own reservation key"
    );
    assert.deepEqual(clips.map((c) => c.seconds), [5, 5, 5], "a 3 s shot: the shortest Pruna clip, its best part goes on screen");
    assert.equal(new Set(clips.map((c) => c.prompt)).size, 1, "the same task for every take");
    const a = store.getOrder(id)!.scenes[0].visualAssets!;
    assert.match(a.clip!.localPath, /_t2\.mp4$/, "take 2 goes into the edit");
    // The judge asked for 4.5 s in a 5 s clip: clamped so 3 s fit.
    assert.deepEqual(a.clipSegment, { startSec: 2, endSec: 5 });
    assert.equal(a.clipQa?.passed, true);
    assert.equal(a.clipQa?.bestTake, 2);
    assert.deepEqual(a.clipTakes?.map((t) => [t.take, t.usable, t.score]), [[1, false, 3], [2, true, 8], [3, true, 6]]);
    assert.match(a.clipTakes?.[0].defects ?? "", /едет назад/);
    const judgeCall = mock.requests.filter((r) => r.body.output_config?.format?.schema?.properties?.bestTake).pop()!;
    const images = (judgeCall.body.messages[0].content as Array<Record<string, any>>).filter((b) => b.type === "image");
    assert.equal(images.length, 30, "ten frames of each of the three takes");
    assert.match(JSON.stringify(judgeCall.body.messages), /говорит Рустам/);
  } finally {
    mock.responders.splice(mock.responders.indexOf(judge), 1);
  }
});

test("no usable take: the shot stops for the owner with the best one kept; «Продолжить» takes it", async () => {
  const store = await import("./orderStore");
  const id = "sun_test_best_of_three";
  const s0 = store.getOrder(id)!.scenes[0];
  store.__putOrderForTests({
    ...store.getOrder(id)!,
    status: "visual_generating",
    scenes: [{ ...s0, visualAssets: { ...s0.visualAssets, clip: undefined, clipQa: undefined, clipSegment: undefined } }],
  });
  const judge = (body: Record<string, any>) =>
    body.output_config?.format?.schema?.properties?.bestTake
      ? {
          takes: [1, 2, 3].map((take) => ({ take, usable: false, score: take, bodyOk: true, handsOk: false, facesOk: true, speakerOk: true, identityOk: true, styleOk: true, smoothOk: true, defects: "пиала двоится" })),
          bestTake: 3,
          segmentStartSec: 0,
          notes: "все дубли с двойной пиалой",
          fixEn: "Rustam keeps one piala in his left hand the whole time.",
        }
      : undefined;
  mock.responders.push(judge);
  try {
    const calls: Call[] = [];
    assert.equal(await store.generateWaveSpeedVisuals(id, fakeService(calls) as never), "paused_review");
    assert.equal(calls.length, 0, "the takes are on disk: nothing is paid again");
    const paused = store.getOrder(id)!;
    assert.match(paused.stageMessage ?? "", /ни один из 3 дублей не прошёл проверку: .*взять дубль 3 всё равно/);
    assert.match(paused.scenes[0].visualAssets!.clip!.localPath, /_t3\.mp4$/);
    store.__putOrderForTests({ ...paused, visualReviewPending: false, status: "visual_generating" });
    assert.equal(await store.generateWaveSpeedVisuals(id, fakeService(calls) as never), "ready");
    assert.equal(calls.length, 0);
  } finally {
    mock.responders.splice(mock.responders.indexOf(judge), 1);
  }
});
