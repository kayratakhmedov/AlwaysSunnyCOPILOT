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

test("the voice ducks the music, never the sync sounds: a cup set down under speech stays heard (+4 dB)", async () => {
  const { mixVoiceOverBed, sfxStemPath } = await import("./soundDesign.js");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "duck-"));
  try {
    const voice = path.join(dir, "voice.wav"), bed = path.join(dir, "bed.wav"), out = path.join(dir, "mix.wav");
    await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=200:duration=3:sample_rate=24000", "-af", "volume=0.4", voice]);
    // Music under the whole line; a 60 ms click at 1.0 s in the sync stem.
    await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=500:duration=3:sample_rate=24000", "-af", "volume=0.3", bed]);
    await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=3000:duration=3:sample_rate=24000",
      "-af", "volume='if(between(t,1.0,1.06),0.6,0)':eval=frame", sfxStemPath(bed)]);
    await mixVoiceOverBed({ voicePath: voice, bedPath: bed, outPath: out });
    const [cue] = await cueAudibilityDb(voice, out, [1.0]);
    assert.ok(cue >= CUE_AUDIBLE_DB, `cue +${cue} dB`);
    // Music alone (no cue) is ducked: it adds far less than the cue.
    const [music] = await cueAudibilityDb(voice, out, [2.0]);
    assert.ok(music < cue - 3, `music +${music} dB vs cue +${cue} dB`);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("every cut into a new part of the story carries a synthesised whoosh peaking on the cut", async () => {
  const { renderSoundBed, sfxStemPath, WHOOSH_PEAK_SEC } = await import("./soundDesign.js");
  const { toEditorialScenes } = await import("./editorialCut.js");
  const { planBBoard } = await import("./fixtures/planBBoard.js");
  const { isBeatChange } = await import("./editRhythm.js");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "whoosh-"));
  try {
    const scenes = toEditorialScenes(planBBoard() as never).map((s) => ({ ...s, sfxCues: [], sfxTags: [] }));
    const durations = scenes.map((s) => s.targetSeconds);
    const lib = path.join(dir, "lib"); await fs.mkdir(lib);
    const res = await renderSoundBed({ orderDir: dir, scenes, sceneDurations: durations, ambience: "none", libraryDir: lib });
    const whips = scenes.map((_, i) => i).filter((i) => isBeatChange(scenes, i));
    const w = (res.cues ?? []).filter((c) => c.tag === "whoosh");
    assert.equal(w.length, whips.length);
    const pcm = new Float32Array(await (async () => {
      const { stdout } = await run("ffmpeg", ["-v", "error", "-i", sfxStemPath(res.path!), "-f", "f32le", "-ac", "1", "-ar", "24000", "-"], { encoding: "buffer", maxBuffer: 1 << 28 });
      const b = stdout as unknown as Buffer; return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    })());
    const rmsAt = (t: number) => { let s = 0; const a = Math.round(t * 24000); for (let i = a; i < a + 1200; i++) s += (pcm[i] ?? 0) ** 2; return Math.sqrt(s / 1200); };
    for (const i of whips) {
      const cut = durations.slice(0, i).reduce((a, b) => a + b, 0);
      assert.ok(rmsAt(cut - 0.03) > 0.05, `whoosh loud on the cut ${cut} s`);
      assert.ok(rmsAt(cut - WHOOSH_PEAK_SEC - 0.3) < 0.01 && rmsAt(cut + 0.5) < 0.01, "short, no smear over the lines");
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("a cue finds the short pause the studio leaves inside a line (0.10–0.15 s), not only long ones", async () => {
  const { CUE_GAP_MIN_SEC } = await import("./soundDesign.js");
  // One continuous line: the only breaks are a 0.12 s pause after the colon in RU and in UZ.
  const ru = alignWords("Считаем: тысяча гостей на плов и зал.", [{ t0: 0.05, t1: 0.7 }, { t0: 0.82, t1: 5.8 }]);
  const uz = alignWords("Hisoblaymiz: ming kishiga osh va zal.", [{ t0: 0.04, t1: 0.71 }, { t0: 0.83, t1: 5.9 }]);
  const gaps = speechGaps([ru, uz], 6, CUE_GAP_MIN_SEC);
  const at = cueInGap(0.35, gaps, 1.5);
  assert.ok(at >= 0.71 && at <= 0.8, `cue at ${at}`);
  assert.equal(cueInGap(0.35, speechGaps([ru, uz], 6), 1.5), 0.35, "the old 0.25 s minimum left it under the words");
});
