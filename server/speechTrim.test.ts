// MAGI-2 clips with their own voice leave empty air at both edges (live tests
// 2026-12-15): the cut trims each to its line, fades the audio edges and moves
// the word captions with it. Synthetic clips: a tone over a quiet room tone.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { spanFromLevels, trimWindow, planOwnVoiceCut, wordCaptions, syllables, speechSpanOf, renderOwnVoiceCut, mediaDuration, TRIM_PAD_SEC } from "./speechTrim.js";

const run = promisify(execFile);

/** A 4 s clip: voice-like tone from a to b over room tone 22 dB lower (the hall in the live clips). */
async function clip(file: string, a: number, b: number) {
  await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=360x640:r=25:d=4",
    "-f", "lavfi", "-i", "sine=frequency=330:duration=4:sample_rate=48000", "-f", "lavfi", "-i", "anoisesrc=d=4:c=pink:a=0.02:r=48000",
    "-filter_complex", `[1:a]volume='if(between(t,${a},${b}),0.5,0)':eval=frame[v];[v][2:a]amix=inputs=2:normalize=0[a]`,
    "-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", file]);
}

test("speech span by loudness ignores the room tone; the window keeps a little air", () => {
  const db = [-37, -38, -36, -14, -18, -20, -19, -42, -17, -20, -36, -40];
  const span = spanFromLevels(db, 1.2);
  assert.deepEqual([span.start, span.end], [0.3, 1.0], "a short dip inside the line stays inside");
  assert.deepEqual(trimWindow({ start: 0.6, end: 3.1, duration: 4.04 }), { from: 0.45, to: 3.25 });
  assert.deepEqual(trimWindow({ start: 0.05, end: 4.0, duration: 4.04 }), { from: 0, to: 4.04 }, "never outside the clip");
  assert.deepEqual(spanFromLevels([], 4), { start: 0, end: 4, duration: 4 });
});

test("captions follow the cut: words inside the line, the second clip right after the first", () => {
  assert.equal(syllables("bo'lmaydi-ku!"), 4);
  assert.equal(syllables("Пять"), 1);
  const pieces = planOwnVoiceCut([
    { text: "Besh yillik qarzni bir kechadami?", span: { start: 0.6, end: 3.0, duration: 4.04 } },
    { text: "Ikki yuz mehmonsiz to'y bo'lmaydi-ku!", span: { start: 0.4, end: 3.3, duration: 4.04 } },
  ]);
  assert.equal(pieces[1].at, Number((3.0 + TRIM_PAD_SEC - (0.6 - TRIM_PAD_SEC)).toFixed(3)));
  assert.equal(pieces[0].words[0].t0, TRIM_PAD_SEC, "the first word starts after the kept air");
  const last = pieces[1].words.at(-1)!;
  assert.ok(Math.abs(last.t1 - (pieces[1].at + (3.3 - 0.25))) < 1e-6, "the last word ends where the voice ends");
  const w = wordCaptions("a b", { start: 1, end: 2 }, 10);
  assert.deepEqual(w.map((x) => [x.t0, x.t1]), [[11, 11.5], [11.5, 12]]);
});

test("rendered cut: no long silence at the join, both lines kept, 1080×1920", { timeout: 120_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "speechtrim-"));
  try {
    const a = path.join(dir, "a.mp4"), b = path.join(dir, "b.mp4"), out = path.join(dir, "cut.mp4");
    await clip(a, 0.6, 2.4);
    await clip(b, 0.5, 2.9);
    const sa = await speechSpanOf(a);
    assert.ok(Math.abs(sa.start - 0.6) <= 0.1 && Math.abs(sa.end - 2.4) <= 0.15, JSON.stringify(sa));
    const pieces = await renderOwnVoiceCut([{ path: a, text: "bir ikki" }, { path: b, text: "uch to'rt besh" }], out,
      { assPath: path.join(dir, "w.ass"), writeFile: (p, s) => fs.writeFile(p, s) });
    const total = await mediaDuration(out);
    const planned = pieces.reduce((s, p) => s + p.to - p.from, 0);
    assert.ok(Math.abs(total - planned) < 0.12, `${total} vs ${planned}`);
    assert.ok(total < 5.5, `8 s of clips became ${total.toFixed(2)} s`);
    // The join: the gap between the first line's end and the second line's start is the two pads, not a second.
    const gap = pieces[1].at + (pieces[1].span.start - pieces[1].from) - (pieces[0].span.end - pieces[0].from);
    assert.ok(gap <= 2 * TRIM_PAD_SEC + 0.21, `gap ${gap}`);
    const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", out]);
    assert.equal(stdout.trim(), "1080,1920");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
