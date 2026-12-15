// The staged order (script → frames → video) as the owner drives it, for $0:
// every transition, the lock against double charging, manual edits, one-frame
// redraws, uploads, reshoots and recovery from orders.json.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-store-"));
process.env.STUDIO_DATA_DIR = dataDir;
process.env.STUDIO_DRAFT = "1";

const store = await import("./orderStore.js");
const { simVisualService, simVoices } = await import("./simServices.js");
const { modelReadyImage } = await import("./media.js");
const { contentKey } = await import("./hybridPipeline.js");
type Board = import("./hybridScript.js").Board;

const board = JSON.parse(await fs.readFile("server/fixtures/board_uz.json", "utf8")) as Board;
const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, usd: 0.08 };

function sim(id: string, opts: { board?: Board } = {}) {
  const visual = simVisualService();
  let writes = 0;
  const ctx = store.liveCtx(id, {
    visual,
    voices: simVoices([]),
    writeBoard: async () => { writes++; return { board: structuredClone(opts.board ?? board), usage, model: "sim" }; },
    prepareRef: (f) => modelReadyImage(f, path.join(dataDir, "refs")),
    music: async () => undefined,
    ensureSounds: async (names) => names,
    checkImageRoom: async () => undefined,
    syncCost: async () => undefined,
    draft: true,
  });
  return { ctx, visual, writes: () => writes };
}

const create = (autoApprove = false) => store.createOrder({ topic: "Toʻy kreditga", language: "uz", autoApprove });
const get = (id: string) => store.getOrder(id)!;
const framesOf = (id: string) => get(id).scenes.map((s) => s.frame && { path: s.frame.localPath, sha: s.frame.sha256 });

test.after(async () => { await store.flushOrders(); await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 5 }); });

test("stage 1: the script only, then a stop; edits are saved on the server; regenerate writes anew", async () => {
  const o = create();
  assert.equal(o.status, "generating_script");
  assert.equal(o.autoApprove, false);
  const s = sim(o.id);
  assert.equal(await store.startRun(o.id, s.ctx), "awaiting_script_approval");
  assert.equal(s.visual.log.frames.length, 0, "no frame before the script is approved");
  assert.equal(get(o.id).lastStage, "script");
  const view = store.orderView(get(o.id));
  assert.equal(view.captions.length, 11);
  assert.ok(view.captions.some((c) => /[ÖĞŞÇ]/.test(c)), "subtitles in the 2027 letters");

  // Owner edits: line, speaker + type (on-screen follows), emotion the hero lacks → neutral.
  const before = get(o.id).scenes;
  const broll = before.findIndex((x) => x.shotMode === "broll_motion");
  store.editScript(o.id, [
    { index: 0, line: "Toʻy — bir kun, qarz — besh yil." },
    { index: broll, speaker: "daughter", shotMode: "talking_closeup", emotion: "pride" },
    { index: 2, visualPromptEn: "A crowded wedding hall in Tashkent, wide shot", motionPromptEn: "slow push in" },
  ]);
  const after = get(o.id).scenes;
  assert.equal(after[0].line, "Toʻy — bir kun, qarz — besh yil.");
  assert.equal(after[broll].shotMode, "talking_closeup");
  assert.deepEqual(after[broll].onScreen, ["daughter"]);
  assert.equal(after[broll].emotion, "neutral");
  assert.equal(after[2].visualPromptEn, "A crowded wedding hall in Tashkent, wide shot");
  assert.equal(get(o.id).meta?.ownerEdits, 3);
  // Unsaved edits are checked as typed: a too long talking line shows up, nothing is saved.
  const pv = store.previewScript(o.id, [{ index: 10, line: "Qoʻshnilar bir kecha gapiradi. Qarz besh yil gapiradi, aka." }]);
  assert.ok(pv.lineSec[10] > 3.5);
  assert.ok(pv.check!.blocking.some((t) => /Сцена 11: говорящий план MAGI-2/.test(t)), pv.check!.blocking.join("\n"));
  assert.notEqual(get(o.id).scenes[10].line, "Qoʻshnilar bir kecha gapiradi. Qarz besh yil gapiradi, aka.");
  assert.deepEqual(store.orderView(get(o.id)).lineLimits, { talking: [2, 3.5], brollMax: 4.5 });
  await store.flushOrders();
  const disk = JSON.parse(await fs.readFile(path.join(dataDir, "orders.json"), "utf8")) as Array<{ id: string; scenes: Array<{ line: string }> }>;
  assert.equal(disk.find((x) => x.id === o.id)!.scenes[0].line, "Toʻy — bir kun, qarz — besh yil.", "edits persisted to orders.json");

  store.regenerateScript(o.id);
  assert.equal(get(o.id).status, "generating_script");
  assert.equal(await store.startRun(o.id, s.ctx), "awaiting_script_approval");
  assert.equal(s.writes(), 2);
  assert.notEqual(get(o.id).scenes[0].line, "Toʻy — bir kun, qarz — besh yil.", "the new script replaces the edited one");
  assert.equal(get(o.id).meta?.ownerEdits ?? 0, 0);
});

