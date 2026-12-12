import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { editorialIssues, loglineIssues, paidIllustrations, toEditorialScenes } from "./editorialCut.js";
import { renderEditorialPanel } from "./editorialRender.js";
import { __putOrderForTests, estimateOrderCost, generateWaveSpeedVisuals, getOrder, slotMinSeconds } from "./orderStore.js";
import { selfCheckOrder } from "./orderSelfCheck.js";
import { THINKING_COST_FACTOR } from "./llm.js";
import { probeMedia, renderSharedVisualTrack } from "./videoRenderer.js";
import type { VideoOrder, VisualAssetRecord } from "./types.js";
import type { WaveSpeedVisualService } from "./waveSpeed.js";

const run = promisify(execFile);
function pilot(topic: string, fact: string, allowMotionInsert = false) {
  const scenes = toEditorialScenes({ titleRu: topic, titleUz: topic, conflictRu: "", payoffRu: "", panels:
    (["wide_detail", "reaction", allowMotionInsert ? "motion" : "detail_wide"] as const).map((cut, i) => ({
      cut, ru: i === 0 ? topic : "Что изменилось после этого?", uz: "Bu qanday o‘zgarish?",
      seconds: i === 2 ? 4 : 6, stagingRu: ["Предмет", "Реакция", "Результат"][i],
      imageEn: ["an object in its setting","a clearly visible change","the outcome"][i],
      emotion: "surprised", focusX: 0.7, focusY: 0.4, sfx: "", fact: i === 0 ? 1 : 0,
    })) });
  return { id: "test_illustrated", topic, theses: "", audience: "adults", editorialMode: "auto",
    verifiedFacts: [`ФАКТ: ${fact}`], durationMode: "pilot", productionFormat: "illustrated",
    visualProvider: "wavespeed", allowMotionInsert, imageModel: "google/nano-banana-2.1/edit",
    videoModel: "pruna-ai/p-video-2-pro/reference-to-video", scenes, cost: { thinkingUsd: 0.06, totalUsd: 0.06 },
    outputs: {}, status: "script_ready" } as VideoOrder;
}

test("two unrelated briefs pass; an unrelated opening, unchecked number or extra motion request fails before art", () => {
  for (const topic of ["Победа в шахматах", "Откуда берётся питьевая вода"]) {
    const order = pilot(topic, topic);
    assert.deepEqual(editorialIssues(order, order.scenes), []);
    assert.equal(slotMinSeconds(order, order.scenes[0]), 0);
    order.scenes[0].ruNarration = "Однажды мы стояли на остановке";
    assert.match(editorialIssues(order, order.scenes).join(), /предмет заказа/);
    order.scenes[1].uzNarration = "14 ta";
    assert.match(editorialIssues(order, order.scenes).join(), /UZ: число/);
    order.scenes[1].editorialPanel!.cut = "motion";
    assert.match(editorialIssues(order, order.scenes).join(), /лимит клипов/);
  }
  const order = pilot("Победа в шахматах", "Победа", true);
  order.verifiedFacts = ["НЕ ПРОВЕРЕНО: исход неизвестен"];
  assert.match(editorialIssues(order, order.scenes).join(), /подтверждённый факт/);
  order.scenes[1].editorialPanel!.cut = "motion";
  assert.match(editorialIssues(order, order.scenes).join(), /лимит клипов/);
});

