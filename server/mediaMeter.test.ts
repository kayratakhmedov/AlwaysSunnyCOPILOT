import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { clipDefects, episodeWarnings, measureAudio, measureVideo, measuredSmooth, motionNote } from "./mediaMeter.js";

const dir = mkdtempSync(path.join(tmpdir(), "meter-"));
const ff = (args: string[]) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
const out = (name: string) => path.join(dir, name);

// A moving picture: a test pattern that scrolls every frame.
ff(["-f", "lavfi", "-i", "testsrc2=size=270x480:rate=24:duration=4", "-pix_fmt", "yuv420p", out("moving.mp4")]);
// A frozen picture: one still frame held for 4 s.
ff(["-f", "lavfi", "-i", "testsrc2=size=270x480:rate=24:duration=0.05", "-vf", "tpad=stop_mode=clone:stop_duration=4", "-t", "4", "-pix_fmt", "yuv420p", out("frozen.mp4")]);
// A hard cut in the middle: pattern, then a different scene.
ff(["-f", "lavfi", "-i", "testsrc2=size=270x480:rate=24:duration=2", "-f", "lavfi", "-i", "mandelbrot=size=270x480:rate=24", "-filter_complex", "[1:v]trim=duration=2,setpts=PTS-STARTPTS[b];[0:v][b]concat=n=2:v=1[v]", "-map", "[v]", "-pix_fmt", "yuv420p", out("cut.mp4")]);
// A jump with no cut: the picture shifts by a third of its width at 2 s.
ff(["-f", "lavfi", "-i", "testsrc2=size=360x480:rate=24:duration=4", "-vf", "crop=270:480:'if(lt(t,2),0,90)':0", "-pix_fmt", "yuv420p", out("jump.mp4")]);
// Black frames in the middle.
ff(["-f", "lavfi", "-i", "testsrc2=size=270x480:rate=24:duration=4", "-vf", "drawbox=enable='between(t,1.5,2.3)':color=black:t=fill", "-pix_fmt", "yuv420p", out("black.mp4")]);
// Sound: a tone, 3 s of silence, a tone.
ff(["-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
  "-filter_complex", "[1:a]atrim=duration=3[s];[0:a][s][2:a]concat=n=3:v=0:a=1[a]", "-map", "[a]", out("gap.wav")]);

test("meter passes a moving clip", async () => {
  assert.deepEqual(clipDefects(await measureVideo(out("moving.mp4"))), []);
});

test("meter catches a frozen clip", async () => {
  const d = clipDefects(await measureVideo(out("frozen.mp4")));
  assert.ok(d.some((x) => /застыл/i.test(x)), d.join("; "));
});

test("meter catches a cut inside a clip", async () => {
  const m = await measureVideo(out("cut.mp4"));
  assert.ok(m.cuts.some((t) => Math.abs(t - 2) < 0.2), JSON.stringify(m.cuts));
  assert.ok(clipDefects(m).some((x) => /склейк|cut/i.test(x)));
});

test("meter catches black frames", async () => {
  const d = clipDefects(await measureVideo(out("black.mp4")));
  assert.ok(d.some((x) => /чёрн|черн|black/i.test(x)), d.join("; "));
});

test("episode meter: planned cuts pass, unplanned cuts and long silence warn", async () => {
  const v = await measureVideo(out("cut.mp4"));
  const a = await measureAudio(out("gap.wav"));
  assert.ok(a.silences.some(([s, e]) => e - s >= 2));
  const planned = episodeWarnings(v, { lufs: -14, silences: [] }, [2]);
  assert.deepEqual(planned, []);
  const w = episodeWarnings(v, a, []);
  assert.ok(w.length >= 2, w.join("; "));
});

test("motion meter: smooth motion is told to the take judge; a jump or a cut is not smooth", async () => {
  const moving = await measureVideo(out("moving.mp4"));
  assert.ok(measuredSmooth(moving), JSON.stringify(moving.motion));
  assert.match(motionNote(moving), /ровное/);
  const jump = await measureVideo(out("jump.mp4"));
  assert.equal(measuredSmooth(jump), false, JSON.stringify(jump.motion));
  assert.ok(Math.abs(jump.motion!.peakAt - 2) < 0.2, JSON.stringify(jump.motion));
  assert.equal(measuredSmooth(await measureVideo(out("cut.mp4"))), false);
});
