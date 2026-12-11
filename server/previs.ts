// Blender blockout ("previs") inside every order. Free: Blender runs on the
// studio's own machine, nothing is paid.
//
// For every place of the episode the studio picks a location file
// (previs/sets/*.json: furniture, doors and props at fixed spots, plus named
// anchors such as seat_main or door). The writer names an anchor for every
// character in the scene map; each shot then becomes a small shot file for
// tools/blender_blockout.py: who stands or sits where, who walks where, who
// waves or points, and a camera framed by the shot size. Blender renders the
// first and the last frame and measures every person and prop on screen
// (layout.json). The studio uses this
//   - as an extra image for the master frame and every start/end frame, so the
//     drawing keeps the camera, places, sizes and facing of the plan;
//   - for the free framing check (server/framingCheck.ts) and the background
//     check (server/backgroundCheck.ts) before a clip is paid;
//   - as a plain-text blocking note for the animation director;
//   - as the layout video for wavespeed-ai/3d-to-video when that model is chosen.
// Without Blender (or with STUDIO_PREVIS=off) the order runs as before.
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import type { PrevisAsset, SceneItem, SceneMap } from "./types.js";
import { checkFraming, expectedFromLayout, geminiDetector, type BlockoutLayout, type Box, type CastLook, type Detection, type ExpectedFigure } from "./framingCheck.js";
import { checkBackground } from "./backgroundCheck.js";

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Anchor = { at: Vec2; sit?: number; face?: Vec2; aliases?: string[] };
export type PrevisSet = {
  id: string;
  file: string;
  match: string[];
  camera: { at: Vec3; look: Vec3; lens: number };
  anchors: Record<string, Anchor>;
  props: Array<{ name: string; look: string }>;
};

/** Anchor names every location file uses for its own geometry; the writer picks from these. */
export const ANCHOR_VOCABULARY = [
  "left", "center", "right", "back_left", "back_right", "front_left", "front_right",
  "door", "seat_main", "seat_side", "by_table", "behind_counter", "counter_front",
  "by_tree", "by_window", "by_shelf", "at_board",
] as const;

export function previsSetsDir(): string {
  return path.resolve(process.cwd(), "previs", "sets");
}

let setsCache: { dir: string; sets: PrevisSet[] } | undefined;
export function loadPrevisSets(dir = previsSetsDir()): PrevisSet[] {
  if (setsCache?.dir === dir) return setsCache.sets;
  const sets: PrevisSet[] = [];
  for (const name of fsSync.existsSync(dir) ? fsSync.readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : []) {
    const file = path.join(dir, name);
    const raw = JSON.parse(fsSync.readFileSync(file, "utf8"));
    sets.push({
      id: name.replace(/\.json$/, ""),
      file,
      match: (raw.match ?? []).map((m: string) => m.toLowerCase()),
      camera: raw.camera ?? { at: [0, -4, 1.3], look: [0, 1, 1], lens: 30 },
      anchors: raw.anchors ?? {},
      props: (raw.set ?? []).filter((it: any) => it.name && it.look).map((it: any) => ({ name: it.name, look: it.look })),
    });
  }
  setsCache = { dir, sets };
  return sets;
}

/** The location file that fits the place best (keywords of the place id, its description and the room layout). */
export function chooseSet(placeText: string, sets = loadPrevisSets()): PrevisSet | undefined {
  const text = placeText.toLowerCase();
  let best: PrevisSet | undefined;
  let bestScore = 0;
  for (const s of sets) {
    const score = s.match.reduce((n, m) => n + (m && text.includes(m) ? m.length : 0), 0);
    if (score > bestScore) {
      best = s;
      bestScore = score;
    }
  }
  return best ?? sets.find((s) => s.id === "plain") ?? sets[0];
}

export type PrevisPerson = { id: string; names: string[]; heightM: number };

const SLOTS: Record<number, string[]> = {
  1: ["center"],
  2: ["left", "right"],
  3: ["left", "center", "right"],
  4: ["back_left", "left", "right", "back_right"],
};
const SIT_WORDS = /\b(sits?|sitting|seated|kneels?|kneeling|cross-legged)\b/i;
const STAND_WORDS = /\b(stands?|standing|walks?|walking)\b/i;

