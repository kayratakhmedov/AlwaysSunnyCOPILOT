import test from "node:test";
import assert from "node:assert/strict";
import { duoVoiceIssues, editorialIssues, loglineIssues, toEditorialScenes } from "./editorialCut.js";
import { planBBoard, PLAN_B_FACT } from "./fixtures/planBBoard.js";
import { fixtureBoard, SCRIPT_RENT, SCRIPT_TUTOR, type FixtureScript } from "./fixtures/planBScripts.js";
import { avoidForWriter, hookWarmupIssues, repetitionIssues, type EpisodeLines } from "./scriptQa.js";
import { detectToneViolations } from "./tone.js";
import type { SceneItem, VideoOrder } from "./types.js";

const tone = (text: string, lang: "ru" | "uz") =>
  detectToneViolations([{ ruNarration: lang === "ru" ? text : "", uzNarration: lang === "uz" ? text : "" } as SceneItem]);

const lines = (sc: SceneItem[]): EpisodeLines => ({ ru: sc.map((s) => s.ruNarration), uz: sc.map((s) => s.uzNarration) });
const wedding = () => toEditorialScenes(planBBoard() as never);
const scenesOf = (s: FixtureScript) => toEditorialScenes(fixtureBoard(s) as never);
const brief = (s: FixtureScript, scenes: SceneItem[]) =>
  ({ topic: s.topic, theses: "", coreMessage: "", verifiedFacts: [s.fact], durationMode: "standard", scenes } as unknown as VideoOrder);

test("three different «План Б» scripts pass every studio gate, each against the others as past episodes", () => {
  const all = [wedding(), scenesOf(SCRIPT_RENT), scenesOf(SCRIPT_TUTOR)];
  for (const [i, s] of [SCRIPT_RENT, SCRIPT_TUTOR].entries()) {
    const scenes = all[i + 1];
    const past = all.filter((x) => x !== scenes).map(lines);
    assert.deepEqual(editorialIssues(brief(s, scenes), scenes, past), [], s.topic);
    assert.deepEqual(loglineIssues(fixtureBoard(s) as never, scenes), [], s.topic);
  }
  // Variety the viewer sees: different heroes, openers, joke turns, endings.
  assert.equal(new Set(all.map((sc) => sc[0].speakerRuId)).size, 3);
  assert.equal(new Set(all.map((sc) => sc.at(-1)!.ruNarration)).size, 3);
  assert.equal(new Set([PLAN_B_FACT, SCRIPT_RENT.fact, SCRIPT_TUTOR.fact]).size, 3);
});

test("a hook that warms up instead of arguing is caught in both languages", () => {
  for (const [ru, uz] of [
    ["Сегодня поговорим о свадьбах.", "To‘y haqida."], ["Привет! Свадьба без тысячи гостей — позор?", "Salom!"],
    ["Многие считают, что свадьба — это святое.", "To‘y."], ["Свадьба.", "Assalomu alaykum, do‘stlar!"],
    ["Свадьба.", "Bugun to‘y haqida gaplashamiz."], ["Свадьба.", "Ko‘pchilik o‘ylaydi, to‘y muqaddas."],
  ]) assert.equal(hookWarmupIssues([{ ruNarration: ru, uzNarration: uz }]).length, 1, ru + " / " + uz);
  assert.deepEqual(hookWarmupIssues(wedding()), []);
  // The apostrophe the writer types does not hide the warm-up.
  assert.equal(hookWarmupIssues([{ ruNarration: "Свадьба.", uzNarration: "Ko'pchilik o'ylaydi, to'y muqaddas." }]).length, 1);
});

test("an episode that reuses the phrases and turns of past episodes is caught, a new one is not", () => {
  const w = wedding();
  assert.match(repetitionIssues(w, [lines(w)]).join(" "), /Повторы из прошлых выпусков/);
  assert.match(repetitionIssues(w, [lines(w), lines(w)]).join(" "), /Те же ходы/);
  assert.deepEqual(repetitionIssues(scenesOf(SCRIPT_TUTOR), [lines(scenesOf(SCRIPT_RENT)), lines(w)]), []);
  assert.deepEqual(repetitionIssues(w, []), [], "the first episode has nothing to repeat");
  // The gate blocks approval of a re-run of the same script.
  const o = { ...brief({ ...SCRIPT_RENT, topic: "Свадьба в долг", fact: PLAN_B_FACT }, w) } as VideoOrder;
  assert.match(editorialIssues(o, w, [lines(w)]).join(" "), /Повторы/);
  // The writer is told what was already said.
  const avoid = avoidForWriter([lines(w)]);
  assert.match(avoid, /НЕ ПОВТОРЯЙ/);
  assert.match(avoid, /А вы бы пошли на свадьбу без плова\?/);
  assert.equal(avoidForWriter([]), "");
});

test("lectures, shaming and bookish lines are caught in RU and UZ; the fixture scripts stay clean", () => {
  for (const t of ["Как не стыдно так тратить!", "Пора бы понять, что это долг.", "Каждый должен считать деньги.", "Надо уважать старших.",
    "Следует отметить, что свадьба дорогая.", "На сегодняшний день цены выросли."])
    assert.ok(tone(t, "ru").length, t);
  for (const t of ["Uyalsangiz-chi!", "Har birimiz pulni hisoblashimiz kerak.", "Kattalarni hurmat qilish kerak.",
    "To‘y xarajatlari yuzasidan aytish lozim.", "Tejash maqsadida kam mehmon chaqiramiz."])
    assert.ok(tone(t, "uz").length, t);
  for (const s of [SCRIPT_RENT, SCRIPT_TUTOR]) for (const [, , , , ru, uz] of s.rows) {
    assert.deepEqual(tone(ru, "ru"), [], ru);
    assert.deepEqual(tone(uz, "uz"), [], uz);
  }
});

test("the argument sounds like two people: a pair of one sex and close age is stopped before voicing", () => {
  const pair = (a: string, b: string) => toEditorialScenes(planBBoard(undefined, [a, b]) as never);
  assert.deepEqual(duoVoiceIssues(pair("P08", "P03")), [], "man 51 / woman 21");
  assert.deepEqual(duoVoiceIssues(pair("P05", "P10")), [], "woman 29 / man 70");
  assert.deepEqual(duoVoiceIssues(pair("P02", "P07")), [], "boy 17 / woman 43");
  assert.match(duoVoiceIssues(pair("P04", "P06")).join(), /похожи/, "two men 23 and 35");
  assert.match(duoVoiceIssues(pair("P03", "P05")).join(), /монолог/, "two women 21 and 29");
  assert.match(duoVoiceIssues(pair("P08", "P08")).join(), /один и тот же/);
});
