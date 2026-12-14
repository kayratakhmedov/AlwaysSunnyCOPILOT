import test from "node:test";
import assert from "node:assert/strict";
import { beatSeconds, estimateSpeechSec, hybridEstimate, hybridIssues, hybridRoute, toHybridScenes, HYBRID_BROLL_MODEL, HYBRID_TALK_MODEL } from "./hybridScript.js";
import { HYBRID_BOARD } from "./fixtures/hybridBoard.js";

const meta = (b = HYBRID_BOARD) => ({ hookSummary: b.hookSummary, oneLinePremise: b.oneLinePremise, locationsList: b.locationsList });

test("a well-built hybrid beat sheet passes every studio check", () => {
  const scenes = toHybridScenes(HYBRID_BOARD);
  assert.deepEqual(hybridIssues(scenes, meta()), []);
  assert.equal(scenes[0].hybrid?.speakerId, "MADINA");
  assert.equal(scenes[3].hybrid?.speakerId, "P08", "Rustam is P08");
  assert.ok(scenes.every((s) => !s.hybrid?.badgeText), "the writer's badges are dropped: the screen stays clean");
});

test("routing: b-roll on Wan 2.2 ultra-fast 5 or 8 s, talking on MAGI-2 at least 4 s", () => {
  assert.deepEqual(hybridRoute("broll_motion", 3.1), { modelId: HYBRID_BROLL_MODEL, seconds: 5, usd: 0.1 });
  assert.deepEqual(hybridRoute("broll_motion", 4.8), { modelId: HYBRID_BROLL_MODEL, seconds: 5, usd: 0.1 });
  assert.deepEqual(hybridRoute("broll_motion", 4.81), { modelId: HYBRID_BROLL_MODEL, seconds: 8, usd: 0.16 });
  assert.deepEqual(hybridRoute("talking_closeup", 2.2), { modelId: HYBRID_TALK_MODEL, seconds: 4, usd: 0.32 });
  assert.deepEqual(hybridRoute("talking_closeup", 5.01), { modelId: HYBRID_TALK_MODEL, seconds: 6, usd: 0.48 });
});

test("the studio catches the owner's structural rules", () => {
  const scenes = toHybridScenes(HYBRID_BOARD);
  const broken = scenes.map((s, i) => (i === 2 ? { ...s, hybrid: { ...s.hybrid!, location: "bank office", motionPromptEn: "camera does not move " + s.hybrid!.motionPromptEn } } : s));
  broken[2] = { ...broken[2], hybrid: { ...broken[2].hybrid!, visualPromptEn: "a round portrait sticker of the woman over the courtyard" } };
  const issues = hybridIssues(broken, meta()).join(" ");
  assert.match(issues, /отрицание/);
  assert.match(issues, /наклеек/);
  const three = scenes.map((s, i) => (i >= 4 && i <= 6 ? { ...s, hybrid: { ...s.hybrid!, location: "kitchen" } } : s));
  assert.match(hybridIssues(three, meta()).join(" "), /третья сцена подряд/);
  const long = scenes.map((s, i) => (i === 1 ? { ...s, ruNarration: "раз два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать" } : s));
  assert.match(hybridIssues(long, meta()).join(" "), /не больше 18/);
  const noTalk = scenes.map((s) => ({ ...s, hybrid: { ...s.hybrid!, shotMode: "broll_motion" as const } }));
  assert.match(hybridIssues(noTalk, meta()).join(" "), /Говорящих крупных планов 0/);
  const closeBroll = scenes.map((s, i) => (i === 1 ? { ...s, hybrid: { ...s.hybrid!, visualPromptEn: "a close-up of a woman crying at the bank" } } : s));
  assert.match(hybridIssues(closeBroll, meta()).join(" "), /общем плане или со спины/);
  assert.match(hybridIssues(scenes, { ...meta(), oneLinePremise: "" }).join(" "), /oneLinePremise/);
});

test("estimate: about a third of a minute on MAGI-2, the rest on Wan, every frame drawn once", () => {
  const scenes = toHybridScenes(HYBRID_BOARD);
  const total = scenes.reduce((a, s) => a + beatSeconds(s), 0);
  assert.ok(total >= 42 && total <= 65, `speech ${total}`);
  const est = hybridEstimate(scenes);
  assert.ok(est.totalUsd > 2 && est.totalUsd < 5, `total ${est.totalUsd}`);
  assert.match(est.note, /MAGI-2/);
  assert.ok(estimateSpeechSec("Пять лет — это сколько платежей?") > 1.5 && estimateSpeechSec("Пять лет — это сколько платежей?") < 2.3);
});
