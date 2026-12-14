// Live MAGI-2 probe 2026-12-14: the clip's own sound did not follow the Azure
// line, so the lips missed it. The studio now measures this on every talking
// clip, free. Synthetic sounds stand in for the line and the clip.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { checkLineFollow, lineFollowVerdict, correlation } from "./lineFollow.js";

const run = promisify(execFile);
/** A "line": tone bursts at the given seconds, silence elsewhere, 4 s long. */
async function bursts(file: string, spans: Array<[number, number]>) {
  const on = spans.map(([a, b]) => `between(t,${a},${b})`).join("+");
  await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=300:duration=4:sample_rate=16000", "-af", `volume='if(${on},1,0)':eval=frame`, file]);
}

test("a clip that carries our line passes; one that speaks at other moments is flagged", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "linefollow-"));
  try {
    const line = path.join(dir, "line.wav"), same = path.join(dir, "same.wav"), other = path.join(dir, "other.wav");
    await bursts(line, [[0.1, 0.5], [0.7, 1.2], [1.4, 1.7]]);
    await bursts(same, [[0.14, 0.54], [0.74, 1.24], [1.44, 1.74]]);
    // The probe's pattern: sound after the line ended.
    await bursts(other, [[1.2, 2.0], [2.8, 3.6]]);
    const ok = await checkLineFollow(same, line, 4);
    assert.equal(ok.warning, undefined, `r=${ok.r}`);
    const bad = await checkLineFollow(other, line, 4);
    assert.match(String(bad.warning), /не следует за репликой/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("verdict math: identical envelopes correlate fully, silence gives no false pass", () => {
  const a = [0, 5, 9, 2, 0, 7, 8, 0, 0, 0];
  assert.ok(correlation(a, a) > 0.99);
  assert.equal(lineFollowVerdict(a, a).warning, undefined);
  assert.match(String(lineFollowVerdict(a, a.map(() => 0)).warning), /не следует/);
});
