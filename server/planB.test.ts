import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { brand, brandFontFile, FRAME_H, FRAME_W } from "./brand.js";
import { DRAMATIC_PAUSE_SEC } from "./editorialCut.js";
import { renderEditorialPanel } from "./editorialRender.js";
import { cueBoosts, editorialShotSeconds, LINE_GAP_SEC, MAX_CUE_BOOST_DB } from "./orderStore.js";
import { captionFontSize, captionLayout, captionRect, coverHeadRects, figureLayout, reactionHeadRect, safeArea, safeZoneIssues } from "./safeZone.js";
import { captionStyleLine } from "./videoRenderer.js";
import { captionChunks, proportionalWords, tightenSpeechPauses, type WordTime } from "./wordTiming.js";

const run = promisify(execFile);
const W = (w: string, t0: number, t1: number): WordTime => ({ w, t0, t1 });

test("captions: 1–3 words per piece; Uzbek apostrophes never split a word", () => {
  const words = proportionalWords("Toʻy uchun oʻn yil qarz — bu odatmi yoki qobiqmi?", 0, 4);
  const pieces = captionChunks(words, brand().subtitles.maxChars, brand().subtitles.maxWords);
  assert.ok(pieces.every((p) => p.text.split(" ").filter((w) => /\p{L}/u.test(w)).length <= 3), JSON.stringify(pieces));
  assert.ok(pieces.some((p) => p.text.includes("Toʻy")) && pieces.some((p) => p.text.includes("oʻn")));
  assert.equal(pieces.map((p) => p.text).join(" "), "Toʻy uchun oʻn yil qarz — bu odatmi yoki qobiqmi?");
  for (let i = 1; i < pieces.length; i++) assert.ok(pieces[i].from >= pieces[i - 1].from && pieces[i - 1].to <= pieces[i].from + 1e-9);
});

test("one safe zone for Shorts, Reels, TikTok and Telegram: captions, heads and figures stay out of every interface", () => {
  const z = brand().safeZone;
  assert.deepEqual([z.top, z.bottom, z.left, z.right], [0.14, 0.25, 0.06, 0.15]);
  const a = safeArea();
  assert.deepEqual([a.left, a.top, a.right, a.bottom], [89, 293, 894, 1416]);
  // Reels/TikTok header, Reels left edge, Reels/TikTok caption line: each is caught on its own.
  assert.ok(safeZoneIssues([{ name: "число в шапке", x: 200, y: 120, w: 200, h: 100 }]).some((m) => m.includes("верхние 14%")));
  assert.ok(safeZoneIssues([{ name: "голова у края", x: 30, y: 700, w: 300, h: 300 }]).some((m) => m.includes("левые 6%")));
  assert.ok(safeZoneIssues([{ name: "субтитр под ником Reels", x: 200, y: 1430, w: 600, h: 100 }]).some((m) => m.includes("нижние 25%")));
  // The old placements are exactly what the check exists for.
  assert.equal(safeZoneIssues([{ name: "старый субтитр", x: 72, y: FRAME_H - 150 - 80, w: 936, h: 80 }]).length > 0, true);
  assert.equal(safeZoneIssues([{ name: "старая голова", x: FRAME_W - 420 - 64, y: FRAME_H - 420 - 460, w: 420, h: 420 }]).length > 0, true);
  for (const text of [["Ну"], ["Мы", "посчитали"], ["государственного"], ["oʻzbekistonliklarning"], ["1 000 000"]]) {
    const size = captionFontSize(text);
    assert.ok(size >= 44 && size <= brand().subtitles.sizePx);
    assert.deepEqual(safeZoneIssues([captionRect(text, size)]), [], text.join(" "));
  }
  assert.equal(captionFontSize(["Ну"]), brand().subtitles.sizePx, "short words keep the brand size");
  // Rounding put a real caption 1 px into the zone after the art was paid (simulation, 2026-12-12).
  for (const text of [["Свадьба без тысячи"], ["Ming mehmonsiz", "to‘y — oilaga"]]) {
    const r = captionRect(text, captionFontSize(text));
    assert.equal(r.y + r.h, safeArea().bottom, "the caption sits exactly on the safe line");
    assert.deepEqual(safeZoneIssues([r]), []);
  }
  for (const fx of [0.1, 0.9]) assert.deepEqual(safeZoneIssues([reactionHeadRect(fx)]), []);
  assert.deepEqual(safeZoneIssues(coverHeadRects()), []);
  assert.deepEqual(safeZoneIssues([figureLayout("1 000 000 сум").rect, figureLayout("2:1").rect]), []);
  // Heads stay above the caption band.
  const cap = captionRect(["Две", "строки"], brand().subtitles.sizePx);
  for (const r of [reactionHeadRect(0.2), ...coverHeadRects()]) assert.ok(r.y + r.h <= cap.y, `${r.name} над субтитрами`);
});

