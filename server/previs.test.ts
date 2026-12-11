import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ANCHOR_VOCABULARY,
  buildBlockoutShot,
  checkFrameAgainstBlockout,
  chooseSet,
  loadPrevisSets,
  placeCast,
  previsEnabled,
  renderBlockout,
  setPrevisDetector,
  type PrevisPerson,
} from "./previs";
import type { SceneItem, SceneMap } from "./types";

const people: PrevisPerson[] = [
  { id: "P10", names: ["Anvar"], heightM: 1.68 },
  { id: "P12", names: ["Aziz"], heightM: 1.35 },
];
const scene = (plan: Record<string, unknown>, extra: Partial<SceneItem> = {}) =>
  ({ index: 0, characterId: "P12", visibleIds: ["P10"], shotPlan: { shotSize: "wide", observableAction: "", cameraMotion: "locked", ...plan }, ...extra }) as unknown as SceneItem;
const map: SceneMap = {
  roomLayout: "courtyard with a topchan",
  keyProps: [],
  placements: [
    { characterId: "P10", position: "Anvar sits on the topchan", anchor: "seat_main" },
    { characterId: "P12", position: "Aziz stands by the gate" },
  ],
};

test("every location file is valid, names its anchors from the shared list and is chosen by the place", () => {
  const sets = loadPrevisSets();
  assert.ok(sets.length >= 7, sets.map((s) => s.id).join(","));
  for (const s of sets) {
    for (const name of Object.keys(s.anchors)) assert.ok((ANCHOR_VOCABULARY as readonly string[]).includes(name), `${s.id}: ${name}`);
    assert.equal(s.camera.at.length, 3, s.id);
  }
  assert.equal(chooseSet("courtyard of the mahalla")?.id, "courtyard");
  assert.equal(chooseSet("evening bazaar stall")?.id, "bazaar");
  assert.equal(chooseSet("home kitchen, low table")?.id, "home");
  assert.equal(chooseSet("carpentry workshop")?.id, "workshop");
  assert.equal(chooseSet("school classroom")?.id, "classroom");
  assert.equal(chooseSet("street by the bus stop")?.id, "street");
  assert.equal(chooseSet("a spaceship")?.id, "plain", "an unknown place gets the plain set, not nothing");
});

test("places: the writer's anchor first, then the words of the position, then free slots; nobody stands inside another", () => {
  const set = chooseSet("courtyard")!;
  const placed = placeCast(set, ["P10", "P12", "P04"], map);
  assert.deepEqual(placed.map((p) => p.anchor), ["seat_main", "door", "left"]);
  assert.equal(placed[0].sit, 0.59, "the topchan is a seat");
  assert.equal(placed[1].sit, undefined);
  const twins = placeCast(set, ["P10", "P12"], { ...map, placements: map.placements.map((p) => ({ ...p, anchor: "center", position: "stands" })) });
  assert.notDeepEqual(twins[0].at, twins[1].at);
});

test("a shot becomes a Blender shot file: walk to a person, a wave, a seated hero, a camera framed by the shot size", () => {
  const set = chooseSet("courtyard")!;
  const positions = placeCast(set, ["P10", "P12"], map);
  const walk = scene({ observableAction: "Aziz walks across the yard to Anvar", motionBeats: ["0-3s: Aziz walks to Anvar", "3-5s: Anvar waves at Aziz"] });
  const { shot, note } = buildBlockoutShot({ set, scene: walk, positions, people, seconds: 5 });
  const aziz = shot.actors.find((a) => a.name === "P12")!;
  const anvar = shot.actors.find((a) => a.name === "P10")!;
  assert.ok(aziz.keys.length >= 3, "Aziz moves");
  const end = aziz.keys[aziz.keys.length - 1].at;
  assert.ok(Math.hypot(end[0] - 1.0, end[1] - 1.45) < 0.8, `Aziz ends next to Anvar: ${end}`);
  assert.equal(anvar.sit, 0.59);
  assert.ok(anvar.arm?.some((k) => k.raise >= 0.7), "Anvar waves");
  assert.match(note, /P12 walks/);
  assert.deepEqual(shot.camera.keys[0].at, set.camera.at, "a wide shot keeps the place's camera");
  assert.deepEqual(shot.camera.keys[0], { ...shot.camera.keys[1], t: 0 }, "locked camera");

  const close = buildBlockoutShot({ set, scene: scene({ shotSize: "closeup", cameraMotion: "slow push in" }), positions, people, seconds: 4 }).shot;
  const d0 = Math.hypot(close.camera.keys[0].at[0] - close.camera.keys[0].look[0], close.camera.keys[0].at[1] - close.camera.keys[0].look[1]);
  const d1 = Math.hypot(close.camera.keys[1].at[0] - close.camera.keys[1].look[0], close.camera.keys[1].at[1] - close.camera.keys[1].look[1]);
  assert.ok(d0 < 2, `a close-up stands close: ${d0}`);
  assert.ok(d1 < d0, "push in");

  const enter = buildBlockoutShot({ set, scene: scene({ observableAction: "Aziz enters through the gate" }), positions, people, seconds: 4 }).shot;
  assert.deepEqual(enter.actors.find((a) => a.name === "P12")!.keys[0].at.slice(0, 2), set.anchors.door.at);

  // the next shot starts where this one ended: who came in is inside
  const entered = buildBlockoutShot({ set, scene: scene({ observableAction: "Aziz enters through the gate" }), positions, people, seconds: 4 });
  const azizEnd = entered.end.find((p) => p.id === "P12")!;
  assert.notDeepEqual(azizEnd.at, set.anchors.door.at);
  const next = buildBlockoutShot({ set, scene: scene({ shotSize: "wide" }), positions: entered.end, people, seconds: 3 }).shot;
  assert.deepEqual(next.actors.find((a) => a.name === "P12")!.keys[0].at.slice(0, 2), azizEnd.at);

  const master = buildBlockoutShot({ set, scene: walk, positions, people, seconds: 1, master: true }).shot;
  assert.equal(master.actors.find((a) => a.name === "P12")!.keys.length, 1, "the master frame shows the start positions only");
});