function anchorByText(set: PrevisSet, text: string): string | undefined {
  const t = ` ${text.toLowerCase()} `;
  let best: string | undefined;
  let len = 0;
  for (const [name, a] of Object.entries(set.anchors)) {
    for (const alias of a.aliases ?? []) {
      if (alias && t.includes(alias.toLowerCase()) && alias.length > len) {
        best = name;
        len = alias.length;
      }
    }
  }
  if (best) return best;
  const back = /\b(back|background|far|behind)\b/.test(t);
  const front = /\b(foreground|front|near the camera|close to the camera)\b/.test(t);
  const side = /\bleft\b/.test(t) ? "left" : /\bright\b/.test(t) ? "right" : /\b(centre|center|middle)\b/.test(t) ? "center" : undefined;
  if (side) {
    const name = side === "center" ? "center" : back ? `back_${side}` : front ? `front_${side}` : side;
    if (set.anchors[name]) return name;
    if (set.anchors[side]) return side;
  }
  return undefined;
}

export type Placed = { id: string; anchor: string; at: Vec2; sit?: number; face?: Vec2 };

/** Where everybody of the place is at the start of the scene: the writer's anchor, else the anchor the position text names, else a free slot. */
export function placeCast(set: PrevisSet, ids: string[], map?: SceneMap): Placed[] {
  const out: Placed[] = [];
  const slots = SLOTS[Math.min(4, Math.max(1, ids.length))] ?? SLOTS[4];
  let free = 0;
  for (const id of ids) {
    const p = map?.placements.find((x) => x.characterId === id);
    let name = p?.anchor && set.anchors[p.anchor] ? p.anchor : p?.position ? anchorByText(set, p.position) : undefined;
    while (!name) {
      const cand = slots[free % slots.length];
      free++;
      if (set.anchors[cand] && !out.some((o) => o.anchor === cand)) name = cand;
      else if (free > 8) name = Object.keys(set.anchors)[0] ?? "center";
    }
    const a = set.anchors[name] ?? { at: [0, 0.5] as Vec2 };
    const stands = p?.position ? STAND_WORDS.test(p.position) && !SIT_WORDS.test(p.position) : false;
    const same = out.filter((o) => o.anchor === name).length;
    // Two people at one spot stand side by side, not inside each other.
    // A spot in front of a counter stands at its side, so the second person
    // steps further out, never in front of the one behind the counter.
    // In front of a counter the second customer takes the other end of it
    // (mirrored around the counter), so nobody hides the one behind it.
    const cx = set.anchors.behind_counter?.at[0] ?? 0;
    const atX =
      same === 0 ? a.at[0]
      : name === "counter_front" ? (same === 1 ? 2 * cx - a.at[0] : a.at[0] + 0.55 * Math.sign(a.at[0] - cx || 1))
      : a.at[0] + (same % 2 ? 0.55 : -0.55) * Math.ceil(same / 2);
    const atFace: Vec2 | undefined = name === "counter_front" && same === 1 && a.face ? [-a.face[0], a.face[1]] : undefined;
    out.push({ id, anchor: name, at: [r2(atX), r2(a.at[1])], ...(a.sit !== undefined && !stands ? { sit: a.sit } : {}), ...(a.face ? { face: a.face } : {}), ...(atFace ? { face: atFace } : {}) });
  }
  return out;
}

type ArmKey = { t: number; raise: number; bend?: number; side?: "left" | "right" | "both"; dir?: "forward" | "side" };
type HeadKey = { t: number; turn?: number; tilt?: number };
type PosKey = { t: number; at: Vec3; face?: Vec2 };
export type BlockoutActor = { name: string; cast?: string; height?: number; sit?: number; keys: PosKey[]; arm?: ArmKey[]; head?: HeadKey[] };
export type BlockoutShot = {
  set_file: string;
  fps: number;
  seconds: number;
  actors: BlockoutActor[];
  camera: { keys: Array<{ t: number; at: Vec3; look: Vec3; lens: number }> };
};

const norm = (v: Vec2): Vec2 => {
  const l = Math.hypot(v[0], v[1]);
  return l < 1e-6 ? [0, -1] : [v[0] / l, v[1] / l];
};
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Sentences of the shot's English action text that name one person (by any of their names), else the main person. */
function actorOf(sentence: string, people: PrevisPerson[], fallback: string): string {
  const s = sentence.toLowerCase();
  let best = fallback;
  let pos = Infinity;
  for (const p of people) {
    for (const n of p.names) {
      const k = n ? s.indexOf(n.toLowerCase()) : -1;
      if (k >= 0 && k < pos) {
        pos = k;
        best = p.id;
      }
    }
  }
  return best;
}
function namedIn(text: string, people: PrevisPerson[], except: string): string | undefined {
  const s = text.toLowerCase();
  return people.find((p) => p.id !== except && p.names.some((n) => n && s.includes(n.toLowerCase())))?.id;
}

