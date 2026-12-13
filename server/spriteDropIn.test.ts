import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { cleanSprite, packCrop, packIndex } from "./castPack.js";

const run = promisify(execFile);

// Draws test sprites with Pillow: a clean chest-up figure, and the defects the brief forbids.
const DRAW = `
import sys, os
from PIL import Image, ImageDraw
d = sys.argv[1]
def figure(size=(1536, 2048), bg=(0, 0, 0, 0), top=200, halo=False):
    im = Image.new("RGBA", size, bg)
    g = ImageDraw.Draw(im)
    w, h = size
    g.ellipse((w*0.3, top, w*0.7, top + h*0.45), fill=(150, 110, 80, 255), outline=(251, 240, 225, 255) if halo else None, width=10 if halo else 0)
    g.rectangle((w*0.1, h*0.62, w*0.9, h), fill=(40, 70, 120, 255))
    return im
def save(rel, im):
    p = os.path.join(d, rel); os.makedirs(os.path.dirname(p), exist_ok=True); im.save(p)
save("portrait/front/calm.png", figure())
save("portrait/front/joy.png", figure(halo=True))
save("portrait/front/smile.png", figure())
save("portrait/q3_l/calm.png", figure().convert("RGB"))
save("portrait/q3_r/calm.png", figure(size=(1024, 1024)))
save("gesture/front/point.png", figure(top=20))
`;

test("new sprites drop in: files in the folder are checked by name, canvas, alpha and edges; only clean ones are used", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sprites-"));
  try {
    const pack = path.join(root, "cast/packs/P08");
    await run("python3", ["-c", DRAW, pack]);
    const res = await run("python3", ["tools/sprite_check.py", pack]).catch((e) => e as { stdout: string; code: number });
    assert.equal((res as { code?: number }).code, 1, "a defect fails the check");
    const rep = JSON.parse(res.stdout) as { ok: string[]; defects: Record<string, string[]>; missing: number };
    assert.deepEqual(rep.ok, ["portrait/front/calm.png"]);
    assert.match(rep.defects["portrait/front/joy.png"].join(), /кайма/);
    assert.match(rep.defects["portrait/front/smile.png"].join(), /имя не по ТЗ/);
    assert.match(rep.defects["portrait/q3_l/calm.png"].join(), /прозрачн/);
    assert.match(rep.defects["portrait/q3_r/calm.png"].join(), /холст 1024x1024/);
    assert.match(rep.defects["gesture/front/point.png"].join(), /над головой/);
    assert.equal(rep.missing, 59 - 5, "the brief lists 59 drawings; five of them are here");

    // The index lists them; the studio takes the clean portrait as the head, the rest stays on the sheet.
    const real = JSON.parse(await fs.readFile("cast/pack_index.json", "utf8"));
    // A brief-size test sprite: the real pack's measured head square and aliases do not apply to it.
    const { sprite_face_box: _box, sprite_files: _files, ...p08 } = real.characters.P08;
    const entry = { ...p08, sprites: { "portrait/front/calm.png": [], "portrait/front/joy.png": rep.defects["portrait/front/joy.png"] } };
    await fs.writeFile(path.join(root, "cast/pack_index.json"), JSON.stringify({ characters: { P08: entry } }));
    packIndex(root);
    assert.ok(cleanSprite("P08", "portrait/front/calm.png", root));
    assert.equal(cleanSprite("P08", "portrait/front/joy.png", root), undefined, "a sprite with a defect is not used");
    const head = await packCrop("P08", "emotion", "calm", root);
    assert.match(head ?? "", /sprite_calm\.png$/);
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "stream=width,height,pix_fmt", "-of", "csv=p=0", head!]);
    assert.match(stdout.trim(), /^900,900,rgb24/, "an opaque face square, like the sheet's");
    // The sprite's transparent corner is the sheet's cream, not black (the round badge masks by a circle).
    const px = await run("ffmpeg", ["-v", "error", "-i", head!, "-vf", "crop=1:1:5:5", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { encoding: "buffer" });
    assert.deepEqual([...(px.stdout as Buffer)], [251, 240, 225]);
  } finally {
    packIndex(process.cwd());
    await fs.rm(root, { recursive: true, force: true });
  }
});