test("captions use the one brand font from the repository, white with a thick black outline, above the Shorts UI", () => {
  assert.ok(brandFontFile(), "brand/fonts holds the font");
  const style = captionStyleLine().split(",");
  const L = captionLayout();
  assert.equal(style[0], "Style: Caption");
  assert.equal(style[1], "Inter");
  assert.equal(Number(style[2]), brand().subtitles.sizePx);
  assert.equal(style[3], "&H00FFFFFF");
  assert.equal(style[5], "&H00000000");
  assert.equal(Number(style[16]), brand().subtitles.outlinePx);
  assert.deepEqual(style.slice(19, 22).map(Number), [L.marginL, L.marginR, L.marginV]);
  assert.ok(L.marginV >= FRAME_H * 0.2 && L.marginR >= FRAME_W * 0.15);
});

test("explainer shots follow the speech: 100–150 ms between lines, one dramatic pause, the longer language sets the length", () => {
  const scenes = [
    { ruWords: [W("Свадьба", 0.05, 0.6), W("позор", 0.7, 1.9)], uzWords: [W("Toʻy", 0.04, 0.5), W("uyat", 0.6, 2.1)], editorialPanel: undefined },
    { ruWords: [W("Позор?", 0.08, 1.0)], uzWords: [W("Uyatmi?", 0.06, 1.2)], editorialPanel: undefined },
    // The twist: the shot before it holds the dramatic pause.
    { ruWords: [W("Ладно", 0.05, 0.9)], uzWords: [W("Mayli", 0.05, 0.8)], editorialPanel: { pauseBefore: true } as never },
  ];
  const d = editorialShotSeconds(scenes, [{ ru: 3, uz: 3 }, { ru: 2, uz: 2 }, { ru: 1.5, uz: 1.5 }]);
  // Shot 1 ends at the UZ last word (2.1) + gap − next lead (0.06).
  assert.equal(d[0], Number((2.1 + LINE_GAP_SEC - 0.06).toFixed(3)));
  const heard = d[0] - 2.1 + 0.06;
  assert.ok(heard >= 0.1 && heard <= 0.15, `heard pause ${heard}`);
  assert.equal(d[1], Number((1.2 + DRAMATIC_PAUSE_SEC).toFixed(3)), "the twist waits");
  assert.ok(DRAMATIC_PAUSE_SEC >= 2 && DRAMATIC_PAUSE_SEC <= 2.5);
});

test("a masked sound cue is raised just enough, and only that one", () => {
  const heard = { ru: [1, 6, 3.5, 2.5], uz: [2, 7, 99, 3] };
  const boost = cueBoosts([{}, {}, {}, {}], heard);
  assert.equal(boost[1], 0, "a heard cue is left alone");
  // Raised by the boost, each masked cue adds at least +4 dB to the voice (power sum), without overshooting by much.
  [0, 2, 3].forEach((i) => {
    const w = Math.min(heard.ru[i], heard.uz[i]), cue = 10 ** (w / 10) - 1;
    const after = 10 * Math.log10(1 + cue * 10 ** (boost[i] / 10));
    assert.ok(after >= 4 && after <= 6, `cue ${i}: +${w} dB → +${after.toFixed(1)} dB after +${boost[i]} dB`);
  });
  assert.equal(cueBoosts([{}], { ru: [0], uz: [] })[0], MAX_CUE_BOOST_DB, "never more than the cap");
});