test("full staged cycle: approve script → frames stop → one-frame redraw → upload → approve frames → video; double clicks are refused", async () => {
  const o = create();
  const s = sim(o.id);
  await store.startRun(o.id, s.ctx);

  // Wrong order of actions is refused before money moves.
  assert.throws(() => store.approveFrames(o.id), /состоянии/);
  assert.throws(() => store.regenerateFrame(o.id, 0), /состоянии/);

  store.approveScript(o.id);
  assert.equal(get(o.id).status, "generating_frames");
  assert.throws(() => store.approveScript(o.id), /состоянии/, "second click on approve");
  const runA = store.startRun(o.id, s.ctx);
  await assert.rejects(store.startRun(o.id, s.ctx), /в работе/, "a second run of the same order never starts");
  assert.throws(() => store.editScript(o.id, [{ index: 0, line: "x" }]), /в работе/);
  assert.equal(get(o.id).inProgress, true);
  assert.equal(await runA, "awaiting_frames_approval");
  assert.equal(get(o.id).inProgress, false);
  assert.equal(s.visual.log.frames.length, 11);
  assert.equal(s.visual.log.clips.length, 0, "no clip before the frames are approved");
  assert.match(get(o.id).stageMessage, /≈ \$/);
  const est = store.orderView(get(o.id)).mediaEstimate!;
  assert.ok(est.totalUsd > 0.5 && est.lines.length >= 2, JSON.stringify(est));

  // Redraw one frame (same prompt): only that scene is bought again.
  const was = framesOf(o.id);
  store.regenerateFrame(o.id, 3);
  assert.equal(await store.startRun(o.id, s.ctx), "awaiting_frames_approval");
  assert.equal(s.visual.log.frames.length, 12);
  const now = framesOf(o.id);
  for (let i = 0; i < 11; i++) {
    if (i === 3) assert.notEqual(now[i]!.path, was[i]!.path, "scene 4 redrawn");
    else assert.deepEqual(now[i], was[i], `scene ${i + 1} untouched`);
  }
  // With a new description.
  store.regenerateFrame(o.id, 5, { visualPromptEn: "A bank office in Chilonzor, a pen on a loan contract" });
  await store.startRun(o.id, s.ctx);
  assert.equal(s.visual.log.frames.length, 13);
  assert.match(s.visual.log.frames.at(-1)!.prompt, /Chilonzor/);
  assert.equal(get(o.id).scenes[5].visualPromptEn, "A bank office in Chilonzor, a pen on a loan contract");

  // The owner's own picture for scene 1 survives the next run.
  const png = await fs.readFile(get(o.id).scenes[0].frame!.localPath);
  await store.uploadFrame(o.id, 0, png);
  assert.equal(get(o.id).scenes[0].frame!.source, "upload");
  assert.equal(get(o.id).scenes[0].frame!.width, 1080);

  store.approveFrames(o.id);
  assert.throws(() => store.approveFrames(o.id), /состоянии/);
  assert.equal(await store.startRun(o.id, s.ctx), "completed");
  assert.equal(s.visual.log.frames.length, 13, "no frame bought after approval");
  assert.equal(s.visual.log.clips.length, 11);
  const done = get(o.id);
  assert.equal(done.lastStage, "media");
  assert.equal(done.scenes[0].frame!.source, "upload");
  assert.ok(done.output?.ready);
  assert.equal(done.output!.downloadUrl, `/api/hybrid/orders/${o.id}/download`);

  // Reshoot one scene: same approved frame, one new clip.
  const frame2 = done.scenes[2].frame!.localPath;
  store.reshootScene(o.id, 2);
  assert.equal(await store.startRun(o.id, s.ctx), "completed");
  assert.equal(s.visual.log.clips.length, 12);
  assert.equal(s.visual.log.frames.length, 13);
  assert.equal(get(o.id).scenes[2].frame!.localPath, frame2);
});