const SHOT_HEIGHT: Record<string, number> = { medium: 1.55, medium_closeup: 0.95, closeup: 0.6 };

/**
 * One shot as a Blender shot file. Pure: everything it needs comes in.
 * `positions` are the place's start positions (placeCast); the shot's own
 * text moves, turns and gestures its people.
 */
export function buildBlockoutShot(params: {
  set: PrevisSet;
  scene: SceneItem;
  positions: Placed[];
  people: PrevisPerson[];
  seconds: number;
  fps?: number;
  /** Master frame of the place: everybody, the location's own wide camera. */
  master?: boolean;
}): { shot: BlockoutShot; note: string; end: Placed[] } {
  const { set, scene, seconds } = params;
  const plan = scene.shotPlan;
  const ids = params.master
    ? params.positions.map((p) => p.id)
    : Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])])).filter(Boolean);
  const people = params.people.filter((p) => ids.includes(p.id));
  const pos = new Map(params.positions.map((p) => [p.id, p]));
  const notes: string[] = [];
  // Anyone missing from the place's map gets a free anchor.
  const missing = ids.filter((id) => !pos.has(id));
  if (missing.length) for (const p of placeCast(set, missing)) pos.set(p.id, p);

  const camAt = set.camera.at;
  const camLook = set.camera.look;
  const toCam = (at: Vec2): Vec2 => norm([camAt[0] - at[0], camAt[1] - at[1]]);
  const centroid = (list: Vec2[]): Vec2 => [list.reduce((s, v) => s + v[0], 0) / list.length, list.reduce((s, v) => s + v[1], 0) / list.length];
  const startAt = ids.map((id) => pos.get(id)!.at);
  const c0 = centroid(startAt.length ? startAt : [[0, 0.5]]);

  const text = params.master ? "" : [plan?.observableAction, ...(plan?.motionBeats ?? []), plan?.reactionNote].filter(Boolean).join(". ");
  const sentences = text.split(/(?<=[.;!?])\s+|\s*\|\s*/).filter((x) => x.trim());
  const tMove0 = r2(Math.min(0.4, seconds * 0.1));
  const tMove1 = r2(Math.max(tMove0 + 0.8, Math.min(seconds * 0.7, seconds - 0.6)));
  const tMid = r2(seconds * 0.45);

  const actors: BlockoutActor[] = [];
  const endAt = new Map<string, Vec2>();
  const walked = new Set<string>();
  for (const id of ids) {
    const p = pos.get(id)!;
    const others = ids.filter((o) => o !== id).map((o) => pos.get(o)!.at);
    // Facing: the anchor's own facing (a seller behind the counter), else
    // towards the camera, turned a little to the others in a group.
    const face: Vec2 = p.face
      ? p.face
      : others.length
        ? norm([toCam(p.at)[0] * 0.6 + norm([centroid(others)[0] - p.at[0], centroid(others)[1] - p.at[1]])[0] * 0.4, toCam(p.at)[1] * 0.6 + norm([centroid(others)[0] - p.at[0], centroid(others)[1] - p.at[1]])[1] * 0.4])
        : toCam(p.at);
    const person = params.people.find((x) => x.id === id);
    actors.push({ name: id, cast: id, ...(person ? { height: person.heightM } : {}), ...(p.sit !== undefined ? { sit: p.sit } : {}), keys: [{ t: 0, at: [p.at[0], p.at[1], 0], face: [r2(face[0]), r2(face[1])] }] });
    endAt.set(id, p.at);
  }
  const actorBy = (id: string) => actors.find((a) => a.name === id)!;

  for (const sentence of sentences) {
    const who = actorOf(sentence, people, scene.characterId);
    if (!ids.includes(who)) continue;
    const a = actorBy(who);
    const s = sentence.toLowerCase();
    // Comes in through the door: starts at the door, ends at the own place.
    if (/\b(enters|comes in|walks in|steps in|comes out|appears (in|at) the (door|gate))\b/.test(s) && set.anchors.door && a.sit === undefined) {
      const door = set.anchors.door.at;
      let own = endAt.get(who)!;
      if (pos.get(who)!.anchor === "door") {
        // Placed at the door: comes in to the main person of the shot, or to the middle.
        const partner = ids.find((x) => x !== who);
        const main = partner ? endAt.get(partner) : undefined;
        const c = set.anchors.center?.at ?? [0, 0.5];
        own = main ? [r2(main[0] + (door[0] < main[0] ? -0.7 : 0.7)), r2(main[1] - 0.2)] : c;
        endAt.set(who, own);
      }
      a.keys = [{ t: 0, at: [door[0], door[1], 0] }, { t: tMove1, at: [own[0], own[1], 0] }];
      walked.add(who);
      notes.push(`${who} enters from the door to (${own.map(r2).join(", ")})`);
      continue;
    }
    const walk = s.match(/\b(walks?|comes?|runs?|steps?|goes|approaches|crosses|hurries|moves)\b(.*)$/);
    // One walk per person and shot: the beats repeat the action of the summary.
    // Nobody walks through a counter or a workbench.
    if (walk && a.sit === undefined && !walked.has(who) && pos.get(who)!.anchor !== "behind_counter") {
      const rest = walk[2];
      const target = namedIn(rest, people, who);
      let to: Vec2 | undefined;
      let label = "";
      if (target) {
        const t = endAt.get(target)!;
        const from = endAt.get(who)!;
        const d = norm([from[0] - t[0], from[1] - t[1]]);
        to = [r2(t[0] + d[0] * 0.65), r2(t[1] + d[1] * 0.65)];
        label = target;
      } else {
        const anchor = anchorByText(set, rest);
        if (anchor && /\b(to|towards?|up to|over to|across|into|approaches)\b|approaches/.test(walk[0])) {
          to = set.anchors[anchor].at;
          label = anchor;
        }
      }
      if (to) {
        const from = endAt.get(who)!;
        a.keys = [a.keys[0], { t: tMove0, at: [from[0], from[1], 0] }, { t: tMove1, at: [to[0], to[1], 0] }];
        // Ends facing the one he came to, else the camera.
        const endFace = target ? norm([endAt.get(target)![0] - to[0], endAt.get(target)![1] - to[1]]) : toCam(to);
        a.keys.push({ t: r2(Math.min(seconds, tMove1 + 0.4)), at: [to[0], to[1], 0], face: [r2(endFace[0]), r2(endFace[1])] });
        endAt.set(who, to);
        walked.add(who);
        notes.push(`${who} walks from (${from.map(r2).join(", ")}) to ${label}`);
        continue;
      }
    }
    const turnTo = s.match(/\b(turns?|looks?|glances?)\b[^.]*?\b(to|towards?|at)\b(.*)$/);
    if (turnTo) {
      const target = namedIn(turnTo[3], people, who);
      if (target) {
        const me = endAt.get(who)!;
        const t = endAt.get(target)!;
        const f = norm([t[0] - me[0], t[1] - me[1]]);
        const last = a.keys[a.keys.length - 1];
        a.keys.push({ t: r2(Math.max(tMid, last.t + 0.3)), at: last.at, face: [r2(f[0]), r2(f[1])] });
        notes.push(`${who} turns to ${target}`);
      }
    }
    const arm: ArmKey[] = [];
    if (/\bwav(es|ing|e)\b/.test(s)) {
      arm.push({ t: 0, raise: 0, dir: "side" }, { t: tMid, raise: 0.75, bend: 0.35, dir: "side" }, { t: r2(tMid + 0.5), raise: 0.6, bend: 0.35, dir: "side" }, { t: r2(Math.min(seconds, tMid + 1)), raise: 0.75, bend: 0.35, dir: "side" });
      notes.push(`${who} waves`);
    } else if (/\bpoints?\b|\bpointing\b/.test(s)) {
      arm.push({ t: 0, raise: 0 }, { t: tMid, raise: 0.55, bend: 0 });
      notes.push(`${who} points`);
    } else if (/\braises? (his|her|a|the)? ?(hand|finger|index)/.test(s)) {
      arm.push({ t: 0, raise: 0 }, { t: tMid, raise: 0.85, bend: 0.5 });
      notes.push(`${who} raises a hand`);
    } else if (/\b(offers?|hands? (it|the|a|him|her)|gives?|holds? out|passes?)\b/.test(s)) {
      arm.push({ t: 0, raise: 0.1, bend: 0.3 }, { t: tMid, raise: 0.4, bend: 0.2 });
      notes.push(`${who} holds something out`);
    } else if (/\b(spreads? (his|her) (hands|arms)|shrugs?)\b/.test(s)) {
      arm.push({ t: 0, raise: 0, side: "both", dir: "side" }, { t: tMid, raise: 0.3, bend: 0.3, side: "both", dir: "side" });
      notes.push(`${who} spreads the hands`);
    }
    if (arm.length) a.arm = arm;
    if (/\bnods?\b|\bnodding\b/.test(s)) a.head = [{ t: 0, tilt: 0 }, { t: tMid, tilt: 15 }, { t: r2(tMid + 0.4), tilt: 0 }];
  }

  // Camera: the place's wide camera for the master and wide shots; closer
  // shots move along the same direction to frame the people of the shot.
  const heightOf = (id: string) => params.people.find((p) => p.id === id)?.heightM ?? 1.7;
  const topOf = (a: BlockoutActor) => (a.sit !== undefined ? a.sit + heightOf(a.name) * 0.5 : heightOf(a.name));
  const camKeyFor = (list: Vec2[], lensScale = 1): { at: Vec3; look: Vec3; lens: number } => {
    const size = params.master ? "wide" : plan?.shotSize ?? "medium";
    if (size === "wide" || !SHOT_HEIGHT[size]) return { at: camAt, look: camLook, lens: set.camera.lens };
    const c = centroid(list);
    const xs = list.map((v) => v[0]);
    const spread = Math.max(...xs) - Math.min(...xs) + 0.6;
    let H = SHOT_HEIGHT[size];
    if (spread > H * (9 / 16) * 0.85) H = (spread / 0.85) * (16 / 9);
    const framed = actors.filter((a) => list.length === actors.length || a.name === scene.characterId);
    const top = Math.max(...(framed.length ? framed : actors).map(topOf));
    // A wide group shot centres on the bodies; a close shot keeps the head near the top.
    const lookZ = H > top * 1.2 ? top * 0.55 : Math.max(0.4, top - H * 0.42);
    const lens = set.camera.lens;
    const d = (H * lens) / 36 * lensScale;
    const dir = norm([camLook[0] - camAt[0], camLook[1] - camAt[1]]);
    return { at: [r2(c[0] - dir[0] * d), r2(c[1] - dir[1] * d), r2(lookZ + 0.05)], look: [r2(c[0]), r2(c[1]), r2(lookZ)], lens };
  };
  // Close shots frame the main person; a medium shot frames everybody of the shot.
  const framedIds = plan?.shotSize === "closeup" || plan?.shotSize === "medium_closeup" ? ids.filter((id) => id === scene.characterId) : ids;
  const startList = (framedIds.length ? framedIds : ids).map((id) => pos.get(id)!.at);
  const endList = (framedIds.length ? framedIds : ids).map((id) => endAt.get(id)!);
  // A locked camera must hold the whole walk of the people it frames.
  const both = [...startList, ...endList];
  const cam0 = camKeyFor(both.length ? both : [c0]);
  let cam1 = cam0;
  const motion = (params.master ? "" : plan?.cameraMotion ?? "").toLowerCase();
  const toward = (k: typeof cam0, scale: number) => ({
    ...k,
    at: [r2(k.look[0] + (k.at[0] - k.look[0]) * scale), r2(k.look[1] + (k.at[1] - k.look[1]) * scale), k.at[2]] as Vec3,
  });
  if (/push|dolly in|zoom in|move(s)? (in|closer)|closer/.test(motion)) {
    cam1 = toward(cam0, 0.8);
    notes.push("camera pushes in");
  } else if (/pull|dolly out|zoom out|reveal|back(s)? out|wider/.test(motion)) {
    cam1 = toward(cam0, 1.25);
    notes.push("camera pulls back");
  } else if (/pan|track|follow/.test(motion)) {
    cam1 = camKeyFor(endList.length ? endList : [c0]);
    notes.push("camera follows the action");
  }
  const shot: BlockoutShot = {
    set_file: set.file,
    fps: params.fps ?? 12,
    seconds: Math.max(1, r2(seconds)),
    actors,
    camera: { keys: [{ t: 0, ...cam0 }, { t: Math.max(1, r2(seconds)), ...cam1 }] },
  };
  const placesNote = ids.map((id) => `${id} ${pos.get(id)!.sit !== undefined ? "sits" : "stands"} at ${pos.get(id)!.anchor}`).join(", ");
  // Where everybody is when the shot ends: the next shot of the place starts there.
  const end = [...pos.values()].map((p) => (endAt.has(p.id) ? { ...p, at: endAt.get(p.id)!, ...(walked.has(p.id) ? { anchor: "moved" } : {}) } : p));
  return { shot, note: [`${set.id}: ${placesNote}`, ...notes].join("; "), end };
}