test("the cover shows both arguing heroes from frame 0 and stays clear of the Shorts zone", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cover-"));
  try {
    const art = path.join(dir, "art.png");
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=0xF1E9D8:s=540x960", "-frames:v", "1", art]);
    const panel = { cut: "hold", focusX: 0.4, focusY: 0.4, emotion: "talking", fact: 0 } as const;
    await renderEditorialPanel(panel, art, 1, path.join(dir, "plain.mp4"), 0.5, { first: true });
    await renderEditorialPanel(panel, art, 1, path.join(dir, "cover.mp4"), 0.5, { first: true, cover: [{ id: "P08", emotion: "talking" }, { id: "P03", emotion: "surprised" }] });
    const crop = async (file: string, r: { x: number; y: number; w: number; h: number }) =>
      (await run("ffmpeg", ["-v", "error", "-i", path.join(dir, file), "-frames:v", "1", "-vf", `crop=${r.w}:${r.h}:${r.x}:${r.y},scale=16:16,format=gray`, "-f", "rawvideo", "pipe:1"], { encoding: "buffer" })).stdout;
    const diff = (a: Buffer, b: Buffer) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
    for (const r of coverHeadRects()) assert.ok(diff(await crop("plain.mp4", r), await crop("cover.mp4", r)) > 8, `${r.name} виден в первом кадре`);
    const zone = { x: 0, y: Math.round(FRAME_H * 0.8), w: FRAME_W, h: Math.round(FRAME_H * 0.2) };
    assert.ok(diff(await crop("plain.mp4", zone), await crop("cover.mp4", zone)) < 1, "nothing drawn in the bottom 20%");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("pauses inside a line are cut to 100–150 ms and the lead-in silence goes; the words stay", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pauses-"));
  try {
    const wav = path.join(dir, "line.wav");
    // 0.3 s lead, a word, Azure's 0.7 s sentence pause, a word, 0.25 s comma pause, a word.
    await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono:d=0.3", "-f", "lavfi", "-i", "sine=f=220:d=0.8:sample_rate=24000",
      "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono:d=0.7", "-f", "lavfi", "-i", "sine=f=300:d=0.6:sample_rate=24000",
      "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono:d=0.25", "-f", "lavfi", "-i", "sine=f=260:d=0.5:sample_rate=24000",
      "-filter_complex", "[0][1][2][3][4][5]concat=n=6:v=0:a=1", wav]);
    await tightenSpeechPauses(wav);
    const { stderr } = await run("ffmpeg", ["-i", wav, "-af", "silencedetect=noise=-45dB:d=0.02", "-f", "null", "-"]);
    const gaps = [...stderr.matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_duration: ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    const inner = gaps.filter(([t]) => t > 0.1).map(([, d]) => d);
    assert.equal(inner.length, 2, JSON.stringify(gaps));
    for (const d of inner) assert.ok(d >= 0.1 && d <= 0.15, `pause ${d}`);
    assert.ok((gaps[0]?.[0] ?? 1) > 0.1 || (gaps[0]?.[1] ?? 0) <= 0.05, "no lead-in silence");
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav]);
    assert.ok(Math.abs(Number(stdout) - (0.8 + 0.6 + 0.5 + 0.28 + 0.03)) < 0.08, `length ${stdout}`);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("cut pauses never click: every cut inside a breath or room tone is faded (12 ms)", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "clicks-"));
  try {
    const wav = path.join(dir, "line.wav");
    // Words with soft edges; between them a 1 kHz breath at −48 dB, under the silence threshold, so the cut falls inside it.
    const breath = (d: number) => ["-f", "lavfi", "-i", `aevalsrc=0.004*sin(2*PI*1000*t):s=24000:d=${d}`];
    const word = (f: number) => ["-f", "lavfi", "-i", `aevalsrc=0.3*sin(2*PI*${f}*t):s=24000:d=0.6,afade=t=in:d=0.03,afade=t=out:st=0.57:d=0.03`];
    await run("ffmpeg", ["-v", "error", "-y", ...breath(0.3), ...word(220), ...breath(0.7), ...word(300), ...breath(0.4), ...word(260), ...breath(0.3),
      "-filter_complex", "[0][1][2][3][4][5][6]concat=n=7:v=0:a=1", wav]);
    await tightenSpeechPauses(wav);
    const { stdout } = await run("ffmpeg", ["-v", "error", "-i", wav, "-f", "s16le", "-ac", "1", "-"], { encoding: "buffer", maxBuffer: 64 << 20 });
    const x = Array.from({ length: stdout.length / 2 }, (_, i) => stdout.readInt16LE(i * 2) / 32768);
    // In the quiet stretches a sample may move only as fast as the breath itself does (2π·1000/24000·0.004 ≈ 0.001).
    // Quiet = every sample within ±10 ms under 0.012 (a loud word's zero crossing is not quiet).
    const W = 240;
    let worst = 0;
    for (let i = W; i < x.length - W; i++) {
      let peak = 0;
      for (let k = i - W; k <= i + W; k++) peak = Math.max(peak, Math.abs(x[k]));
      if (peak < 0.012) worst = Math.max(worst, Math.abs(x[i] - x[i - 1]));
    }
    assert.ok(worst < 0.0016, `jump ${worst.toFixed(4)} at a cut — a click`);
    assert.ok(Math.abs(x.length / 24000 - (1.8 + 2 * 0.14 + 0.03 + 0.07)) < 0.06, `length ${x.length / 24000}`);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("face lock: an illustration that names a hero or asks for a face is stopped before payment", async () => {
  const { faceLockViolations } = await import("./faceLock.js");
  assert.deepEqual(faceLockViolations("a ledger of wedding debts on a carpet, hands counting banknotes"), []);
  assert.ok(faceLockViolations("Rustam frowns at the bill").some(v => v.includes("Рустам")));
  assert.ok(faceLockViolations("P08 holds a pen").length > 0);
  assert.ok(faceLockViolations("close-up portrait of an old man").some(v => v.startsWith("портрет")));
});

test("face lock is split: extras in a story scene are allowed, the main cast and lone portraits are not", async () => {
  const { faceLockViolations, mainCast } = await import("./faceLock.js");
  // The reference's ~75% of story pictures: ordinary people at medium or wide distance.
  for (const ok of [
    "doctors in white coats walking down a bright hospital corridor, medium shot",
    "a crowd of football fans in the stands under floodlights, faces of fans in the distance",
    "a family around a dastarkhan at dusk, warm lamp light",
    "shoppers queueing at a bazaar stall, wide shot",
    "a teacher at a blackboard seen from the back of the classroom",
  ]) assert.deepEqual(faceLockViolations(ok), [], ok);
  // Our heroes: names, codes and host roles; a lone portrait or face close-up.
  assert.ok(faceLockViolations("Masha at her desk").some((v) => v.includes("Маша")));
  assert.ok(faceLockViolations("MADINA in the studio").length > 0);
  assert.ok(faceLockViolations("the host holds a microphone").some((v) => v.startsWith("роль")));
  assert.ok(faceLockViolations("a close-up of a doctor, worried").some((v) => v.startsWith("портрет")));
  assert.ok(faceLockViolations("her face fills the frame").some((v) => v.startsWith("портрет")));
  // Guests and extras of the pool are generic people: their role words do not block a scene.
  assert.ok(mainCast().every((c) => c.kind === "lead" || c.kind === "supporting"));
  assert.ok(mainCast().some((c) => c.id === "MASHA") && mainCast().some((c) => c.id === "P12"));
  assert.ok(!mainCast().some((c) => c.id.startsWith("MK") || c.id.startsWith("G0")));
});

test("no gibberish lettering: text asked of the image model is stopped, a label goes to the edit (signRu / signUz)", async () => {
  const { textInArtViolations } = await import("./faceLock.js");
  assert.deepEqual(textInArtViolations("a rental contract on a kitchen table, blank pages, a pen"), []);
  assert.deepEqual(textInArtViolations("a man in reading glasses at a desk"), []);
  for (const bad of [
    'a sign that says "Касса"',
    "a contract with the words RENT AGREEMENT",
    "a phone screen showing the headline about salaries",
    "a placard reads 'SALE'",
    "handwritten note on the fridge",
  ]) assert.ok(textInArtViolations(bad).length > 0, bad);
});
