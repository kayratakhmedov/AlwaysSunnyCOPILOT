import test from "node:test";
import assert from "node:assert/strict";
import { duoVoiceIssues, editorialIssues, imageDensityIssues, loglineIssues, paidIllustrations, pingPongIssues, toEditorialScenes } from "./editorialCut.js";
import { PLAN_B_ROWS, type PlanBRow } from "./fixtures/planBBoard.js";
import { macroPrompt } from "./orderStore.js";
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

test("a dialogue, not a lecture: long monologues, a slow opening and a closing line by hero 1 are caught", () => {
  const board = (rows: PlanBRow[]) => toEditorialScenes(planBBoard(rows) as never);
  for (const sc of [wedding(), scenesOf(SCRIPT_RENT), scenesOf(SCRIPT_TUTOR)]) assert.deepEqual(pingPongIssues(sc), []);
  // Hero 2 lectures for 15 s: stake, stake, fact in a row.
  const lecture = PLAN_B_ROWS.map((r, i) => (i === 3 || i === 6 ? [r[0], 2, ...r.slice(2)] as PlanBRow : r));
  assert.match(pingPongIssues(board(lecture)).join(), /Лекция: герой 2 говорит/);
  // The first 20 s with one change of speaker only.
  const slow = PLAN_B_ROWS.map((r, i) => (i === 3 ? [r[0], 2, ...r.slice(2)] as PlanBRow : r));
  assert.match(pingPongIssues(board(slow)).join(), /пинг-понг/);
  // Hero 1 has the last word of the conclusion: the argument is not closed.
  const open = PLAN_B_ROWS.map((r, i) => (i === 11 ? PLAN_B_ROWS[12] : i === 12 ? PLAN_B_ROWS[11] : r));
  assert.match(pingPongIssues(board(open)).join(), /афористичной/);
});

test("image density: the quote counts every macro close-up; too few or too many pictures for the length are caught", () => {
  const w = wedding();
  assert.equal(paidIllustrations(w), 20, "14 panels + 6 macro close-ups");
  assert.deepEqual(imageDensityIssues(w), []);
  // A pair without its own macro: a crop of the wide picture is refused.
  const crop = toEditorialScenes({ ...planBBoard(), panels: planBBoard().panels.map((p) => ({ ...p, detailEn: "" })) } as never);
  assert.match(imageDensityIssues(crop).join(), /отдельной макро-иллюстрацией/);
  // Too few: 3 pictures stretched over 50 s.
  const few = w.slice(0, 3).map((s) => ({ ...s, targetSeconds: 17, editorialPanel: { ...s.editorialPanel!, detailEn: undefined, cut: "hold" as const } }));
  assert.match(imageDensityIssues(few).join(), /нужно не меньше 9/);
  // The macro prompt asks for a close-up with a blurred backdrop, never a face.
  const pair = w.find((s) => s.editorialPanel?.detailEn)!;
  const prompt = macroPrompt(pair);
  assert.match(prompt, /macro close-up/);
  assert.match(prompt, /Shallow depth of field/);
  assert.match(prompt, /blurred/);
  assert.match(prompt, new RegExp(pair.editorialPanel!.detailEn!));
});

