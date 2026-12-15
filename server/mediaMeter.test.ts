import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { clipDefects, episodeWarnings, measureAudio, measureVideo, measuredSmooth, motionNote, voiceTailWarning } from "./mediaMeter.js";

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

test("episode meter: silence at 0.00 s is caught; sound from the first frame passes", () => {
  const v = { seconds: 10, cuts: [], black: [] } as never;
  assert.ok(episodeWarnings(v, { lufs: -14, silences: [[0, 0.8]] }, []).some((w) => /тишина в начале/.test(w)));
  assert.deepEqual(episodeWarnings(v, { lufs: -14, silences: [[0, 0.2], [4, 4.5]] }, []), []);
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

test("artifact autocheck on a mock episode: freeze, black frames, unplanned cut, silent start and a draft are all reported; a clean draft only as a draft", async () => {
  const { exportWarnings } = await import("./mediaMeter.js");
  const EXPORT_VIDEO_ARGS = ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-pix_fmt", "yuv420p", "-r", "30", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"];
  const EXPORT_AUDIO_ARGS = ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2"];
  const EXPORT_CONTAINER_ARGS = ["-movflags", "+faststart"];
  // 8 s: moving 0–2, frozen 2–6, black 6–6.5, a different scene 6.5–8; voice starts at 1 s.
  ff(["-f", "lavfi", "-i", "testsrc2=size=540x960:rate=30:duration=2", "-f", "lavfi", "-i", "mandelbrot=size=540x960:rate=30",
    "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-f", "lavfi", "-i", "sine=frequency=300:duration=7:sample_rate=48000",
    "-filter_complex", "[0:v]tpad=stop_mode=clone:stop_duration=4[a];[1:v]trim=duration=2,setpts=PTS-STARTPTS,drawbox=enable='lt(t,0.5)':color=black:t=fill[b];[a][b]concat=n=2:v=1[v];" +
      "[2:a]atrim=duration=1[s];[3:a]aformat=channel_layouts=stereo[t];[s][t]concat=n=2:v=0:a=1[au]",
    "-map", "[v]", "-map", "[au]", ...EXPORT_VIDEO_ARGS, "-c:a", "aac", "-ar", "48000", "-t", "8", out("bad.mp4")]);
  const w = episodeWarnings(await measureVideo(out("bad.mp4")), await measureAudio(out("bad.mp4")), [2]);
  for (const re of [/картинка стоит/, /чёрные кадры/, /лишние склейки/, /тишина в начале/]) assert.ok(w.some((x) => re.test(x)), `${re}: ${w.join("; ")}`);
  // A clean draft: the publish preset at 540×960 — the only note is that it is a draft.
  ff(["-f", "lavfi", "-i", "testsrc2=size=540x960:rate=30:duration=3", "-f", "lavfi", "-i", "sine=frequency=300:duration=3:sample_rate=48000",
    "-af", "loudnorm=I=-14:TP=-1.5", ...EXPORT_VIDEO_ARGS, ...EXPORT_AUDIO_ARGS, ...EXPORT_CONTAINER_ARGS, "-shortest", out("draft.mp4")]);
  const draft = await exportWarnings(out("draft.mp4"), { w: 540, h: 960 });
  assert.ok(draft.length === 1 && /черновик/.test(draft[0]), draft.join("; "));
  assert.ok((await exportWarnings(out("draft.mp4"))).some((x) => /размер 540×960/.test(x)), "a draft never passes as the publish file");
});

test("the last phrase must end before the loop: a word sounding to the very end is reported", async () => {
  // 2 s of voice, then 0.4 s of silence (the edit's tail) vs a voice that runs to the last sample.
  ff(["-f", "lavfi", "-i", "sine=frequency=220:duration=2:sample_rate=24000", "-af", "apad=pad_dur=0.4", out("tail_ok.wav")]);
  ff(["-f", "lavfi", "-i", "sine=frequency=220:duration=2.4:sample_rate=24000", out("tail_cut.wav")]);
  assert.deepEqual(await voiceTailWarning(out("tail_ok.wav"), 2.4, "RU"), []);
  assert.match((await voiceTailWarning(out("tail_cut.wav"), 2.4, "UZ")).join(), /обрезана перед петлёй/);
  // The video is shorter than the voice (a mux with -shortest): the phrase is cut too.
  assert.match((await voiceTailWarning(out("tail_ok.wav"), 2.1, "RU")).join(), /обрезана/);
  // A hook that starts after 0.4 s of silence is heard late.
  ff(["-f", "lavfi", "-i", "sine=frequency=220:duration=2:sample_rate=24000", "-af", "adelay=400:all=1,apad=pad_dur=0.4", out("late.wav")]);
  assert.match((await voiceTailWarning(out("late.wav"), 2.8, "RU")).join(), /первое слово на 0\.40/);
});
