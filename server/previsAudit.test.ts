import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBlockoutShot, chooseSet, loadPrevisSets, placeCast, type BlockoutShot } from "./previs";
import { auditBlockout, routeAround, validateSet } from "./previsAudit";
import { fuzzSet, FUZZ_PEOPLE } from "./previsFuzz";
import type { SceneItem, SceneMap } from "./types";

const shotOf = (set: ReturnType<typeof chooseSet>, actors: BlockoutShot["actors"]): BlockoutShot => ({
  set_file: set!.file,
  fps: 12,
  seconds: 4,
  actors,
  camera: { keys: [{ t: 0, ...set!.camera }, { t: 4, ...set!.camera }] },
});

test("the audit catches the three defects first found by eye: a hidden seller, a hero stuck in the doorway, a walk through the counter", () => {
  const bazaar = chooseSet("bazaar")!;
  const seller = bazaar.anchors.behind_counter.at;
  const cam = bazaar.camera.at;
  // a customer exactly between the camera and the seller
  const k = 0.55;
  const inFront: [number, number] = [seller[0] + (cam[0] - seller[0]) * (1 - k) * 0.6, seller[1] + (cam[1] - seller[1]) * (1 - k) * 0.6];
  const hidden = auditBlockout({
    shot: shotOf(bazaar, [
      { name: "S", keys: [{ t: 0, at: [seller[0], seller[1], 0] }] },
      { name: "C", keys: [{ t: 0, at: [inFront[0], inFront[1], 0] }] },
    ]),
    solids: bazaar.solids,
    framed: ["S", "C"],
  });
  assert.ok(hidden.some((i) => i.kind === "hidden_by_person" && i.who === "S"), JSON.stringify(hidden));

  const walk = auditBlockout({
    shot: shotOf(bazaar, [{ name: "S", keys: [{ t: 0, at: [seller[0], seller[1], 0] }, { t: 3, at: [seller[0], 0.6, 0] }] }]),
    solids: bazaar.solids,
    framed: ["S"],
  });
  assert.ok(walk.some((i) => i.kind === "walk_through" && i.other === "stall"), JSON.stringify(walk));

  const yard = chooseSet("courtyard")!;
  const door = yard.anchors.door.at;
  const stuck = auditBlockout({
    shot: shotOf(yard, [{ name: "A", keys: [{ t: 0, at: [door[0], door[1], 0] }, { t: 3, at: [door[0] + 0.2, door[1] - 0.1, 0] }] }]),
    solids: yard.solids,
    framed: ["A"],
    entered: ["A"],
    door,
  });
  assert.ok(stuck.some((i) => i.kind === "stuck_at_door"), JSON.stringify(stuck));
});

test("a walk goes round the furniture, never through it", () => {
  const bazaar = chooseSet("bazaar")!;
  const via = routeAround(bazaar.anchors.behind_counter.at, [bazaar.anchors.behind_counter.at[0], 0.4], bazaar.solids);
  assert.ok(via && via.length >= 1, "goes round the counter");
  const people = FUZZ_PEOPLE;
  const map = { locationId: "bazaar", placements: [{ characterId: "A", position: "", anchor: "counter_front" }, { characterId: "B", position: "", anchor: "behind_counter" }] } as unknown as SceneMap;
  const scene = { index: 0, characterId: "B", visibleIds: ["A", "B"], shotPlan: { observableAction: "Bobur walks to Aziz", motionBeats: [], shotSize: "wide", cameraMotion: "static" } } as unknown as SceneItem;
  const r = buildBlockoutShot({ set: bazaar, scene, positions: placeCast(bazaar, ["A", "B"], map), people, seconds: 4 });
  assert.deepEqual(r.audit.left, []);
});

test("every location file: no spot inside furniture or behind a wall, every seat has a seat, every spot in the picture", () => {
  for (const set of loadPrevisSets()) assert.deepEqual(validateSet(set), [], set.id);
});

test("every location × typical scenes: the blockout comes out without a defect the audit can see", () => {
  let cases = 0;
  const left: string[] = [];
  for (const set of loadPrevisSets()) {
    for (const c of fuzzSet(set)) {
      cases++;
      if (c.left.length) left.push(`${c.set} ${c.anchors.join("+")} ${c.size} «${c.action}»: ${c.left.join("; ")}`);
    }
  }
  assert.ok(cases > 10000, `${cases}`);
  assert.deepEqual(left.slice(0, 10), [], `${left.length} of ${cases}`);
});

test("a close-up of the seller is shot from the customers' side of the counter, not from on top of it", () => {
  const bazaar = chooseSet("bazaar")!;
  const map = { locationId: "bazaar", placements: [{ characterId: "A", position: "", anchor: "behind_counter" }] } as unknown as SceneMap;
  const scene = { index: 0, characterId: "A", visibleIds: ["A"], shotPlan: { observableAction: "Aziz talks", motionBeats: [], shotSize: "closeup", cameraMotion: "static" } } as unknown as SceneItem;
  const r = buildBlockoutShot({ set: bazaar, scene, positions: placeCast(bazaar, ["A"], map), people: FUZZ_PEOPLE, seconds: 3 });
  assert.deepEqual(r.audit.left, []);
  assert.ok(r.audit.fixed.some((t) => /camera stands inside stall/.test(t)), r.audit.fixed.join("; "));
  const cam = r.shot.camera.keys[0];
  const stall = bazaar.solids.filter((s) => s.name === "stall");
  assert.ok(stall.every((s) => cam.at[1] < s.y0 - 0.2), `camera at ${cam.at}`);
  assert.ok(cam.lens > bazaar.camera.lens, "a longer lens keeps it a close-up");
});
