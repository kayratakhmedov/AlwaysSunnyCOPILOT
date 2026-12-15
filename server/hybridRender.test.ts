import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BROLL_TAIL_SEC, MIN_SPEED, captionGroups, captionText, cutArgs, episodeAss, planCut, renderEpisode, type CutScene } from "./hybridRender.js";
import { TRIM_PAD_SEC } from "./speechTrim.js";
import { mediaSeconds } from "./media.js";

const run = promisify(execFile);
const talk = (start: number, end: number, clipSec = 6): CutScene => ({ mode: "talking_closeup", clipPath: "t.mp4", clipSec, line: "Qarz besh yil gapiradi.", speech: { start, end, duration: clipSec } });
const broll = (lineSec: number, pending = true): CutScene => ({ mode: "broll_motion", clipPath: "b.mp4", clipSec: 5, line: "Bank toʻyga kelmaydi.", lineSec, voicePending: pending, voicePath: pending ? undefined : "vo.mp3" });

test("cut plan: talking clips keep only the speech with 0.15 s of air; b-roll ends a breath after its line", () => {
  const { pieces, issues } = planCut([talk(0.7, 4.2), broll(2), broll(4.9)]);
  assert.deepEqual(issues, []);
  assert.ok(Math.abs(pieces[0].from - (0.7 - TRIM_PAD_SEC)) < 1e-6 && Math.abs(pieces[0].to - (4.2 + TRIM_PAD_SEC)) < 1e-6, JSON.stringify(pieces[0]));
  assert.equal(pieces[0].speechAt, TRIM_PAD_SEC);
  assert.equal(pieces[1].dur, 2 + BROLL_TAIL_SEC);
  assert.equal(pieces[1].at, pieces[0].dur);
  // 4.9 s + breath > 5 s: slowed, never below MIN_SPEED.
  assert.ok(pieces[2].speed >= MIN_SPEED && pieces[2].speed < 1);
  assert.ok(planCut([broll(6)]).issues.length === 1, "a line no slot can carry stops the render");
});

test("captions: Uzbek in the readers' alphabet, ≤3 words, inside their scene; no badges in the cut", () => {
  assert.equal(captionText("Qo'shnilar gapiradi, choy ichamiz", "uz"), "QÖŞNILAR GAPIRADI, ÇOY IÇAMIZ");
  const g = captionGroups("Qoʻshnilar bir kecha gapiradi. Qarz besh yil gapiradi.", 1, 4, "uz");
  assert.ok(g.every((x) => x.text.split(" ").length <= 3));
  assert.ok(g[0].t0 >= 1 && g.at(-1)!.t1 <= 5.001);
  const scenes = [talk(0.7, 4.2), broll(2)];
  const { pieces } = planCut(scenes);
  const ass = episodeAss(scenes, pieces, "uz");
  assert.match(ass, /Style: Caption,Inter,84,/);
  const args = cutArgs({ scenes, pieces, assPath: "/tmp/c.ass", outPath: "/tmp/o.mp4" });
  const graph = args[args.indexOf("-filter_complex") + 1];
  assert.doesNotMatch(graph, /drawtext|zoompan|whoosh|swoosh/);
  assert.match(graph, /afade=t=in:d=0\.040/);
  assert.match(graph, /loudnorm=I=-14:/);
});

test("render: real clips are cut to the speech, the pending b-roll slot is silent with its caption, the file is the planned length", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-render-"));
  try {
    const ff = (a: string[]) => run("ffmpeg", ["-y", "-v", "error", ...a]);
    const t = path.join(dir, "talk.mp4");
    // 6 s clip: 0.7 s of air, 3.5 s of "speech", air.
    await ff(["-f", "lavfi", "-i", "testsrc2=size=540x960:rate=30:duration=6", "-f", "lavfi", "-i", "sine=frequency=220:duration=3.5:sample_rate=48000",
      "-filter_complex", "[1:a]adelay=700:all=1,apad=whole_dur=6[a]", "-map", "0:v", "-map", "[a]", "-t", "6", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", t]);
    const b = path.join(dir, "broll.mp4");
    await ff(["-f", "lavfi", "-i", "mandelbrot=size=540x960:rate=30", "-t", "5", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", b]);
    const scenes: CutScene[] = [
      { ...talk(0.7, 4.2), clipPath: t },
      { ...broll(2.2), clipPath: b },
    ];
    const out = await renderEpisode({ orderDir: dir, scenes, language: "uz", draft: true });
    const want = out.pieces.reduce((a, p) => a + p.dur, 0);
    assert.ok(Math.abs((await mediaSeconds(out.path)) - want) < 0.1, `${await mediaSeconds(out.path)} vs ${want}`);
    assert.match(out.path, /video-uz-draft\.mp4$/);
    assert.match(await fs.readFile(out.srtPath, "utf8"), /Bank töyga kelmaydi/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
