import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { emotionFor, heroReferences, packCrop, packFor, viewFor, viewForAngle, viewsFor } from "./castPack";
import { describeReferenceRole } from "./visualStyle";
import { STUDIO_CAST } from "./cast";

test("every hero has a pack in the index: 4 views, 7 faces, a height and colours", () => {
  for (const c of STUDIO_CAST) {
    const p = packFor(c.id);
    assert.ok(p, c.id);
    assert.equal(Object.keys(p!.views).length, 4, c.id);
    assert.equal(Object.keys(p!.emotions).length, 7, c.id);
    assert.ok(p!.height_m > 1.2 && p!.height_m < 1.9, c.id);
    assert.ok(p!.colours.top, c.id);
  }
});

test("expression text → face on the sheet: the writers' label wins, then the strongest word", () => {
  assert.equal(emotionFor("calm: brows slightly knitted, slight smile"), "calm");
  assert.equal(emotionFor("eyebrows shoot up, eyes wide, mouth a small o — surprised"), "surprised");
  assert.equal(emotionFor("worried, biting the lip"), "afraid");
  assert.equal(emotionFor("warm smile, eyes on the boy"), "joy");
  assert.equal(emotionFor("расстроена, смотрит вниз"), "sad");
  assert.equal(emotionFor(undefined), "calm");
});

test("facing: only the sentence that names the hero counts; the blockout angle maps to the same four views", () => {
  const text = "Aziz walks across in profile. Anvar faces the camera and waves.";
  assert.equal(viewFor(text, ["Aziz", "Азиз"]), "side");
  assert.equal(viewFor(text, ["Anvar", "Анвар"]), "front");
  assert.equal(viewFor("Камол стоит спиной к нам.", ["Камол"]), "back");
  assert.deepEqual([0, 45, 90, 170, -100].map(viewForAngle), ["front", "three_quarter", "side", "back", "side"]);
});

test("facing in one sentence with several heroes goes to the nearest name, not to everyone in it", () => {
  // Simulation «Мастер волчков»: all three heroes got the back view from this sentence.
  const names = { P12: ["Aziz", "Азиз"], P10: ["Anvar", "Анвар"], P07: ["Dilnoza"] };
  assert.deepEqual(viewsFor("Anvar and Dilnoza come up from the right, Aziz from behind.", names), { P12: "back" });
  assert.deepEqual(viewsFor("Aziz, in three-quarter view, holds the top; Anvar faces him in profile.", names), { P12: "three_quarter", P10: "side" });
  assert.deepEqual(viewsFor("In profile, Anvar listens.", names), { P10: "side" }, "a facing word before any name goes to the next name");
});

test("references: turned hero gets the turnaround view, spare slot gets the main hero's face; 3D keeps portraits", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pack-"));
  // a copy of the repo cast folder is not needed: crops go to <root>/data/cache, sheets come from <root>/cast
  fs.symlinkSync(path.resolve("cast"), path.join(root, "cast"));
  const portraitOf = (id: string) => `/portraits/${id}.png`;
  const refs = await heroReferences({
    ids: ["P12", "P10"],
    mainId: "P12",
    slots: 3,
    portraitOf,
    look: "2d",
    expression: "surprised: brows up",
    stagingText: "Aziz runs in from the left in profile. Anvar waits by the bench.",
    namesOf: (id) => (id === "P12" ? ["Aziz"] : ["Anvar"]),
    root,
  });
  assert.deepEqual(refs.map((r) => [r.characterId, r.kind, r.view ?? r.emotion ?? ""]), [
    ["P12", "view", "side"],
    ["P10", "portrait", ""],
    ["P12", "face", "surprised"],
  ]);
  assert.ok(fs.statSync(refs[0].path).size > 1024 && fs.statSync(refs[2].path).size > 1024);
  const tight = await heroReferences({ ids: ["P12", "P10"], mainId: "P12", slots: 2, portraitOf, look: "2d", expression: "joy", root });
  assert.equal(tight.length, 2, "no face when there is no spare slot");
  const threeD = await heroReferences({ ids: ["P12"], mainId: "P12", slots: 3, portraitOf, look: "3d", expression: "joy", stagingText: "Aziz in profile", namesOf: () => ["Aziz"], root });
  assert.deepEqual(threeD.map((r) => r.kind), ["portrait"]);
  const back = await heroReferences({ ids: ["P04"], mainId: "P04", slots: 3, portraitOf, look: "2d", expression: "joy", stagingText: "Kamol walks away from behind.", namesOf: () => ["Kamol"], root });
  assert.deepEqual(back.map((r) => r.kind), ["view"], "no face and no front portrait for a hero seen from behind");
  const half = await heroReferences({ ids: ["P12"], mainId: "P12", slots: 3, portraitOf, look: "2d", stagingText: "Aziz in profile", namesOf: () => ["Aziz"], root });
  assert.deepEqual(half.map((r) => [r.kind, r.path]), [["view", half[0].path], ["identity", "/portraits/P12.png"]], "a spare slot keeps the front face of a half-turned hero");
  assert.equal(await packCrop("NOPE", "view", "side", root), undefined);
  fs.rmSync(root, { recursive: true, force: true });
});

test("prompt roles say what each image is", () => {
  assert.match(describeReferenceRole({ imageIndex: 2, characterId: "P12", kind: "view", view: "side" }), /^Image 2 defines .*in profile/);
  assert.match(describeReferenceRole({ imageIndex: 4, characterId: "P12", kind: "face", emotion: "surprised" }), /^Image 4 is ONLY a close-up of .*face.*not another person/);
  assert.match(describeReferenceRole({ imageIndex: 3, characterId: "P10" }), /^Image 3 defines the exact face/);
  const face = describeReferenceRole({ imageIndex: 4, characterId: "P10", kind: "face", emotion: "joy" });
  assert.doesNotMatch(face, /Anvar \(/, "the face line names the hero once, without the role in brackets");
  assert.match(describeReferenceRole({ imageIndex: 5, characterId: "P12", kind: "identity" }), /SAME .* not another person/);
});