test("image floor is hard, ceiling is the budget guard: a held picture in the explanation is caught; many pictures are not a defect", async () => {
  const { illustrationCap, PICTURE_MAX_SEC } = await import("./editorialCut.js");
  const w = wedding();
  // A single picture held 5 s in the explanation (fact) is too slow; a 5 s macro pair is two pictures.
  const i = w.findIndex((s) => s.editorialPanel?.beat === "fact" && s.editorialPanel.cut === "hold");
  const slow = w.map((s, k) => (k === i ? { ...s, targetSeconds: 5 } : s));
  assert.match(imageDensityIssues(slow).join(), new RegExp(`План ${i + 1}: в объяснении картинка держится 5.0 с — новая сцена нужна не реже чем каждые ${PICTURE_MAX_SEC} с`));
  assert.ok(!imageDensityIssues(w).some((m) => /держится/.test(m)));
  // Every panel a macro pair: more art than one per 2.5 s is no longer a script defect…
  const dense = w.map((s) => (s.editorialPanel?.loop ? s : { ...s, editorialPanel: { ...s.editorialPanel!, cut: "wide_detail" as const, detailEn: `macro ${s.index}` } }));
  assert.ok(paidIllustrations(dense) > illustrationCap(dense));
  assert.ok(!imageDensityIssues(dense).some((m) => /больше/.test(m)), imageDensityIssues(dense).join("\n"));
  // …but the budget guard stops it before any paid picture (and the owner may raise it).
  const total = w.reduce((n, s) => n + s.targetSeconds, 0);
  assert.equal(illustrationCap(w), Math.floor(total / 2.5));
  assert.equal(illustrationCap(w, { STUDIO_MAX_ILLUSTRATIONS: "40" } as NodeJS.ProcessEnv), 40);
  const src = (await import("node:fs")).readFileSync("server/orderStore.ts", "utf8");
  const guard = src.indexOf("Предохранитель сметы");
  assert.ok(guard > 0 && guard < src.indexOf("getPeopleFreeStyleReference(\"study\");\n  for (let i = 0; i < scenes.length; i++)"), "the guard runs before the first paid illustration");
});

test("labels: a sign on a document or screen is a two-language stamp laid by the edit, never letters drawn by the model", () => {
  const w = wedding();
  const k = w.findIndex((s) => s.editorialPanel?.beat === "fact");
  const withSign = (ru?: string, uz?: string, image?: string) =>
    w.map((s, j) => (j === k ? { ...s, visualDirection: image ?? s.visualDirection, editorialPanel: { ...s.editorialPanel!, signRu: ru, signUz: uz } } : s));
  const issues = (sc: ReturnType<typeof wedding>) => editorialIssues(brief({ ...SCRIPT_RENT, topic: "Свадьба в долг", fact: PLAN_B_FACT }, sc), sc).filter((m) => m.startsWith(`План ${k + 1}`));
  assert.deepEqual(issues(withSign("Договор займа", "Qarz shartnomasi")), []);
  assert.match(issues(withSign("Договор займа", undefined)).join(), /на обоих языках/);
  assert.match(issues(withSign("Очень длинная надпись на целый абзац текста", "Juda uzun")).join(), /длиннее 28 знаков/);
  // Text in the drawing is allowed (owner, 2026-12-13); only a Russian prompt is stopped.
  assert.deepEqual(issues(withSign(undefined, undefined, 'a contract titled with the words "LOAN AGREEMENT"')), []);
  assert.match(issues(withSign(undefined, undefined, 'a contract titled "Договор займа"')).join(), /только по-английски/);
  // The writer is told where a label goes.
  const board = toEditorialScenes({ ...planBBoard(), panels: planBBoard().panels.map((p, j) => (j === k ? { ...p, signRu: "Касса", signUz: "Kassa" } : p)) } as never);
  assert.deepEqual([board[k].editorialPanel!.signRu, board[k].editorialPanel!.signUz], ["Касса", "Kassa"]);
});

test("a number on a label is a checked claim: same digits in RU and UZ, said in the line or in the cited fact", () => {
  const w = wedding();
  const k = w.findIndex((s) => s.editorialPanel?.fact === 1);
  const o = brief({ ...SCRIPT_RENT, topic: "Свадьба в долг", fact: PLAN_B_FACT }, w);
  const at = (ru: string, uz: string) => editorialIssues(o, w.map((s, j) => (j === k ? { ...s, editorialPanel: { ...s.editorialPanel!, signRu: ru, signUz: uz } } : s))).filter((m) => m.startsWith(`План ${k + 1}`));
  assert.deepEqual(at("Не больше 200 гостей", "200 mehmondan ko‘p emas"), []);
  assert.match(at("Не больше 300 гостей", "300 mehmondan ko‘p emas").join(), /число 300 в надписи не звучит/);
  assert.match(at("Не больше 200 гостей", "300 mehmon").join(), /расходятся между RU и UZ/);
});