test("framing against the blockout: a swapped pair fails with a fix for the layout sketch; no vision key is never a defect", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "previs-"));
  const layout = {
    meta: { props: {} },
    frames: [
      { frame: 1, actors: { P10: { in_frame_share: 1, box: [0.6, 0.3, 0.8, 0.7], height_share: 0.4 }, P12: { in_frame_share: 1, box: [0.2, 0.3, 0.35, 0.6], height_share: 0.3 } } },
    ],
  };
  const layoutJson = path.join(dir, "layout.json");
  await fs.writeFile(layoutJson, JSON.stringify(layout));
  const frame = path.join(dir, "f.png");
  await fs.writeFile(frame, Buffer.from([137, 80, 78, 71]));
  const previs = { setId: "courtyard", dir, firstPng: frame, lastPng: frame, layoutJson, sig: "x", note: "" };
  const cast = [{ name: "P10", look: "old man" }, { name: "P12", look: "boy" }];
  const before = process.env.GEMINI_API_KEY;
  try {
    delete process.env.GEMINI_API_KEY;
    setPrevisDetector(undefined);
    const none = await checkFrameAgainstBlockout({ framePath: frame, previs, which: "start", cast });
    assert.equal(none.ok, true);
    assert.match(none.skipped ?? "", /GEMINI_API_KEY/);
    // the eye sees the old man on the left and the boy on the right
    setPrevisDetector(async () => ({ extraPeople: 0, figures: [{ name: "P10", box: [0.15, 0.3, 0.35, 0.7] }, { name: "P12", box: [0.6, 0.35, 0.75, 0.65] }] }));
    const swapped = await checkFrameAgainstBlockout({ framePath: frame, previs, which: "start", cast });
    assert.equal(swapped.ok, false);
    assert.ok(swapped.issues.some((x) => /местами/.test(x)), swapped.issues.join("; "));
    assert.match(swapped.fixHint, /layout sketch/);
    assert.doesNotMatch(swapped.fixHint, /image 1/);
    setPrevisDetector(async (_png, _cast, expected) => ({ extraPeople: 0, figures: expected.map((e) => ({ name: e.name, box: e.box })) }));
    const good = await checkFrameAgainstBlockout({ framePath: frame, previs, which: "start", cast });
    assert.equal(good.ok, true);
    assert.equal(good.people.length, 2, "people boxes for the background check of the end frame");
  } finally {
    setPrevisDetector(undefined);
    if (before !== undefined) process.env.GEMINI_API_KEY = before;
  }
});

test("Blender renders the shot: first and last frame, layout with every person in frame", { skip: !previsEnabled() && "Blender не установлен" }, async () => {
  const set = chooseSet("courtyard")!;
  const positions = placeCast(set, ["P10", "P12"], map);
  const { shot } = buildBlockoutShot({ set, scene: scene({ observableAction: "Aziz walks to Anvar" }), positions, people, seconds: 3 });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "previs-r-"));
  const r = await renderBlockout(shot, dir);
  const layout = JSON.parse(await fs.readFile(r.layoutJson, "utf8"));
  for (const id of ["P10", "P12"]) assert.ok(layout.frames[0].actors[id].in_frame_share > 0.9, id);
  assert.equal((await fs.readFile(r.firstPng)).subarray(1, 4).toString(), "PNG");
  const again = await renderBlockout(shot, dir);
  assert.equal(again.sig, r.sig, "the same shot is not rendered twice");
});