test("a standard 48-second board has 16 views; a scoreboard must reproduce its cited score", () => {
  const order = pilot("Победа Синдарова", "Синдаров выиграл со счётом 2:1.");
  order.durationMode = "standard";
  const first = order.scenes[0];
  order.scenes = Array.from({length:8}, (_,i) => ({...first, index:i, targetSeconds:6,
    visualDirection: `Illustration ${i}`, editorialPanel:{...first.editorialPanel!, cut:i % 2 ? "detail_wide" : "wide_detail"} }));
  order.scenes[0].editorialPanel!.figure = "2:1";
  assert.deepEqual(editorialIssues(order,order.scenes),[]);
  assert.equal(estimateOrderCost(order).baseUsd, Math.round((8 * 0.0396 + 0.07 * THINKING_COST_FACTOR + 48 * 0.0003 + 0.02 * THINKING_COST_FACTOR) * 100) / 100);
  order.scenes[0].editorialPanel!.figure = "1:2";
  assert.match(editorialIssues(order,order.scenes).join(),/экранное число/);
  order.scenes.forEach(s => { s.ruNarration = "Эта победа особенно важна"; });
  assert.match(editorialIssues(order,order.scenes).join(),/участника/);
});

test("paid calls match the quote, stop at the board and reuse results on restart", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-editorial-"));
  const old = process.env.STUDIO_DATA_DIR;
  process.env.STUDIO_DATA_DIR = dir;
  try {
    let images = 0, clips = 0;
    const record = async (p: { destPath: string }, kind: "clip" | "start_frame") => {
      await fs.writeFile(p.destPath, "mock record");
      return { localPath: p.destPath, sha256: "a".repeat(64), kind, source: "wavespeed" } as VisualAssetRecord;
    };
    const service = {
      async generateKeyframe(p: Parameters<WaveSpeedVisualService["generateKeyframe"]>[0]) {
        images++; return record(p, "start_frame");
      },
      async generateMotionClip(p: Parameters<WaveSpeedVisualService["generateMotionClip"]>[0]) {
        clips++; return record(p, "clip");
      }
    } as WaveSpeedVisualService;
    const plain = pilot("Как поступает вода", "Вода поступает");
    const hybrid = pilot("Победа в шахматах", "Победа", true);
    assert.ok(estimateOrderCost(hybrid).baseUsd > estimateOrderCost(plain).baseUsd);
    for (const order of [plain, hybrid]) {
      order.id += order.allowMotionInsert ? "_one" : "_zero";
      __putOrderForTests(order);
      const beforeImages = images, beforeClips = clips;
      assert.equal(await generateWaveSpeedVisuals(order.id, service), "paused_storyboard");
      assert.equal(images - beforeImages, 3);
      assert.equal(clips, beforeClips);
      __putOrderForTests({ ...getOrder(order.id)!, storyboardApproved: true });
      assert.equal(await generateWaveSpeedVisuals(order.id, service), "ready");
      assert.equal(await generateWaveSpeedVisuals(order.id, service), "ready");
      assert.equal(images - beforeImages, 3);
      assert.equal(clips - beforeClips, order.allowMotionInsert ? 1 : 0);
      assert.deepEqual(selfCheckOrder(getOrder(order.id)!, { previsOn: true, final: true }), []);
    }
    const broken = pilot("Водопровод", "Проверено");
    broken.scenes[0].editorialPanel!.cut = "motion";
    __putOrderForTests(broken);
    await assert.rejects(generateWaveSpeedVisuals(broken.id, service), /Превышено/);
    assert.equal(images,6);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
    if (old === undefined) delete process.env.STUDIO_DATA_DIR; else process.env.STUDIO_DATA_DIR = old;
  }
});