test("autoApprove runs straight to the video; it stops at stop 1 when the check blocks", async () => {
  const o = create(true);
  const s = sim(o.id);
  assert.equal(await store.startRun(o.id, s.ctx), "completed");
  assert.equal(get(o.id).scriptApproved && get(o.id).storyboardApproved, true);

  const bad = structuredClone(board);
  bad.scenes = bad.scenes.slice(0, 2);
  const o2 = create(true);
  const s2 = sim(o2.id, { board: bad });
  assert.equal(await store.startRun(o2.id, s2.ctx), "awaiting_script_approval");
  assert.equal(s2.visual.log.frames.length, 0, "a blocked script buys nothing even in full auto");
});

test("recovery from orders.json: lock released, a cut run becomes «failed» and «Продолжить» reuses the paid frames", async () => {
  const o = create();
  const s = sim(o.id);
  await store.startRun(o.id, s.ctx);
  store.approveScript(o.id);
  await store.startRun(o.id, s.ctx);
  const paid = framesOf(o.id);
  // Simulate a crash mid-media: the run was going when the server died.
  store.approveFrames(o.id);
  await store.flushOrders();
  const file = path.join(dataDir, "orders.json");
  const list = JSON.parse(await fs.readFile(file, "utf8")) as Array<Record<string, unknown>>;
  const row = list.find((x) => x.id === o.id)!;
  row.inProgress = true;
  delete row.autoApprove;
  await fs.writeFile(file, JSON.stringify(list));

  await store.initOrderStore();
  const back = get(o.id);
  assert.equal(back.status, "failed");
  assert.equal(back.failedStatus, "generating_media");
  assert.equal(back.inProgress, false);
  assert.equal(back.autoApprove, false);
  assert.deepEqual(framesOf(o.id), paid);

  store.resumeOrder(o.id);
  assert.equal(get(o.id).status, "generating_media");
  const s2 = sim(o.id);
  assert.equal(await store.startRun(o.id, s2.ctx), "completed");
  assert.equal(s2.visual.log.frames.length, 0, "frames already paid are reused");
  assert.equal(s2.visual.log.clips.length, 11);
});

test("a failed step keeps the last stage and what was paid; the content key ignores nothing the frame depends on", async () => {
  const o = create();
  const s = sim(o.id);
  await store.startRun(o.id, s.ctx);
  store.approveScript(o.id);
  const boom = store.liveCtx(o.id, { ...s.ctx, visual: { ...s.visual, generateKeyframe: async () => { throw Error("sim outage"); } } });
  assert.equal(await store.startRun(o.id, boom), "failed");
  const f = get(o.id);
  assert.equal(f.failedStatus, "generating_frames");
  assert.equal(f.scriptApproved, true, "the approved script is kept");
  assert.equal(f.inProgress, false);
  const sc = f.scenes[0];
  assert.notEqual(contentKey(sc, f.imageModel), contentKey({ ...sc, redraws: 1 }, f.imageModel));
  assert.equal(contentKey(sc, f.imageModel), contentKey({ ...sc, line: "other words" }, f.imageModel), "a text edit alone does not redraw the frame");
});
