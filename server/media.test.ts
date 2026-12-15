import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BACKDROP_HEX, fitSize, hasAlpha, modelReadyImage, pixelFormat, probeMedia } from "./media.js";
import { castPicture } from "./castRegistry.js";

const run = promisify(execFile);

/** RGB of one pixel. */
async function pixel(file: string, x: number, y: number): Promise<number[]> {
  const { stdout } = await run("ffmpeg", ["-v", "error", "-i", file, "-vf", `crop=1:1:${x}:${y},format=rgb24`, "-f", "rawvideo", "-"], { encoding: "buffer" });
  return [...(stdout as Buffer)];
}

test("media: sizes stay even and within the long side; alpha formats are recognised", () => {
  assert.deepEqual(fitSize(1536, 1024), { w: 1536, h: 1024 });
  assert.deepEqual(fitSize(3000, 2000), { w: 1536, h: 1024 });
  assert.deepEqual(fitSize(864, 1536), { w: 864, h: 1536 });
  assert.deepEqual(fitSize(1001, 2001, 1536).h, 1536);
  assert.equal(fitSize(1001, 2001, 1536).w % 2, 0);
  for (const f of ["rgba", "ya8", "yuva420p", "pal8", "gbrap"]) assert.ok(hasAlpha(f), f);
  for (const f of ["rgb24", "yuv420p", "gray"]) assert.ok(!hasAlpha(f), f);
});

test("media: an RGBA cast picture reaches the models opaque on the neutral backdrop — no black or white halo, ≤1536 px", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-media-"));
  try {
    const src = castPicture("keeper", "neutral");
    assert.ok(hasAlpha(await pixelFormat(src)));
    const out = await modelReadyImage(src, dir);
    assert.notEqual(out, src);
    assert.ok(!hasAlpha(await pixelFormat(out)));
    const info = await probeMedia(out);
    assert.ok(Math.max(info.width, info.height) <= 1536);
    const want = [0x6e, 0x66, 0x5e];
    assert.equal(BACKDROP_HEX, "0x6E665E");
    // Top corners are background (the chest-up fills the bottom edge).
    for (const [x, y] of [[2, 2], [info.width - 3, 2], [Math.round(info.width / 2), 2]]) {
      const px = await pixel(out, x, y);
      assert.ok(px.every((v, k) => Math.abs(v - want[k]) <= 3), `corner ${x},${y}: ${px}`);
    }
    // Cached by content: the second call reuses the file.
    assert.equal(await modelReadyImage(src, dir), out);
    // A big RGBA picture is fitted to the long side as well.
    const big = path.join(dir, "big.png");
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=red@0.5:s=2400x1600,format=rgba", "-frames:v", "1", big]);
    const fitted = await probeMedia(await modelReadyImage(big, dir));
    assert.deepEqual([fitted.width, fitted.height], [1536, 1024]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
