import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { alignWords, cueInGap, speechGaps } from "./wordTiming.js";
import { cueAudibilityDb, CUE_AUDIBLE_DB } from "./mediaMeter.js";
import { inaudibleCues } from "./orderStore.js";

const run = promisify(execFile);

test("a cue planned under the narration moves into the nearest pause shared by both languages", () => {
  const ru = alignWords("Итог матча. Победа!", [{ t0: 0.05, t1: 1.4 }, { t0: 2.0, t1: 3.0 }]);
  const uz = alignWords("O‘yin yakuni. G‘alaba!", [{ t0: 0.05, t1: 1.6 }, { t0: 2.1, t1: 3.2 }]);
  const gaps = speechGaps([ru, uz], 4);
  assert.deepEqual(gaps.map((g) => [g.t0, g.t1]), [[1.6, 2.0], [3.2, 4]]);
  assert.equal(cueInGap(0.35, gaps, 1.5), 1.63, "the illustrated default (0.35 s, under the first words) goes to the pause");
  assert.equal(cueInGap(0.35, gaps, 0.4), 0.35, "an action cue of the animated format does not drift off its picture");
  assert.equal(cueInGap(3.5, gaps, 1.5), 3.5, "a cue already in a pause stays");
  assert.deepEqual(speechGaps([undefined, undefined], 4), [{ t0: 0, t1: 4 }], "no measurements: the whole shot is free");
});

test("audibility is measured: a click under the voice adds little, the same click in a pause is heard", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cues-"));
  const voice = path.join(dir, "voice.wav"), mix = path.join(dir, "mix.wav");
  // Voice: a tone 0.2–1.0 s and 1.6–3.0 s. Mix: the voice plus a short quiet click at 0.5 s (masked) and 1.2 s (pause).
  await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=200:duration=3.2:sample_rate=24000",
    "-af", "volume='if(between(t,0.2,1.0)+between(t,1.6,3.0),0.5,0)':eval=frame", voice]);
  await run("ffmpeg", ["-v", "error", "-y", "-i", voice, "-f", "lavfi", "-i", "sine=frequency=3000:duration=3.2:sample_rate=24000",
    "-filter_complex", "[1]volume='if(between(t,0.5,0.6)+between(t,1.2,1.3),0.1,0)':eval=frame[c];[0][c]amix=inputs=2:normalize=0", mix]);
  const [under, pause] = await cueAudibilityDb(voice, mix, [0.5, 1.2]);
  assert.ok(under < CUE_AUDIBLE_DB, `under the voice +${under} dB`);
  assert.equal(pause, 99);
  const warnings = inaudibleCues([{ tag: "pop", scene: 0 }, { tag: "whoosh", scene: 2 }], { ru: [under, pause], uz: [8, 99] });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /«pop» в плане 1 не слышен/);
});