export function shotSignature(shot: BlockoutShot, video: boolean): string {
  return createHash("sha1").update(JSON.stringify(shot) + (video ? ":video" : "")).digest("hex").slice(0, 12);
}

let blenderOk: boolean | undefined;
/** Blender is installed and the blockout is not switched off (STUDIO_PREVIS=off). */
export function previsEnabled(): boolean {
  if (process.env.STUDIO_PREVIS?.trim().toLowerCase() === "off") return false;
  if (blenderOk === undefined) {
    const r = spawnSync(process.env.BLENDER_BIN?.trim() || "blender", ["--version"], { timeout: 20_000, encoding: "utf8" });
    blenderOk = r.status === 0 && /Blender/.test(r.stdout ?? "");
  }
  return blenderOk && loadPrevisSets().length > 0;
}

export type PrevisRender = { dir: string; firstPng: string; lastPng: string; layoutJson: string; mp4?: string; sig: string };

/** Render one blockout (first and last frame, layout.json; the layout video too when asked). Reuses an earlier render of the same shot. */
export async function renderBlockout(shot: BlockoutShot, dir: string, opts: { video?: boolean } = {}): Promise<PrevisRender> {
  const sig = shotSignature(shot, Boolean(opts.video));
  const out: PrevisRender = {
    dir,
    firstPng: path.join(dir, "first.png"),
    lastPng: path.join(dir, "last.png"),
    layoutJson: path.join(dir, "layout.json"),
    ...(opts.video ? { mp4: path.join(dir, "layout.mp4") } : {}),
    sig,
  };
  const sigFile = path.join(dir, "shot.sig");
  const have = async (f: string) => fs.access(f).then(() => true, () => false);
  if ((await fs.readFile(sigFile, "utf8").catch(() => "")) === sig && (await have(out.firstPng)) && (await have(out.layoutJson)) && (!out.mp4 || (await have(out.mp4)))) return out;
  await fs.mkdir(dir, { recursive: true });
  const shotFile = path.join(dir, "shot.json");
  await fs.writeFile(shotFile, JSON.stringify(shot, null, 1));
  const script = path.resolve(process.cwd(), "tools", "blender_blockout.py");
  const args = ["-b", "--factory-startup", "-P", script, "--", "--shot", shotFile, "--out", dir];
  if (opts.video) args.push("--width", "480", "--height", "854");
  else args.push("--stills", "--width", "360", "--height", "640");
  await new Promise<void>((resolve, reject) => {
    const p = spawn(process.env.BLENDER_BIN?.trim() || "blender", args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (c) => (err = (err + String(c)).slice(-2000)));
    const timer = setTimeout(() => p.kill("SIGKILL"), opts.video ? 600_000 : 180_000);
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`Blender завершился с кодом ${code}: ${err.split("\n").filter((l) => /Error|Traceback/.test(l)).slice(-3).join(" ").slice(0, 300)}`));
    });
  });
  if (!(await have(out.firstPng)) || !(await have(out.layoutJson))) throw new Error("Blender не оставил first.png и layout.json.");
  // The frames folder of a stills render holds two images; a video render's is not needed after the mp4.
  await fs.rm(path.join(dir, "frames"), { recursive: true, force: true });
  await fs.writeFile(sigFile, sig);
  return out;
}

