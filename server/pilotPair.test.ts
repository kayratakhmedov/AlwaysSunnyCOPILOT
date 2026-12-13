/**
 * The first sprite packs (MADINA and P08, 2026-12-13): their own emotion names,
 * a 1250×1530 canvas, natural gaps in the hair — and the owner's pinned pair.
 * All free: Pillow, ffmpeg and the studio's gates, no network.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { cleanSprite, PACK_EMOTIONS, packCrop, packFor, packIndex, spriteHeroIds } from "./castPack.js";
import { duoPairIssues, duoRoster, editorialIssues, loglineIssues, toEditorialScenes } from "./editorialCut.js";
import { planBBoard, PLAN_B_FACT } from "./fixtures/planBBoard.js";
import type { VideoOrder } from "./types.js";

const run = promisify(execFile);

const DRAW = `
import sys, os
from PIL import Image, ImageDraw
d = sys.argv[1]
def figure(size=(1250, 1530), top=80, gap=False, face_hole=False, scale=1.0):
    im = Image.new("RGBA", size, (0, 0, 0, 0))
    g = ImageDraw.Draw(im)
    w, h = size
    hw = 0.2 * w * scale
    g.ellipse((w/2 - hw, top, w/2 + hw, top + 0.3*h*scale), fill=(150, 110, 80, 255))
    g.rectangle((w/2 - 0.06*w, top + 0.28*h*scale, w/2 + 0.06*w, top + 0.36*h*scale), fill=(150, 110, 80, 255))
    g.rounded_rectangle((0.1*w, top + 0.36*h*scale, 0.9*w, h - 80), 60, fill=(160, 50, 30, 255))
    if gap:  # a gap between a strand of hair and the head, at the side
        g.ellipse((w/2 - hw + 6, top + 0.12*h, w/2 - hw + 40, top + 0.16*h), fill=(0, 0, 0, 0))
    if face_hole:  # a hole in the middle of the face
        g.ellipse((w/2 - 30, top + 0.12*h, w/2 + 30, top + 0.16*h), fill=(0, 0, 0, 0))
    return im
def save(rel, im):
    p = os.path.join(d, rel); os.makedirs(os.path.dirname(p), exist_ok=True); im.save(p)
save("portrait/front/neutral.png", figure())
save("portrait/front/sadness.png", figure(gap=True))
save("portrait/front/anger.png", figure(face_hole=True))
save("portrait/front/joy.png", figure(scale=1.4))
`;

test("pilot packs: alias names, an upright canvas off the brief, a floating figure and hair gaps are accepted; a hole in the face and a jump in scale are not", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pilot-sprites-"));
  try {
    const pack = path.join(root, "P08");
    await run("python3", ["-c", DRAW, pack]);
    const res = await run("python3", ["tools/sprite_check.py", pack]).catch((e) => e as { stdout: string });
    const rep = JSON.parse(res.stdout) as { ok: string[]; defects: Record<string, string[]>; warnings: Record<string, string[]>; aliases: Record<string, string>; face_box: number[] };
    assert.deepEqual(rep.ok.sort(), ["portrait/front/neutral.png", "portrait/front/sadness.png"]);
    assert.match(rep.defects["portrait/front/anger.png"].join(), /дыра на лице/);
    assert.match(rep.defects["portrait/front/joy.png"].join(), /другого размера/);
    assert.match(rep.warnings["portrait/front/neutral.png"].join(), /холст 1250x1530.*принят/);
    assert.match(rep.warnings["portrait/front/neutral.png"].join(), /низ не срезан/);
    assert.match(rep.warnings["portrait/front/sadness.png"].join(), /просветы/);
    assert.equal(rep.aliases["portrait/front/calm.png"], "portrait/front/neutral.png");
    assert.equal(rep.aliases["portrait/front/sad.png"], "portrait/front/sadness.png");
    assert.equal(rep.face_box.length, 4);
    assert.equal(rep.face_box[2] - rep.face_box[0], rep.face_box[3] - rep.face_box[1], "a square");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("MADINA and P08: every runtime emotion comes from a clean sprite through the aliases, cut with one head square per hero", async () => {
  packIndex(process.cwd());
  assert.deepEqual(spriteHeroIds().filter((id) => id === "MADINA" || id === "P08"), ["MADINA", "P08"]);
  for (const id of ["MADINA", "P08"]) {
    const entry = packFor(id)!;
    assert.ok(entry.sprite_face_box, `${id}: the head square is measured`);
    const [x0, y0, x1, y1] = entry.sprite_face_box!;
    assert.equal(x1 - x0, y1 - y0);
    assert.ok(x1 - x0 >= 300, `${id}: the face is big enough for the badge`);
    for (const e of PACK_EMOTIONS) assert.ok(cleanSprite(id, `portrait/front/${e}.png`), `${id} ${e}`);
    const sizes = new Set<string>();
    for (const e of PACK_EMOTIONS) {
      const head = await packCrop(id, "emotion", e);
      assert.match(head ?? "", new RegExp(`sprite_${e}\\.png$`), `${id} ${e}`);
      const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", head!]);
      sizes.add(stdout.trim());
    }
    assert.equal(sizes.size, 1, `${id}: all emotions cut to one size (no jump)`);
  }
});

test("a hero drawn as sprites never falls back to the sheet: a missing emotion takes the neutral sprite", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "fallback-"));
  try {
    const real = JSON.parse(await fs.readFile("cast/pack_index.json", "utf8"));
    const madina = real.characters.MADINA;
    const packDir = path.join(root, "cast", path.dirname(madina.turnaround), "portrait/front");
    await fs.mkdir(packDir, { recursive: true });
    await fs.copyFile(path.join("cast", path.dirname(madina.turnaround), "portrait/front/neutral.png"), path.join(packDir, "neutral.png"));
    const entry = { ...madina, sprites: { "portrait/front/neutral.png": [] }, sprite_files: { "portrait/front/calm.png": "portrait/front/neutral.png" } };
    await fs.writeFile(path.join(root, "cast/pack_index.json"), JSON.stringify({ characters: { MADINA: entry } }));
    packIndex(root);
    const head = await packCrop("MADINA", "emotion", "angry", root);
    assert.match(head ?? "", /sprite_calm\.png$/);
  } finally {
    packIndex(process.cwd());
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("the owner's pair: MADINA (a host) and P08 argue when pinned; another hero in a pinned order is caught", () => {
  assert.deepEqual(duoPairIssues(["MADINA", "P08"]), []);
  assert.equal(duoPairIssues(["P08", "P08"]).length, 1);
  assert.match(duoPairIssues(["MADINA", "NOBODY"]).join(), /NOBODY/);
  assert.ok(!duoRoster().some((c) => c.id === "MADINA"), "the open pool stays the supporting heroes");
  assert.deepEqual(duoRoster(undefined, ["MADINA", "P08"]).map((c) => c.id), ["MADINA", "P08"]);

  const brief = (duoIds?: [string, string]) =>
    ({ topic: "Свадьба", theses: "", coreMessage: "", verifiedFacts: [PLAN_B_FACT], durationMode: "standard", lengthMode: "short", duoIds } as unknown as VideoOrder);
  const pilot = planBBoard(undefined, ["P08", "MADINA"]);
  const scenes = toEditorialScenes(pilot as never);
  assert.deepEqual(editorialIssues(brief(["MADINA", "P08"]), scenes), []);
  assert.deepEqual(loglineIssues(pilot as never, scenes), []);
  const other = toEditorialScenes(planBBoard() as never); // P08 and P03
  assert.ok(editorialIssues(brief(["MADINA", "P08"]), other).some((m) => /P03 не из пары заказа/.test(m)));
});
