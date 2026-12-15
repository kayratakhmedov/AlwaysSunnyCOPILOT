import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  BROLL_LINE_MAX_SEC, blockingIssues, checkpointVerdict, estimate, foreignChars, hardIssues, metaOf, routeOf, scriptIssues, studioLanguage, toScenes, writerPrompt, type Board,
} from "./hybridScript.js";
import type { Scene } from "./types.js";

const board = JSON.parse(fs.readFileSync("server/fixtures/board_uz.json", "utf8")) as Board;
const scenes = () => toScenes(board, "uz");
const issuesOf = (s: Scene[]) => scriptIssues(s, metaOf(board), "uz");
const edit = (i: number, patch: Partial<Scene>) => scenes().map((s, k) => (k === i ? { ...s, ...patch } : s));

test("uz by default; ru only through config", () => {
  assert.equal(studioLanguage({}), "uz");
  assert.equal(studioLanguage({ STUDIO_LANGUAGE: "ru" }), "ru");
  assert.equal(studioLanguage({ STUDIO_LANGUAGE: "en" }), "uz");
});

test("the trio board passes every check; more b-roll than talking; the keeper closes in the camera", () => {
  const s = scenes();
  assert.deepEqual(issuesOf(s), []);
  assert.ok(s.filter((x) => x.shotMode === "broll_motion").length > s.filter((x) => x.shotMode === "talking_closeup").length);
  assert.equal(s.at(-1)!.speaker, "keeper");
  assert.equal(s.at(-1)!.shotMode, "talking_closeup");
  // Uzbek apostrophes are one shape: oʻ gʻ.
  assert.ok(s.every((x) => !/[og]['’`]/i.test(x.line)));
});

test("Uzbek Latin only: Cyrillic, 2027 letters and odd symbols block; typographic quotes pass", () => {
  assert.deepEqual(foreignChars("Qoʻshnilar “gapiradi” — ‘mana’!"), []);
  assert.deepEqual(foreignChars("Qo'shnilar gapiradi"), []);
  assert.deepEqual(foreignChars("Кредит olaman"), ["К", "р", "е", "д", "и", "т"]);
  assert.deepEqual(foreignChars("Qarz öz yoʻlida"), ["ö"]);
  assert.ok(foreignChars("Toʻy 🎉").length > 0);
  const bad = issuesOf(edit(0, { line: "Тоʻyni kichik qilsak, mahalla gapiradi!" }));
  assert.ok(hardIssues(blockingIssues(bad)).some((t) => /нечитаемые/.test(t)), bad.join("\n"));
});

test("anti-slop, textbook pairs, hook warm-ups and calques block before money", () => {
  for (const [i, line, re] of [
    [0, "Salom, bugun toʻy haqida gaplashamiz.", /вводная фраза/],
    [2, "Hozirgi zamonda hamma kredit oladi.", /нейрослоп/],
    [2, "Ushbu masala muhim hisoblanadi.", /нейрослоп/],
    [2, "Bu shunchaki toʻy emas, bu qarz.", /нейрослоп/],
  ] as const) {
    const b = blockingIssues(issuesOf(edit(i, { line })));
    assert.ok(b.some((t) => re.test(t)), `${line}: ${b.join(" | ")}`);
  }
});

test("structure: the keeper's last word, two voices at least, b-roll majority", () => {
  const s = scenes();
  const noFinal = s.slice(0, -1);
  assert.ok(issuesOf(noFinal).some((t) => /Финал:/.test(t)));
  const allTalk = s.map((x) => ({ ...x, shotMode: "talking_closeup" as const, onScreen: [x.speaker] }));
  assert.ok(issuesOf(allTalk).some((t) => /B-roll \(Wan 2\.2\) должно быть больше/.test(t)));
  const solo = s.map((x) => ({ ...x, speaker: "keeper" as const }));
  assert.ok(issuesOf(solo).some((t) => /Спор:/.test(t)));
});

test("Wan rules: one action, no talking lips, no risky camera; a long off-screen line is split", () => {
  const talk = issuesOf(edit(4, { motionPromptEn: "Gentle pan to the left as a man talks to his friend near the white wedding cars under the amber street lamps in a smooth steady rhythm at night." }));
  assert.ok(talk.some((t) => /Wan не вытянет/.test(t)));
  const orbit = issuesOf(edit(4, { motionPromptEn: "The camera orbits around the white wedding cars as they drive past under the amber street lamps, headlights gliding across wet asphalt in a smooth steady rhythm." }));
  assert.ok(orbit.some((t) => /опасная камера/.test(t)));
  const long = issuesOf(edit(5, { line: "Bank toʻyga kelmaydi, lekin har oy eshigingni taqillatib, foizini soʻraydi." }));
  assert.ok(hardIssues(long).some((t) => new RegExp(`${BROLL_LINE_MAX_SEC} с`).test(t)), long.join("\n"));
});

test("the keeper's piala only where it belongs; papers with no readable words pass, readable signs do not", () => {
  const car = issuesOf(edit(4, { onScreen: ["keeper"], location: "evening avenue", visualPromptEn: "The older man in the black doppi and plum chapan drives a car along the evening avenue holding a piala of green tea, amber street lamps." }));
  assert.ok(car.some((t) => /пиала keeper/.test(t)));
  assert.ok(!issuesOf(scenes()).some((t) => /читаемый текст/.test(t)), "«papers with no readable words» is the opposite of a readable sign");
  const sign = issuesOf(edit(5, { visualPromptEn: "Modern bank hall in Tashkent with a sign that reads KREDIT over the counter, cool teal light." }));
  assert.ok(sign.some((t) => /читаемый текст/.test(t)));
});

test("checkpoint: hard notes are never overridable; MAGI clip length follows the line; the estimate names pending voices", () => {
  const v = checkpointVerdict(["Сцена 1: пустая реплика."], 3);
  assert.equal(v.overridable, false);
  assert.deepEqual(routeOf("talking_closeup", 4.45), { modelId: "sand-ai/magi-2/reference-to-video", seconds: 6, usd: 0.48 });
  assert.equal(routeOf("broll_motion", 3).seconds, 5);
  const e = estimate(scenes(), "uz");
  assert.ok(e.totalUsd > 2 && e.totalUsd < 5, String(e.totalUsd));
  assert.match(e.note, /ждёт голосов ElevenLabs/);
  assert.match(estimate(scenes(), "uz", { elevenLabsReady: true }).note, /ElevenLabs: \d+ знаков/);
});

test("writer brief: the trio, the keeper's hard full stop, Uzbek Latin rules, Arcane look, no badges", () => {
  const p = writerPrompt({ topic: "Toʻy kreditga", theses: ["qarz"], coreMessage: "", language: "uz" });
  for (const re of [/keeper/, /daughter/, /mechanic/, /жёсткую точку/, /o', g', sh, ch, ng/, /Arcane/, /никаких плашек/, /broll_motion должно быть больше/, /до ~4\.5 с/]) assert.match(p, re);
  assert.doesNotMatch(p, /Мадина|Рустам|MADINA|P08/);
});
