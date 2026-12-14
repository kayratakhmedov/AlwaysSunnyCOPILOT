import assert from "node:assert/strict";
import { test } from "node:test";
import { brand } from "./brand.js";
import { EDITORIAL_CANVAS } from "./editorialRender.js";
import { editorialIssues, HOOK_MAX_SPOKEN_SEC, toEditorialScenes } from "./editorialCut.js";
import { ART_TEXT_PROMPT_EN, FACE_LOCK_PROMPT_EN } from "./faceLock.js";
import { PLAN_B_FACT, PLAN_B_ROWS, planBBoard, type PlanBRow } from "./fixtures/planBBoard.js";
import { illustrationPriceUsd, illustrationPrompt } from "./orderStore.js";
import { sensitiveTopicHits } from "./tone.js";
import { estimateImagePriceUsd, nanoBananaResolution, WAVESPEED_IMAGE_MODELS } from "./waveSpeed.js";
import type { VideoOrder } from "./types.js";

const scenes = () => toEditorialScenes(planBBoard() as never);
const brief = (topic = "Свадьба в долг", facts = [PLAN_B_FACT]) =>
  ({ topic, theses: "", coreMessage: "", verifiedFacts: facts, durationMode: "standard", scenes: scenes() } as unknown as VideoOrder);

test("image prompt of every illustration: main-cast lock with extras, clean surfaces, light of the place, safe zone, adult brand style", () => {
  for (const s of scenes()) {
    const p = illustrationPrompt(s);
    assert.ok(p.includes(FACE_LOCK_PROMPT_EN));
    assert.match(p, /top 14%.*bottom 25%.*right-hand 15%.*left-hand 6%/);
    assert.ok(p.includes(brand().illustrationStyleEn));
    assert.match(brand().illustrationStyleEn, /adult/);
    assert.match(brand().illustrationStyleEn, /no bright toy colours/);
    // Extras are allowed, the main cast is not; text in the drawing is allowed.
    assert.match(p, /background\/secondary characters only, generic appearances, no resemblance to main cast/);
    assert.ok(p.includes(ART_TEXT_PROMPT_EN));
    assert.doesNotMatch(p, /no gibberish letters|blank signs/);
    // The light follows the place; the style picture no longer decides it.
    assert.match(p, /Lighting and colour temperature follow this place and moment/);
    assert.doesNotMatch(p, /palette and lighting only/);
    assert.doesNotMatch(p, /[А-Яа-яЁё]/, "only English reaches the image model");
  }
});

test("art headroom: the illustration is ordered at the 1.5× camera canvas (Nano Banana 2K), frame-size keyframes stay 1K", () => {
  assert.ok(EDITORIAL_CANVAS.w / 1080 >= 1.35 && EDITORIAL_CANVAS.h / 1920 >= 1.35);
  assert.equal(nanoBananaResolution(EDITORIAL_CANVAS.w, EDITORIAL_CANVAS.h), "2k");
  assert.equal(nanoBananaResolution(1080, 1920), "1k");
  const nano = WAVESPEED_IMAGE_MODELS["google/nano-banana-2.1/edit"];
  assert.equal(nano.buildInput({ prompt: "x", images: [], seed: 1, width: EDITORIAL_CANVAS.w, height: EDITORIAL_CANVAS.h }).resolution, "2k");
  // The estimate follows the tier the request gets (list price + one reference).
  assert.equal(illustrationPriceUsd("google/nano-banana-2.1/edit").toFixed(3), "0.062");
  assert.equal(estimateImagePriceUsd(nano, { width: 1080, height: 1920, refs: 2 }).toFixed(3), "0.044");
  // Qwen takes 256–1536 px a side (live refusal of 1080*1920 on 2026-12-14): every studio canvas is scaled to fit, 9:16 kept.
  const qwen = Object.values(WAVESPEED_IMAGE_MODELS).find((m) => /qwen/i.test(m.id))!;
  assert.equal(qwen.buildInput({ prompt: "x", images: [], seed: 1, width: EDITORIAL_CANVAS.w, height: EDITORIAL_CANVAS.h }).size, "864*1536");
  for (const [w, h] of [[1080, 1920], [720, 1280], [1920, 1080], [3000, 3000], [100, 160], [540, 960]]) {
    const [sw, sh] = String(qwen.buildInput({ prompt: "x", images: [], seed: 1, width: w, height: h }).size).split("*").map(Number);
    assert.ok(sw >= 256 && sw <= 1536 && sh >= 256 && sh <= 1536, `${w}×${h} → ${sw}×${sh}`);
    if (Math.max(w, h) > 256) assert.ok(Math.abs(sw / sh - w / h) < 0.02 || Math.min(w, h) < 256, `aspect of ${w}×${h}`);
  }
});

test("writer gate: the hook is heard within 5 s by the voice estimate", () => {
  assert.deepEqual(editorialIssues(brief(), scenes()), []);
  const long: PlanBRow[] = PLAN_B_ROWS.map((r, i) => (i === 0 ? Object.assign([...r], { 4: "Свадьба без тысячи гостей, без музыкантов, без плова на всю махаллю и без машин — это позор для всей семьи.", 5: "Ming mehmonsiz, sozandalarsiz, butun mahallaga oshsiz va mashinalarsiz to‘y — butun oila uchun uyat." }) as PlanBRow : r));
  const issues = editorialIssues(brief(), toEditorialScenes(planBBoard(long) as never));
  assert.ok(issues.some((m) => m.includes(`за ${HOOK_MAX_SPOKEN_SEC} с`)), issues.join("\n"));
});

test("fact-check gate: a sensitive topic needs two checked facts before the script goes on", (t) => {
  // The fact desk is off by default (owner, 2026-12-13); these rules are its own.
  process.env.STUDIO_FACTCHECK = "on";
  t.after(() => { delete process.env.STUDIO_FACTCHECK; });
  assert.deepEqual(sensitiveTopicHits("Свадьба в долг"), []);
  assert.deepEqual(sensitiveTopicHits("Хиджаб и школа"), ["религия"]);
  assert.deepEqual(sensitiveTopicHits("Saylov va yoshlar"), ["власть и закон"]);
  assert.ok(editorialIssues(brief("Свадьба в долг и развод"), scenes()).some((m) => m.startsWith("Тема чувствительная (семья и пол)")));
  assert.ok(!editorialIssues(brief("Свадьба в долг и развод", [PLAN_B_FACT, "ФАКТ: Второй проверенный факт, 2024 (источник: stat.uz)."]), scenes()).some((m) => m.startsWith("Тема чувствительная")));
});

test("the writer's brief has no hard-coded topic list: any topic passes the same gates", () => {
  for (const topic of ["Свадьба в долг", "Чай только из пиалы", "Машина как статус"]) {
    const issues = editorialIssues(brief(topic), scenes());
    assert.ok(!issues.some((m) => /тем[аы] (не из списка|запрещ)/i.test(m)), topic);
  }
});

test("a refused WaveSpeed job is named by its cause: money is a balance problem, a bad request body is not", async () => {
  const { submitRejection } = await import("./waveSpeed.js");
  const size = submitRejection(400, 'Invalid request body: field "size" 1080*1920 is out of range');
  assert.equal(size.kind, "task");
  assert.match(size.text, /size/);
  assert.equal(submitRejection(402).kind, "balance");
  assert.equal(submitRejection(400, "Please top-up your account").kind, "balance");
});
