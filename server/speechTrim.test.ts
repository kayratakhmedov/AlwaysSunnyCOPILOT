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
import { spanFromLevels, trimWindow, wordCaptions, syllables, speechSpanOf } from "./speechTrim.js";

const run = promisify(execFile);

/** A 4 s clip: voice-like tone from a to b over room tone 22 dB lower (the hall in the live clips). */
async function clip(file: string, a: number, b: number, vol = 0.5, room = 0.02) {
  await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=360x640:r=25:d=4",
    "-f", "lavfi", "-i", "sine=frequency=330:duration=4:sample_rate=48000", "-f", "lavfi", "-i", `anoisesrc=d=4:c=pink:a=${room}:r=48000`,
    "-filter_complex", `[1:a]volume='if(between(t,${a},${b}),${vol},0)':eval=frame[v];[v][2:a]amix=inputs=2:normalize=0[a]`,
    "-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", file]);
}

test("speech span by loudness ignores the room tone; the window keeps a little air", () => {
  const db = [-37, -38, -36, -14, -18, -20, -19, -42, -17, -20, -36, -40];
  const span = spanFromLevels(db, 1.2);
  assert.deepEqual([span.start, span.end], [0.3, 1.0], "a short dip inside the line stays inside");
  assert.ok(span.levelDb! > -20 && span.levelDb! < -14, `speech level ${span.levelDb}`);
  assert.deepEqual(trimWindow({ start: 0.6, end: 3.1, duration: 4.04 }), { from: 0.45, to: 3.25 });
  assert.deepEqual(trimWindow({ start: 0.05, end: 4.0, duration: 4.04 }), { from: 0, to: 4.04 }, "never outside the clip");
  assert.deepEqual(spanFromLevels([], 4), { start: 0, end: 4, duration: 4 });
});

test("word captions: syllables spread the line over the speech, shifted to the piece", () => {
  assert.equal(syllables("bo'lmaydi-ku!"), 4);
  assert.equal(syllables("Пять"), 1);
  const w = wordCaptions("a b", { start: 1, end: 2 }, 10);
  assert.deepEqual(w.map((x) => [x.t0, x.t1]), [[11, 11.5], [11.5, 12]]);
});

test("measured on a real clip: the span and the speech level; a quieter take reads quieter", { timeout: 120_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "speechtrim-"));
  try {
    const a = path.join(dir, "a.mp4"), b = path.join(dir, "b.mp4");
    await clip(a, 0.6, 2.4);
    await clip(b, 0.5, 2.9, 0.25, 0.01); // the same take 6 dB quieter, room tone with it
    const sa = await speechSpanOf(a);
    const sb = await speechSpanOf(b);
    assert.ok(Math.abs(sa.start - 0.6) <= 0.1 && Math.abs(sa.end - 2.4) <= 0.15, JSON.stringify(sa));
    assert.ok(Math.abs(sb.start - 0.5) <= 0.1 && Math.abs(sb.end - 2.9) <= 0.15, JSON.stringify(sb));
    const diff = sa.levelDb! - sb.levelDb!;
    assert.ok(diff > 5 && diff < 7, `half the amplitude is −6 dB, measured ${diff.toFixed(1)}`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
