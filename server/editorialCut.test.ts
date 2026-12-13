import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { editorialIssues, loglineIssues, paidIllustrations, toEditorialScenes } from "./editorialCut.js";
import { PLAN_B_FACT, PLAN_B_ROWS, planBBoard, type PlanBRow } from "./fixtures/planBBoard.js";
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

const FACT = PLAN_B_FACT;
type P = PlanBRow;
const DUO = PLAN_B_ROWS;
function duo(rows: P[] = DUO, ids: [string, string] = ["P08", "P03"]) {
  const scenes = toEditorialScenes(planBBoard(rows, ids) as never);
  return { ...pilot("Свадьба в долг", FACT.replace(/^ФАКТ: /, "")), durationMode: "standard", scenes } as VideoOrder;
}

test("«План Б» board: two pool heroes, six parts in order, 45–115 s — passes; any topic, no hard-coded theme", () => {
  const order = duo();
  assert.deepEqual(editorialIssues(order, order.scenes), []);
  assert.deepEqual(loglineIssues(planBBoard(), order.scenes), []);
  assert.deepEqual(order.scenes.map((s) => s.speakerRuId).slice(0, 2), ["P08", "P03"]);
  assert.equal(order.scenes[0].speakerUzId, "P08", "a hero speaks both languages in their own voice");
  assert.deepEqual(order.scenes[0].visibleIds, ["P08", "P03"], "the cover shows both heroes");
  assert.equal(order.scenes[12].editorialPanel?.pauseBefore, true);
  assert.equal(slotMinSeconds(order, order.scenes[0]), 0);
  // A question for the comments is the format's ending, not a forbidden call to action.
  order.scenes[13].ruNarration = "Напишите в комментариях: а вы бы пошли на свадьбу без плова?";
  assert.ok(!editorialIssues(order, order.scenes).some((i) => /призыв/.test(i)));
});

test("«План Б» board: every broken rule is caught before any art is bought", (t) => {
  // The fact desk is off by default (owner, 2026-12-13); these rules are its own.
  process.env.STUDIO_FACTCHECK = "on";
  t.after(() => { delete process.env.STUDIO_FACTCHECK; });
  const fails = (rows: P[], re: RegExp, ids?: [string, string]) => {
    const o = duo(rows, ids);
    assert.match(editorialIssues(o, o.scenes).join(" "), re);
  };
  const edit = (i: number, k: number, v: unknown) => DUO.map((r, j) => (j === i ? Object.assign([...r], { [k]: v }) as P : r));
  fails(edit(13, 4, "Подпишитесь, чтобы не пропустить!"), /без призывов/);
  fails(edit(13, 5, "Kanalga obuna bo‘ling."), /без призывов/);
  fails(edit(13, 4, "Решайте сами."), /открытый вопрос/);
  fails(edit(1, 4, "Позор — это долг на пять лет."), /встречным вопросом/);
  fails(edit(0, 1, 2), /открывает герой 1/);
  fails([DUO[0], DUO[1], DUO[5], DUO[2], ...DUO.slice(6)], /по порядку/);
  fails(DUO.filter((r) => r[0] !== "math"), /Нет частей: бытовая математика/);
  fails(edit(3, 4, "Ну это же глупость — так думать."), /насмешка/);
  fails(DUO.slice(0, 7).concat([DUO[13]]), /от 45 до 115/);
  fails(DUO.map((r) => Object.assign([...r], { 3: r[3] + 2 }) as P).map((r) => (r[2] === "hold" ? r : r)), /По расчёту голоса|один ракурс/);
  fails(edit(0, 3, 4), /один ракурс держится 2–3 с/);
  fails(edit(2, 6, { focusX: 0.95 }), /под интерфейсом площадок/);
  fails(edit(2, 6, { focusY: 0.9 }), /под интерфейсом площадок/);
  fails(edit(3, 6, { pauseBefore: true }), /одна на выпуск/);
  fails(DUO, /разные люди/, ["P08", "P08"]);
  fails(DUO, /не из пула/, ["MASHA", "P03"]);
  fails(DUO.map((r) => (r[1] === 1 ? Object.assign([...r], { 4: "Да.", 5: "Ha." }) as P : r)), /почти не говорит/);
  fails(edit(5, 4, "С 2019 года гостей можно звать не больше 300."), /число в реплике/);
  fails(DUO.map((r) => Object.assign([...r], { 6: { ...(r[6] ?? {}), fact: 0, figure: "" } }) as P), /Опорный факт/);
  fails(edit(5, 5, "Ushbu qoida mehmonlar sonini cheklaydi."), /газетное/);
});

test("a scoreboard must reproduce its cited score; the quote counts every paid illustration", (t) => {
  // The fact desk is off by default (owner, 2026-12-13); these rules are its own.
  process.env.STUDIO_FACTCHECK = "on";
  t.after(() => { delete process.env.STUDIO_FACTCHECK; });
  const order = duo();
  assert.equal(order.scenes[5].editorialPanel?.figure, "200");
  assert.deepEqual(editorialIssues(order, order.scenes), []);
  order.scenes[5].editorialPanel!.figure = "300";
  assert.match(editorialIssues(order, order.scenes).join(), /экранное число/);
  assert.equal(paidIllustrations(order.scenes), 20, "14 panels + 6 macro close-ups of the wide/detail pairs");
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

test("«План Б» board: an illustration that draws a hero's face is stopped before the art is paid", () => {
  const order = duo(DUO.map((r, i) => (i === 3 ? Object.assign([...r], { 6: { ...(r[6] ?? {}), imageEn: "Rustam's face, close-up" } }) as P : r)));
  const issues = editorialIssues(order, order.scenes);
  assert.ok(issues.some(i => i.startsWith("План 4") && i.includes("их лица только из листа эмоций")), issues.join("\n"));
});

test("«План Б» board: a focal detail under the Reels/TikTok header or the Reels left edge is stopped before payment", () => {
  for (const [k, v, re] of [["focusY", 0.08, /между 14% и 75% по высоте/], ["focusX", 0.03, /между 6% и 85% по ширине/]] as const) {
    const order = duo(DUO.map((r, i) => (i === 2 ? Object.assign([...r], { 6: { ...(r[6] ?? {}), [k]: v } }) as P : r)));
    assert.ok(editorialIssues(order, order.scenes).some((m) => m.startsWith("План 3") && re.test(m)), k);
  }
});