/** Prompt line for an image model that gets the blockout as image `index`. */
export function blockoutImageLine(index: number, which: "start" | "end" | "master"): string {
  return [
    `Image ${index} is only a grey 3D layout sketch of this ${which === "master" ? "place" : "shot"} (simple mannequins and coloured blocks), not a style reference.`,
    `Copy from it exactly: the camera distance, height and angle, where each person ${which === "end" ? "is at the end of the shot" : "stands or sits"}, how big each person is in the frame, which way each one faces, and where the furniture stands.`,
    "Draw the people, faces, clothes, colours and the place itself from the other images, in their style. Never draw the mannequins or the grey blocks.",
  ].join(" ");
}

// ---- Checks of drawn frames against the blockout (free) ----


/** A detector that may also see the expected boxes (the simulator answers from them). */
export type PrevisDetector = (imagePng: Buffer, cast: CastLook[], expected: ExpectedFigure[]) => Promise<Detection>;
let detectorOverride: PrevisDetector | undefined;
let gemini: ReturnType<typeof geminiDetector> | undefined;
/** Tests and the simulator put their own eye here. */
export function setPrevisDetector(d: PrevisDetector | undefined): void {
  detectorOverride = d;
}
function detectorNow(): PrevisDetector | undefined {
  if (detectorOverride) return detectorOverride;
  if (!process.env.GEMINI_API_KEY?.trim()) return undefined;
  gemini = gemini ?? geminiDetector();
  const g = gemini;
  return (png, cast) => g(png, cast);
}

