import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { alphaEdgeCheck, alphaEdgeClean, blurredBackdrop, cameraWindow, clampFocus, PROP_CUTOUT_PROMPT_EN, propPromptIssues } from "./layers.js";
import { renderEditorialPanel } from "./editorialRender.js";
import { reactionHeadRect, REACTION_HEAD_PX } from "./safeZone.js";

const run = promisify(execFile);

// A synthetic cut-out: a blue disc on transparency, with a defect of the given kind.
const MAKE = `
import sys, numpy as np
from PIL import Image
out, kind = sys.argv[1], sys.argv[2]
yy, xx = np.mgrid[0:200, 0:200]; d = np.hypot(xx - 100, yy - 100)
rgb = np.zeros((200, 200, 3), np.float32); rgb[:] = (40, 60, 140)
a = (d < 60).astype(np.float32)
if kind == "halo":
    ring = (d >= 60) & (d < 64); a[ring] = 1; rgb[ring] = (251, 240, 225)
if kind == "soft":
    ring = (d >= 60) & (d < 62); a[ring] = 0.5; rgb[ring] = 0.5 * np.array((40, 60, 140)) + 0.5 * np.array((251, 240, 225))
if kind == "hole":
    a[(abs(xx - 100) < 6) & (abs(yy - 100) < 6)] = 0
if kind == "crumbs":
    a[10:16, 10:16] = 1
Image.fromarray(np.dstack([rgb, a * 255]).astype(np.uint8), "RGBA").save(out)
`;

async function cutout(dir: string, kind: string): Promise<string> {
  const f = path.join(dir, `${kind}.png`);
  await run("python3", ["-I", "-c", MAKE, f, kind]);
  return f;
}

const opaque = async (f: string) => Number((await run("python3", ["-I", "-c",
  "import sys,numpy as np;from PIL import Image;print(int((np.asarray(Image.open(sys.argv[1]))[...,3]>127).sum()))", f])).stdout);

test("cut-out edge: a background fringe, holes and crumbs are caught; cleaning removes fringe and crumbs without eating the figure", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "edge-"));
  try {
    assert.deepEqual((await alphaEdgeCheck(await cutout(dir, "clean"))).issues, []);
    const halo = await alphaEdgeCheck(await cutout(dir, "halo"));
    assert.ok(halo.halo_share > 0.5 && halo.issues.some((i) => /кайма/.test(i)), JSON.stringify(halo));
    assert.equal((await alphaEdgeCheck(await cutout(dir, "hole"))).holes, 1);
    assert.equal((await alphaEdgeCheck(await cutout(dir, "crumbs"))).crumbs, 1);
    const base = await opaque(path.join(dir, "clean.png"));
    for (const kind of ["halo", "soft", "crumbs"]) {
      const out = path.join(dir, `${kind}-fixed.png`);
      const r = await alphaEdgeClean(await cutout(dir, kind), out);
      assert.deepEqual(r.issues, [], `${kind}: ${JSON.stringify(r)}`);
      const left = await opaque(out);
      assert.ok(left >= base * 0.93 && left <= base * 1.01, `${kind}: фигура ${left} из ${base} px`);
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("prop prompts carry the cut-out contract: flat solid background, no shadow, no people", () => {
  assert.deepEqual(propPromptIssues(PROP_CUTOUT_PROMPT_EN), []);
  assert.equal(propPromptIssues("A clay teapot on a wooden table, soft shadows").length, 3);
});

test("camera window never leaves the canvas, whatever the zoom, focus, drift or shake", () => {
  const canvas = { w: 1620, h: 2880 }, frame = { w: 1080, h: 1920 };
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let i = 0; i < 5000; i++) {
    const cam = { zoom: rnd() * 4 - 0.5, cx: rnd() * 1.6 - 0.3, cy: rnd() * 1.6 - 0.3, dx: (rnd() - 0.5) * 600, dy: (rnd() - 0.5) * 600 };
    const r = cameraWindow(canvas, frame, cam);
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= canvas.w + 1e-6 && r.y + r.h <= canvas.h + 1e-6, JSON.stringify({ cam, r }));
    assert.ok(Math.abs(r.w / r.h - frame.w / frame.h) < 1e-9, "aspect kept");
  }
  const nan = cameraWindow(canvas, frame, { zoom: NaN, cx: NaN, cy: 0.5 });
  assert.equal(nan.w, canvas.w);
  assert.deepEqual([clampFocus(-1), clampFocus(2), clampFocus(NaN)], [0, 1, 0.5]);
});

test("panel camera at a focus outside 0–1 shows no empty edge; the reaction head sits on a soft shadow", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cam-"));
  try {
    const art = path.join(dir, "art.png");
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=white:s=1080x1920", "-frames:v", "1", art]);
    const frame = async (file: string, t: number, r: { x: number; y: number; w: number; h: number }) =>
      (await run("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", `crop=${r.w}:${r.h}:${r.x}:${r.y},format=gray`, "-f", "rawvideo", "pipe:1"], { encoding: "buffer", maxBuffer: 1 << 26 })).stdout as Buffer;
    for (const focus of [-0.4, 1.4]) {
      const out = path.join(dir, `f${focus}.mp4`);
      await renderEditorialPanel({ cut: "detail_wide", focusX: focus, focusY: focus, emotion: "talking", fact: 0 } as never, art, 1, out, 0.5);
      for (const corner of [{ x: 0, y: 0 }, { x: 1072, y: 0 }, { x: 0, y: 1912 }, { x: 1072, y: 1912 }]) {
        const px = await frame(out, 0.1, { ...corner, w: 8, h: 8 });
        assert.ok(Math.min(...px) > 200, `focus ${focus}: пустой край в углу ${JSON.stringify(corner)}`);
      }
    }
    const out = path.join(dir, "reaction.mp4");
    await renderEditorialPanel({ cut: "reaction", focusX: 0.7, focusY: 0.4, emotion: "surprised", fact: 0 } as never, art, 1.4, out, 0.4, { speakerId: "MASHA" });
    const r = reactionHeadRect(0.7);
    // Just below the round head, inside the shadow's reach: darker than the white art.
    const below = await frame(out, 1.0, { x: r.x + REACTION_HEAD_PX / 2 - 20, y: r.y + REACTION_HEAD_PX + 2, w: 40, h: 6 });
    const mean = below.reduce((a, b) => a + b, 0) / below.length;
    assert.ok(mean < 235, `тень под головой: яркость ${mean.toFixed(0)}`);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("blurred backdrop is made once per picture and reused", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "blur-"));
  try {
    const art = path.join(dir, "art.png");
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=540x960", "-frames:v", "1", art]);
    const a = await blurredBackdrop(art, 12);
    const t = (await fs.stat(a)).mtimeMs;
    const b = await blurredBackdrop(art, 12);
    assert.equal(a, b);
    assert.equal((await fs.stat(b)).mtimeMs, t, "not rendered twice");
    assert.notEqual(await blurredBackdrop(art, 20), a, "another blur is another file");
    const probe = (await run("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", a])).stdout.trim();
    assert.equal(probe, "1080,1920");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