test("actual vertical MP4 contains the detail cut and the original cast reaction", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-render-"));
  try {
    const art = path.join(dir,"art.png");
    await run("ffmpeg",["-v","error","-f","lavfi","-i","testsrc2=s=540x960","-frames:v","1","-threads","1",art]);
    const order = pilot("Водопровод", "Вода поступает");
    const scenes = order.scenes.slice(0,2);
    for (const s of scenes) s.visualAssets = { startFrame: { localPath: art } as VisualAssetRecord };
    scenes[0].editorialPanel!.figure = "2:1";
    const media = await renderSharedVisualTrack({ orderDir:dir, scenes, sceneDurations:[1,1] });
    assert.equal(media.isAnimatic,false);
    assert.deepEqual(media.resolvedModes,["illustrated","illustrated"]);
    const p = await probeMedia(media.visualPath);
    assert.deepEqual([p.width,p.height,p.durationSec],[1080,1920,2]);
    const frame = async (t: number) => (await run("ffmpeg",["-v","error","-ss",String(t),"-i",media.visualPath,
      "-frames:v","1","-vf","scale=48:84,format=gray","-f","rawvideo","pipe:1"],{ encoding:"buffer" })).stdout;
    const distance = (a: Buffer,b: Buffer) => a.reduce((n,v,i) => n + Math.abs(v-b[i]),0) / a.length;
    for (const offset of [0,1]) {
      const [a,b,c] = await Promise.all([0.37,0.45,0.56].map(t => frame(offset+t)));
      assert.ok(distance(b,c) > distance(a,b) + 1, "visible edit across the planned cut");
    }
    delete scenes[0].visualAssets;
    await assert.rejects(renderSharedVisualTrack({orderDir:dir,scenes,sceneDurations:[1,1]}),/пропала иллюстрация/);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test("the story must fit one conflict and one payoff, and the board must open on the conflict and close on the payoff", () => {
  const order = pilot("Победа в шахматах", "Победа");
  const say = (i: number, t: string) => { order.scenes[i].ruNarration = t; };
  say(0, "Половина очка решала судьбу турнира."); say(1, "Соперник был сильнее по рейтингу."); say(2, "Что изменилось после этого?");
  const good = { conflictRu: "Половина очка решала, кто заберёт турнир у фаворита.", payoffRu: "Решающая ничья принесла турнир, а рейтинг больше ничего не значил." };
  say(2, "Решающая ничья: турнир наш.");
  assert.deepEqual(loglineIssues(good, order.scenes), []);
  assert.match(loglineIssues(undefined, order.scenes).join(), /Конфликт/);
  assert.match(loglineIssues({ ...good, payoffRu: "Он выиграл. Потом все праздновали." }, order.scenes).join(), /Развязку/);
  assert.match(loglineIssues({ ...good, conflictRu: "Кто приготовит лучший плов в махалле." }, order.scenes).join(), /не ставят заявленный конфликт/);
  assert.match(loglineIssues({ ...good, payoffRu: "Зрители разошлись по домам довольными." }, order.scenes).join(), /не приходят к заявленной развязке/);
});

test("six-beat grammar: a loop reuses the first art for free; long hooks and calls to action are stopped before art", () => {
  const panel = (i: number, extra: object = {}) => ({ cut: i % 2 ? "detail_wide" : "wide_detail", ru: `Реплика ${i}`, uz: `Satr ${i}`, seconds: 6,
    stagingRu: `Образ ${i}`, imageEn: `image ${i}`, emotion: "calm", focusX: 0.3, focusY: 0.4, sfx: "", fact: 0, figure: "", ...extra });
  const board = { titleRu: "t", titleUz: "t", conflictRu: "", payoffRu: "",
    panels: [panel(0, { figure: "2:1", fact: 1 }), panel(1), panel(2), { ...panel(3, { cut: "detail_wide" }), loop: true }] } as never;
  const scenes = toEditorialScenes(board);
  const last = scenes[3];
  assert.equal(last.editorialPanel?.loop, true);
  assert.equal(last.visualDirection, scenes[0].visualDirection);
  assert.equal(last.editorialPanel?.figure, "2:1");
  assert.equal(last.editorialPanel?.cut, "hold");
  assert.equal(paidIllustrations(scenes), 3, "the loop buys no art");
  const order = pilot("Победа в шахматах", "Победа 2:1");
  order.scenes = scenes.map((s) => ({ ...s, targetSeconds: s.editorialPanel?.cut === "hold" ? 4 : 5, ruNarration: "Победа в шахматах", uzNarration: "G‘alaba" }));
  assert.ok(!editorialIssues(order, order.scenes).some((i) => /самостоятельный/.test(i)), "the repeated picture of a loop is allowed");
  assert.equal(estimateOrderCost(order).baseUsd < estimateOrderCost({ ...order, scenes: order.scenes.map((s) => ({ ...s, editorialPanel: { ...s.editorialPanel!, loop: false } })) }).baseUsd, true);
  // A loop anywhere but last, or back to a reaction, is not a loop.
  const early = toEditorialScenes({ ...(board as object), panels: [panel(0), { ...panel(1), loop: true }, panel(2)] } as never);
  assert.equal(early[1].editorialPanel?.loop, undefined);
  const onReaction = toEditorialScenes({ ...(board as object), panels: [panel(0, { cut: "reaction" }), panel(1), { ...panel(2), loop: true }] } as never);
  assert.equal(onReaction[2].editorialPanel?.loop, undefined);
  order.scenes[0].ruNarration = "Этот тихий парень из Ташкента сделал то, чего не ждал от него никто в огромном зале.";
  assert.match(editorialIssues(order, order.scenes).join(), /Хук/);
  order.scenes[0].ruNarration = "Победа в шахматах.";
  order.scenes[3].ruNarration = "Подписывайтесь, чтобы не пропустить!";
  assert.match(editorialIssues(order, order.scenes).join(), /без призывов/);
  order.scenes[3].ruNarration = "Победа в шахматах.";
  order.scenes[3].uzNarration = "Kanalga obuna bo‘ling!";
  assert.match(editorialIssues(order, order.scenes).join(), /без призывов/);
});

test("the loop panel ends on exactly the first frame of the episode; the cover shows its figure from frame 0", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "loop-"));
  const art = path.join(dir, "art.png");
  await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=540x960", "-frames:v", "1", "-threads", "1", art]);
  const first = { cut: "wide_detail", focusX: 0.3, focusY: 0.6, emotion: "calm", fact: 1, figure: "2:1" } as const;
  await renderEditorialPanel(first, art, 2, path.join(dir, "first.mp4"), 1, { first: true });
  await renderEditorialPanel({ ...first, cut: "hold", loop: true }, art, 2, path.join(dir, "loop.mp4"), 1, { opening: first });
  const frame = async (file: string, at: "first" | "last", out: string) => {
    await run("ffmpeg", ["-v", "error", ...(at === "last" ? ["-sseof", "-0.05"] : []), "-i", path.join(dir, file), "-frames:v", "1", "-update", "1", path.join(dir, out)]);
    return path.join(dir, out);
  };
  const ssim = async (x: string, y: string) => {
    const { stderr } = await run("ffmpeg", ["-v", "info", "-i", x, "-i", y, "-lavfi", "ssim", "-f", "null", "-"]);
    return Number(/All:([\d.]+)/.exec(stderr)?.[1]);
  };
  const start = await frame("first.mp4", "first", "a.png");
  const end = await ssim(start, await frame("loop.mp4", "last", "b.png"));
  const away = await ssim(start, await frame("loop.mp4", "first", "c.png"));
  // Encoder noise keeps a perfect match a little under 1; the close view the loop starts from is far lower.
  assert.ok(end > 0.95 && end - away > 0.1, `loop end ${end}, loop start ${away}`);
  await renderEditorialPanel({ ...first, figure: undefined }, art, 2, path.join(dir, "bare.mp4"), 1, { first: true });
  // Where the figure sits: the cover differs from a figure-less render there at frame 0.
  const box = async (x: string, y: string) => {
    const { stderr } = await run("ffmpeg", ["-v", "info", "-i", x, "-i", y, "-lavfi", "[0]crop=300:140:72:248[a];[1]crop=300:140:72:248[b];[a][b]ssim", "-f", "null", "-"]);
    return Number(/All:([\d.]+)/.exec(stderr)?.[1]);
  };
  const bare = await box(start, await frame("bare.mp4", "first", "d.png"));
  assert.ok(bare < 0.85, `frame 0 of the cover carries the figure (box SSIM ${bare})`);
});