export type BlockoutCheck = { ok: boolean; issues: string[]; warnings: string[]; fixHint: string; people: Box[]; skipped?: string };

/**
 * Framing of a drawn start or end frame against the blockout: who is where
 * and how big, the key props. `skipped` tells why nothing was checked (no
 * free vision key, an error of the vision model): that is never a defect.
 */
export async function checkFrameAgainstBlockout(params: {
  framePath: string;
  previs: PrevisAsset;
  which: "start" | "end";
  cast: CastLook[];
}): Promise<BlockoutCheck> {
  const none = (skipped: string): BlockoutCheck => ({ ok: true, issues: [], warnings: [], fixHint: "", people: [], skipped });
  const detect = detectorNow();
  if (!detect) return none("нет бесплатного ключа зрения (GEMINI_API_KEY)");
  try {
    const layout: BlockoutLayout = JSON.parse(await fs.readFile(params.previs.layoutJson, "utf8"));
    const expected = expectedFromLayout(layout, params.which === "start" ? "first" : "last", { props: true });
    if (!expected.some((e) => e.kind !== "prop")) return none("в болванке нет людей в кадре");
    const v = await checkFraming(await fs.readFile(params.framePath), expected, params.cast, (png, cast) => detect(png, cast, expected));
    const names = new Set(params.cast.map((c) => c.name.toUpperCase()));
    const people = v.detection.figures.filter((f) => f.box && names.has(f.name.toUpperCase())).map((f) => f.box!) as Box[];
    // The redraw prompt has the blockout as one of several images, not image 1.
    const fixHint = v.fixHint.replace(/\bof image 1\b/g, "of the layout sketch").replace(/\bfrom image 1\b/g, "from the layout sketch");
    return { ok: v.ok, issues: v.issues, warnings: v.warnings, fixHint, people };
  } catch (err) {
    return none(`проверка расстановки не выполнилась: ${err instanceof Error ? err.message.slice(0, 160) : "ошибка"}`);
  }
}

