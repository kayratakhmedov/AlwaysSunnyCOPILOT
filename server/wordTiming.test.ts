import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { alignWords, captionChunks, figureWordAt, measureWordTimes, phraseBreakNear, speechIslands, wordsOfLine, respell } from "./wordTiming.js";
import { panelBeatSec } from "./editorialRender.js";

const run = promisify(execFile);

/** A recording with speech at the given spans (a tone stands in for the voice). */
async function fakeVoice(spans: Array<[number, number]>, total: number): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "words-"));
  const out = path.join(dir, "v.wav");
  const on = spans.map(([a, b]) => `between(t,${a},${b})`).join("+");
  await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=220:duration=${total}:sample_rate=24000`,
    "-af", `volume='if(${on},1,0)':eval=frame`, out]);
  return out;
}

test("phrases land on the pauses of the recording; words inside a phrase follow their syllables", async () => {
  const wav = await fakeVoice([[0.2, 0.9], [1.3, 2.6], [3.1, 4.2]], 4.5);
  const words = await measureWordTimes(wav, "Половина очка, решающая партия. Счёт 2:1 — победа!");
  assert.deepEqual(words.map((w) => w.w), ["Половина", "очка,", "решающая", "партия.", "Счёт", "2:1 —", "победа!"]);
  const at = (w: string) => words.find((x) => x.w === w)!;
  assert.ok(Math.abs(at("Половина").t0 - 0.2) < 0.08, `first word at ${at("Половина").t0}`);
  assert.ok(Math.abs(at("решающая").t0 - 1.3) < 0.08, `phrase two at ${at("решающая").t0}`);
  assert.ok(Math.abs(at("Счёт").t0 - 3.1) < 0.08, `phrase three at ${at("Счёт").t0}`);
  assert.ok(at("Половина").t1 - at("Половина").t0 > at("очка,").t1 - at("очка,").t0, "a four-syllable word takes longer than a two-syllable one");
  assert.equal(figureWordAt(words, "2:1"), at("2:1 —").t0);
  assert.ok(Math.abs(phraseBreakNear(words, 2.25)! - 2.85) < 0.1);
});

test("more pauses than words and no speech at all are handled; captions break after punctuation and stay short", () => {
  assert.deepEqual(alignWords("Да", speechIslands([{ t0: 0.5, t1: 0.7 }, { t0: 1.0, t1: 1.2 }], 2)).map((w) => w.w), ["Да"]);
  assert.deepEqual(alignWords("Тишина", []), []);
  const words = alignWords("Он сделал ничью, и этого хватило, чтобы взять турнир у фаворита сезона.", [{ t0: 0, t1: 4 }]);
  const chunks = captionChunks(words);
  assert.ok(chunks.length >= 2);
  for (const c of chunks) assert.ok(c.text.length <= 30, c.text);
  assert.match(chunks[0].text, /,$/);
  for (let i = 1; i < chunks.length; i++) assert.equal(chunks[i - 1].to, chunks[i].from, "no flicker between pieces");
});

test("stale word times are not used, and the caption's own spelling replaces the spoken one", () => {
  const words = alignWords("Счёт два один", [{ t0: 0, t1: 1.5 }]);
  assert.equal(wordsOfLine(words, "Счёт два один, победа"), undefined);
  assert.equal(wordsOfLine(words, "Счёт два", "один")!.reply.length, 1);
  assert.deepEqual(respell(words, "Счёт 2 1").map((w) => w.w), ["Счёт", "2", "1"]);
  assert.deepEqual(respell(words, "Счёт 2:1").map((w) => w.w), ["Счёт", "два", "один"]);
});

test("the panel's second view, figure and reaction land on the spoken figure, averaged over RU and UZ", () => {
  const ru = alignWords("Итог матча: 2:1 в пользу Синдарова.", [{ t0: 0.2, t1: 1.2 }, { t0: 1.6, t1: 3.4 }]);
  const uz = alignWords("O‘yin yakuni: 2:1 Sindarov foydasiga.", [{ t0: 0.2, t1: 1.4 }, { t0: 1.8, t1: 3.6 }]);
  const scene = { ruNarration: "Итог матча: 2:1 в пользу Синдарова.", uzNarration: "O‘yin yakuni: 2:1 Sindarov foydasiga.", ruWords: ru, uzWords: uz,
    editorialPanel: { cut: "wide_detail", figure: "2:1", focusX: 0.5, focusY: 0.5 } } as never;
  const beat = panelBeatSec(scene, 4);
  assert.ok(Math.abs(beat - (figureWordAt(ru, "2:1")! + figureWordAt(uz, "2:1")!) / 2) < 1e-9);
  assert.equal(panelBeatSec({ ...(scene as object), ruWords: undefined, uzWords: undefined } as never, 4), 2, "no measurements: the middle");
});

test("captions keep a dash with its word, fit one line and never leave a short preposition hanging", () => {
  const words = alignWords("Ось кривая. Пойдём к Муборак — у неё глаз как циркуль.", [{ t0: 0, t1: 4 }]);
  assert.equal(words.find((w) => w.w.startsWith("Муборак"))!.w, "Муборак —");
  const chunks = captionChunks(words);
  assert.equal(chunks.map((c) => c.text).join(" "), "Ось кривая. Пойдём к Муборак — у неё глаз как циркуль.");
  for (const c of chunks) {
    assert.ok(c.text.length <= 28, c.text);
    assert.doesNotMatch(c.text, /\s[\p{L}]{1,2}$/u, `hanging short word: ${c.text}`);
  }
  assert.ok(wordsOfLine(words, "Ось кривая. Пойдём к Муборак — у неё глаз как циркуль."), "the dash does not break the word count");
});

test("a long caption breaks after its punctuation, not in the middle of a phrase", () => {
  const chunks = captionChunks(alignWords("Ось кривая. Пойдём к Муборак — у неё глаз как циркуль.", [{ t0: 0, t1: 4 }]));
  assert.equal(chunks[0].text, "Ось кривая.");
  assert.equal(chunks[1].text, "Пойдём к Муборак —");
});
