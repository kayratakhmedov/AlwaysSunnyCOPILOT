import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { brandFontFile } from "./brand.js";
import { exportWarnings } from "./mediaMeter.js";
import { mouthTrack, mouthTrackIssues, openCloseTrack, wordVisemes, MOUTH_MIN_HOLD_SEC } from "./mouthTrack.js";
import { EXPORT_AUDIO_ARGS, EXPORT_CONTAINER_ARGS, EXPORT_VIDEO_ARGS, FINAL_LOUDNESS_LUFS, renderContactSheet } from "./videoRenderer.js";
import { measureWordTimes, tightenSpeechPauses, wordTimesIssues, type WordTime } from "./wordTiming.js";

const run = promisify(execFile);

test("puppet mouth: shapes from the letters of Russian and Uzbek words", () => {
  assert.deepEqual(wordVisemes("мама"), ["rest", "a", "rest", "a"]);
  assert.deepEqual(wordVisemes("oʻn"), ["o", "mid"]);
  assert.deepEqual(wordVisemes("фото"), ["f", "o", "mid", "o"]);
  assert.deepEqual(wordVisemes("—"), ["mid"]);
});

test("puppet mouth: no strobe — every shape holds ≥ 120 ms, short gaps keep the mouth open, ≤ 8 changes a second", () => {
  // Fast speech: 9 words in 2.2 s, 30–60 ms gaps between them, one real pause.
  const text = "Toʻy uchun oʻn yil qarz bu odatmi yoki qobiqmi".split(" ");
  let t = 0.05;
  const words: WordTime[] = text.map((w, i) => {
    const w0 = t, w1 = t + 0.12 + 0.03 * (w.length % 4);
    t = w1 + (i === 4 ? 0.4 : 0.04);
    return { w, t0: w0, t1: w1 };
  });
  const dur = t + 0.2;
  const segs = mouthTrack(words, dur);
  assert.deepEqual(mouthTrackIssues(segs, dur), []);
  for (const s of segs) assert.ok(s.to - s.from >= Math.ceil(MOUTH_MIN_HOLD_SEC * 30) / 30 - 1e-6, JSON.stringify(s));
  for (const s of segs) for (const b of [s.from, s.to]) assert.ok(Math.abs(b * 30 - Math.round(b * 30)) < 1e-6, "on the frame grid");
  // The real pause (0.4 s) and the end close the mouth; every word is seen open.
  const oc = openCloseTrack(words, dur);
  const at = (x: number) => oc.find((s) => x >= s.from && x < s.to)?.open;
  assert.equal(at(1.2), false, "closed in the pause");
  assert.equal(at(dur - 0.05), false, "closed at the end");
  for (const w of words) assert.equal(at((w.t0 + w.t1) / 2), true, `open on «${w.w}»`);
  // Alive, not one frozen shape for the whole phrase: about a shape per word.
  assert.ok(segs.length >= words.length, `${segs.length} shapes for ${words.length} words`);
  // Raw per-frame switching is what the check exists for.
  const strobe = Array.from({ length: 30 }, (_, i) => ({ from: i / 30, to: (i + 1) / 30, shape: i % 2 ? "a" : "rest" } as const));
  assert.ok(mouthTrackIssues(strobe, 1).some((m) => m.includes("мигание")));
});

test("word times are taken from the final recording: timings of the untrimmed file are caught", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wt-"));
  try {
    const wav = path.join(dir, "line.wav");
    // word, 0.8 s pause, word, 0.8 s pause, word.
    await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i",
      "aevalsrc='0.5*sin(2*PI*220*t)*(lt(mod(t,1.2),0.4))':s=24000:d=2.8", wav]);
    const before = await measureWordTimes(wav, "раз два три");
    await tightenSpeechPauses(wav);
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav]);
    const after = Number(stdout.trim());
    const fresh = await measureWordTimes(wav, "раз два три");
    assert.deepEqual(wordTimesIssues(fresh, after), []);
    // Stale timings (past the end of the trimmed file) are rejected.
    const stale = before.length ? before.map((w) => ({ ...w, t0: w.t0 + after, t1: w.t1 + after })) : [{ w: "раз", t0: after, t1: after + 0.5 }];
    assert.ok(wordTimesIssues(stale, after).length > 0);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("brand font draws every Uzbek and Russian letter the captions use (no fallback to a system font)", async () => {
  const font = brandFontFile();
  assert.ok(font, "brand font file is in the repository");
  const { stdout } = await run("fc-query", ["--format=%{charset}", font!]);
  const ranges = stdout.trim().split(/\s+/).map((r) => r.split("-").map((h) => parseInt(h, 16)));
  const has = (cp: number) => ranges.some(([a, b]) => cp >= a && cp <= (b ?? a));
  const needed = "oʻgʻOʻGʻ‘’ўғқҳЎҒҚҲабвгдеёжзийклмнопрстуфхцчшщъыьэюяЁ«»—–½%№";
  const missing = [...needed].filter((c) => !has(c.codePointAt(0)!));
  assert.deepEqual(missing, []);
});

test("export preset: the file passes the platform check; a 4:4:4, 25 fps, slow-start file is caught", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "export-"));
  try {
    const good = path.join(dir, "good.mp4"), bad = path.join(dir, "bad.mp4");
    const src = ["-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30:d=3", "-f", "lavfi", "-i", "sine=f=440:d=3:sample_rate=48000"];
    await run("ffmpeg", ["-y", "-v", "error", ...src, "-af", `loudnorm=I=${FINAL_LOUDNESS_LUFS}:TP=-1.5:LRA=11`,
      ...EXPORT_VIDEO_ARGS, ...EXPORT_AUDIO_ARGS, ...EXPORT_CONTAINER_ARGS, "-shortest", good]);
    assert.deepEqual(await exportWarnings(good), []);
    await run("ffmpeg", ["-y", "-v", "error", ...src, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv444p", "-r", "25", "-c:a", "aac", "-ar", "44100", "-shortest", bad]);
    const w = (await exportWarnings(bad)).join(" | ");
    for (const re of [/yuv420p/, /частота кадров/, /BT\.709/, /48000/, /moov/]) assert.match(w, re);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("contact sheet: one 3×4 picture of the finished episode", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "contact-"));
  try {
    const mp4 = path.join(dir, "v.mp4");
    await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30:d=6", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", mp4]);
    const out = await renderContactSheet(mp4, path.join(dir, "contact.jpg"));
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", out]);
    const [w, h] = stdout.trim().split(",").map(Number);
    assert.equal(w, 3 * 270 + 4 * 6);
    assert.equal(h, 4 * 480 + 5 * 6);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
