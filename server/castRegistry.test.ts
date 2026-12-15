import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CAST, CAST_IDS, castPicture, emotionsOf, frameReferences, missingCastFiles, voiceIdOf } from "./castRegistry.js";
import { probeMedia } from "./media.js";

test("cast: three heroes, every picture of the registry is on disk", () => {
  assert.deepEqual(CAST_IDS, ["keeper", "daughter", "mechanic"]);
  assert.deepEqual(missingCastFiles(), []);
  for (const id of CAST_IDS) {
    assert.equal(CAST[id].acting.length, 3);
    for (const e of emotionsOf(id)) assert.ok(fs.existsSync(castPicture(id, e)), `${id}/${e}`);
  }
});

test("cast manifest: each emotion picture has its own Russian label; the Piper voice probes are never production voices", () => {
  const m = JSON.parse(fs.readFileSync(path.join("assets", "cast", "manifest.json"), "utf8")) as { cast: Record<string, { images: Array<{ file: string; expression_ru?: string }>; voice: { probe_only?: boolean } }> };
  for (const id of CAST_IDS) {
    const labels = m.cast[id].images.filter((i) => /emotion_/.test(i.file)).map((i) => i.expression_ru);
    assert.equal(labels.length, 3);
    assert.equal(new Set(labels).size, 3, `${id}: ${labels.join(" / ")}`);
    assert.equal(m.cast[id].voice.probe_only, true);
  }
  // Nothing in the studio reads the probe files.
  for (const f of fs.readdirSync("server").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")))
    assert.doesNotMatch(fs.readFileSync(path.join("server", f), "utf8"), /_voice_ref\.mp3/, f);
});

test("cast: references of a start frame by shot", () => {
  const talk = frameReferences({ shotMode: "talking_closeup", speaker: "daughter", emotion: "objection", onScreen: ["daughter"] });
  assert.match(talk.paths[0], /daughter\/emotion_02_objection\.png$/);
  assert.match(talk.paths[1], /daughter\/turnaround\.png$/);
  const wide = frameReferences({ shotMode: "broll_motion", speaker: "keeper", emotion: "wry", onScreen: ["keeper", "mechanic"] });
  assert.deepEqual(wide.paths.map((p) => path.relative("assets/cast", path.relative(process.cwd(), p))), ["keeper/turnaround.png", "mechanic/turnaround.png", "keeper/emotion_01_wry.png"], "the speaker's face of the scene joins the sheets");
  const calm = frameReferences({ shotMode: "broll_motion", speaker: "mechanic", emotion: "neutral", onScreen: ["mechanic"] });
  assert.equal(calm.paths.length, 1, "neutral b-roll: the sheet is enough");
  const sign = frameReferences({ shotMode: "talking_closeup", speaker: "keeper", emotion: "signature", onScreen: ["keeper"] });
  assert.match(sign.paths[0], /keeper\/signature_action\.png$/);
  // The whole pack is reachable: every picture of every hero is some scene's reference.
  const used = new Set<string>();
  for (const id of ["keeper", "daughter", "mechanic"] as const) for (const e of [...emotionsOf(id), "neutral"]) {
    for (const p of frameReferences({ shotMode: "talking_closeup", speaker: id, emotion: e, onScreen: [id] }).paths) used.add(path.relative(process.cwd(), p));
  }
  assert.equal(used.size, 18, [...used].join(" "));
  const empty = frameReferences({ shotMode: "broll_motion", speaker: "keeper", emotion: "wry", onScreen: [] });
  assert.equal(empty.styleOnly, true);
  // An unknown emotion falls back to the neutral chest-up, never to a missing file.
  assert.match(castPicture("mechanic", "joy"), /mechanic\/hero_chest_up\.png$/);
});

test("cast: voice_id slots by env name; pictures fit the models' 1536 px", async () => {
  assert.equal(voiceIdOf("keeper", {}), undefined);
  assert.equal(voiceIdOf("keeper", { ELEVENLABS_VOICE_KEEPER: " v1 " }), "v1");
  for (const id of CAST_IDS) {
    const info = await probeMedia(castPicture(id, "turnaround"));
    assert.ok(Math.max(info.width, info.height) <= 1536, `${id}: ${info.width}×${info.height}`);
  }
});
