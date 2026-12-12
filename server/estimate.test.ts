import assert from "node:assert/strict";
import { test } from "node:test";
import { paidIllustrations, toEditorialScenes } from "./editorialCut.js";
import { PLAN_B_ROWS, planBBoard, type PlanBRow } from "./fixtures/planBBoard.js";
import { THINKING_COST_FACTOR } from "./llm.js";
import { azureTtsUsdPerMChars, estimateOrderCost, illustrationPriceUsd, voiceCharacters } from "./orderStore.js";
import { estimateClipPriceUsd, estimateImagePriceUsd, resolveWaveSpeedVideoModel, WAVESPEED_IMAGE_MODELS } from "./waveSpeed.js";
import type { VideoOrder } from "./types.js";

function order(rows: PlanBRow[] = PLAN_B_ROWS, extra: Partial<VideoOrder> = {}): VideoOrder {
  return { productionFormat: "illustrated", visualProvider: "wavespeed", imageModel: "google/nano-banana-2.1/edit",
    scenes: toEditorialScenes(planBBoard(rows) as never), cost: { thinkingUsd: 0, totalUsd: 0 }, ...extra } as unknown as VideoOrder;
}
const withEnv = <T>(vars: Record<string, string | undefined>, f: () => T): T => {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  try { return f(); } finally { for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
};

test("illustrated estimate = art (2K, per reference) + audit + music + Azure voice; reserve 30%", () => {
  withEnv({ WAVESPEED_SOUND: undefined, WAVESPEED_MUSIC: undefined, AZURE_TTS_USD_PER_M_CHARS: undefined }, () => {
    const o = order();
    const est = estimateOrderCost(o);
    const seconds = o.scenes.reduce((a, s) => a + s.targetSeconds, 0);
    const art = paidIllustrations(o.scenes) * 0.062;
    const music = seconds * 0.0003 + 0.02 * THINKING_COST_FACTOR;
    const audit = 0.07 * THINKING_COST_FACTOR + music;
    const voice = voiceCharacters(o.scenes) / 1e6 * 30;
    const total = art + audit + voice;
    assert.equal(azureTtsUsdPerMChars(), 30);
    assert.equal(est.baseUsd, Math.round(total * 100) / 100);
    assert.equal(est.withReserveUsd, Math.round(total * 1.3 * 100) / 100);
    assert.ok(voiceCharacters(o.scenes) > 1000, "both languages are counted");
    assert.match(est.note, /Озвучка Azure ≈ \$/);
  });
});

test("illustrated estimate: a motion insert adds its clip by the model's per-second price; free path pays no art", () => {
  withEnv({ WAVESPEED_SOUND: "off" }, () => {
    const rows = PLAN_B_ROWS.map((r, i) => (i === 6 ? Object.assign([...r], { 2: "motion", 3: 3 }) as PlanBRow : r));
    const o = order(rows, { allowMotionInsert: true, videoModel: "pruna-ai/p-video-2-pro/reference-to-video" } as Partial<VideoOrder>);
    const plain = estimateOrderCost(order()).baseUsd;
    const model = resolveWaveSpeedVideoModel(o.videoModel);
    const withInsert = estimateOrderCost(o).baseUsd;
    assert.ok(estimateClipPriceUsd(model, 3, 1) > 0.05);
    assert.ok(withInsert >= plain + estimateClipPriceUsd(model, 3, 1) - 0.02, `${withInsert} vs ${plain}`);
    const free = estimateOrderCost({ ...order(), visualProvider: "gradio" } as VideoOrder);
    assert.ok(free.baseUsd < estimateOrderCost(order()).baseUsd, "no paid art on the free path");
  });
});

test("Azure rate is configurable; a wrong value falls back to the conservative default", () => {
  assert.equal(withEnv({ AZURE_TTS_USD_PER_M_CHARS: "16" }, azureTtsUsdPerMChars), 16);
  assert.equal(withEnv({ AZURE_TTS_USD_PER_M_CHARS: "-3" }, azureTtsUsdPerMChars), 30);
  assert.equal(withEnv({ AZURE_TTS_USD_PER_M_CHARS: "abc" }, azureTtsUsdPerMChars), 30);
});

test("image estimate is never below the live (sale) quote at any tier: the owner never approves less than is billed", () => {
  const nano = WAVESPEED_IMAGE_MODELS["google/nano-banana-2.1/edit"];
  const sale: Record<string, number> = { "1k": 0.036, "2k": 0.054, "4k": 0.1215 };
  for (const [w, h, tier] of [[1080, 1920, "1k"], [1620, 2880, "2k"], [2160, 3840, "4k"]] as const)
    for (const refs of [0, 1, 3, 14]) {
      const live = sale[tier] + 0.0018 * refs;
      const est = estimateImagePriceUsd(nano, { width: w, height: h, refs });
      assert.ok(est >= live && est <= live * 1.25, `${tier} refs=${refs}: estimate ${est} vs live ${live}`);
    }
  assert.equal(illustrationPriceUsd("google/nano-banana-2.1/edit").toFixed(3), "0.062");
});

test("video clip estimate: per second plus per reference image, monotonic in both", () => {
  const model = resolveWaveSpeedVideoModel("pruna-ai/p-video-2-pro/reference-to-video");
  const a = estimateClipPriceUsd(model, 3, 1), b = estimateClipPriceUsd(model, 6, 1), c = estimateClipPriceUsd(model, 6, 3);
  assert.ok(a > 0 && b > a && c >= b, `${a} ${b} ${c}`);
});