test("writer's anchors are kept only from the shared list; the director reads the blocking; 3D-to-Video needs the layout video", async () => {
  const { normalizeSceneMap } = await import("./writersRoom");
  const m = normalizeSceneMap(
    { roomLayout: "x", keyProps: [], placements: [{ characterId: "P10", position: "sits", anchor: "Seat_Main" }, { characterId: "P12", position: "stands", anchor: "on the moon" }] },
    []
  );
  assert.equal(m.placements[0].anchor, "seat_main");
  assert.equal(m.placements[1].anchor, undefined);
  const { buildDirectorPrompt } = await import("./animationDirector");
  const s = scene({ observableAction: "Aziz walks to Anvar" }, { ruNarration: "", targetSeconds: 4 } as Partial<SceneItem>);
  const prompt = buildDirectorPrompt({ scene: s, hasEndFrame: false, clipSeconds: 5, onScreenSeconds: 4, blockingNote: "P12 walks from the door to P10" });
  assert.match(prompt, /болванке Blender[^\n]*P12 walks/);
  const { WAVESPEED_VIDEO_MODELS } = await import("./waveSpeed");
  const m3d = WAVESPEED_VIDEO_MODELS["wavespeed-ai/3d-to-video"];
  assert.equal(m3d.needsLayoutVideo, true);
  assert.throws(() => m3d.buildInput({ image: "a", prompt: "p", seed: 1 }), /болванки/);
  assert.equal(m3d.buildInput({ image: "a", layoutVideo: "v", prompt: "p", seed: 1 }).video, "v");
});

test("after a jump in time the shot's own text places people, not the master frame", async () => {
  const { loadPrevisSets, placeCast, statedPositions } = await import("./previs.js");
  const set = loadPrevisSets().find((s) => s.id === "courtyard")!;
  const people = [{ id: "P10", names: ["Anvar", "P10"], heightM: 1.7 }, { id: "G08", names: ["neighbor", "G08"], heightM: 1.7 }];
  const master = placeCast(set, ["P10", "G08"], { placements: [{ characterId: "P10", position: "sits", anchor: "seat_main" }, { characterId: "G08", position: "stands in the doorway", anchor: "door" }] } as never);
  assert.equal(master.find((p) => p.id === "G08")!.anchor, "door");
  const scene = { shotPlan: { observableAction: "The neighbor (G08), sitting at the center of the sofa, leans forward and sets the piala on the table. Anvar (P10), sitting at the right end, stays seated with a quiet smile." } } as never;
  const after = statedPositions(set, scene, people, master);
  assert.equal(after.find((p) => p.id === "G08")!.anchor, "seat_main", "the neighbor sits where the text says, not in the door");
  assert.equal(after.find((p) => p.id === "P10")!.anchor, "seat_side");
  // A sentence with movement is the shot's action, not its start.
  const walking = { shotPlan: { observableAction: "The neighbor (G08) walks to the sofa and sits at the center." } } as never;
  assert.equal(statedPositions(set, walking, people, master).find((p) => p.id === "G08")!.anchor, "door");
});

test("a wide shot of people at the side of the place slides the camera to them; the master keeps the place's camera", async () => {
  const { loadPrevisSets, placeCast, buildBlockoutShot } = await import("./previs.js");
  const set = loadPrevisSets().find((s) => s.id === "courtyard")!;
  const people = [{ id: "P10", names: ["Anvar", "P10"], heightM: 1.7 }, { id: "G08", names: ["neighbor", "G08"], heightM: 1.7 }];
  const positions = placeCast(set, ["G08", "P10"], { placements: [{ characterId: "G08", position: "sits", anchor: "seat_main" }, { characterId: "P10", position: "sits", anchor: "seat_side" }] } as never);
  const sofa = { characterId: "G08", visibleIds: ["G08", "P10"], shotPlan: { shotSize: "wide", observableAction: "Both seated on the sofa. The neighbor (G08) shakes Anvar's (P10) hand." } } as never;
  const { shot } = buildBlockoutShot({ set, scene: sofa, positions, people, seconds: 6 });
  const cam = shot.camera.keys[0];
  assert.ok(Math.abs(cam.look[0] - 1.375) < 0.05, `the camera looks at the sofa, not at the middle of the place: ${cam.look}`);
  assert.ok(Math.abs(cam.at[1] - set.camera.at[1]) < 0.05, "same distance as the place's camera");
  const master = buildBlockoutShot({ set, scene: sofa, positions, people, seconds: 6, master: true }).shot;
  assert.deepEqual(master.camera.keys[0].look, set.camera.look, "the master frame keeps the place's camera");
});