/** Background of the end frame against the start frame, outside the people, with the camera move of the blockout. */
export async function checkEndBackground(params: { startPath: string; endPath: string; startPeople: Box[]; endPeople: Box[]; previs: PrevisAsset }): Promise<BlockoutCheck> {
  try {
    const layout = JSON.parse(await fs.readFile(params.previs.layoutJson, "utf8"));
    const v = await checkBackground(params.startPath, params.endPath, params.startPeople, params.endPeople, layout);
    return { ok: v.ok, issues: v.issues, warnings: [], fixHint: v.fixHint, people: params.endPeople };
  } catch (err) {
    return { ok: true, issues: [], warnings: [], fixHint: "", people: [], skipped: `проверка фона не выполнилась: ${err instanceof Error ? err.message.slice(0, 160) : "ошибка"}` };
  }
}

let heights: Record<string, number> | undefined;
/** Height in metres from the hero's model sheet (cast/pack_index.json); 1.7 for anyone else. */
export function castHeightM(id: string): number {
  if (!heights) {
    heights = {};
    try {
      const raw = JSON.parse(fsSync.readFileSync(path.resolve(process.cwd(), "cast", "pack_index.json"), "utf8"));
      for (const [k, v] of Object.entries<any>(raw.characters ?? {})) if (Number(v?.height_m) > 0.5) heights[k.toUpperCase()] = Number(v.height_m);
    } catch {
      // no model sheets: everyone gets the default height
    }
  }
  return heights[id.toUpperCase()] ?? 1.7;
}
