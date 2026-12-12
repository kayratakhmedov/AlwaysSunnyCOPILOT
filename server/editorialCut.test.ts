import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { editorialIssues, loglineIssues, toEditorialScenes } from "./editorialCut.js";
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
