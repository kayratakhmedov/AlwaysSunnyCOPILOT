// Geometry audit of a Blender blockout, before Blender runs. Free and pure.
//
// The blockout is written by rules (server/previs.ts) that place people by
// named spots and move them by the words of the shot. Rules alone do not know
// the room: in the first versions customers stood in front of the seller and
// hid her, a hero who came in stayed in the doorway, and the seller walked
// through her own counter. Each was found by a person looking at renders.
// This audit is the studio's own eye for that class of defect: it knows the
// furniture of the location file and the camera, and checks every shot at its
// first and last moment:
//   hidden_by_person  a framed person's head is covered by someone nearer the camera
//   hidden_by_set     a framed person's head is covered by furniture nearer the camera
//   out_of_frame      a framed person's head is outside the picture
//   bump              two people stand inside each other
//   inside_set        a standing person stands inside furniture or a wall
//   walk_through      a walk crosses furniture
//   stuck_at_door     a person who came in ends the shot in the doorway
//   camera_inside     the camera stands inside or over furniture, or behind a wall
// buildBlockoutShot repairs what it can (moves the person aside, routes the
// walk around, widens the camera) and reports what is left.
import type { BlockoutActor, BlockoutShot, Vec2, Vec3 } from "./previs.js";

/** One solid of the location: an axis-aligned box in metres (z up). */
export type Solid = { name: string; x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };

type RawItem = { type?: string; name?: string; at?: number[]; size?: number[]; radius?: number; depth?: number; height?: number; rotate?: number; parts?: RawItem[] };

function solidOf(kind: string | undefined, it: RawItem, at: Vec3, name: string): Solid[] {
  if (kind === "box" && it.size) {
    let [sx, sy] = it.size;
    const sz = it.size[2];
    if (it.rotate) {
      const a = (it.rotate * Math.PI) / 180;
      const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
      [sx, sy] = [sx * c + sy * s, sx * s + sy * c];
    }
    return [{ name, x0: at[0] - sx / 2, x1: at[0] + sx / 2, y0: at[1] - sy / 2, y1: at[1] + sy / 2, z0: at[2] - sz / 2, z1: at[2] + sz / 2 }];
  }
  if (kind === "cylinder") {
    const r = it.radius ?? 0.5, d = it.depth ?? 1;
    return [{ name, x0: at[0] - r, x1: at[0] + r, y0: at[1] - r, y1: at[1] + r, z0: at[2] - d / 2, z1: at[2] + d / 2 }];
  }
  if (kind === "sphere") {
    const r = it.radius ?? 0.5;
    return [{ name, x0: at[0] - r, x1: at[0] + r, y0: at[1] - r, y1: at[1] + r, z0: at[2] - r, z1: at[2] + r }];
  }
  return [];
}

/** Solids of a location file's `set` list (same shapes as tools/blender_blockout.py builds). */
export function setSolids(items: RawItem[]): Solid[] {
  const out: Solid[] = [];
  for (const it of items ?? []) {
    const at = (it.at ?? [0, 0, 0]) as Vec3;
    const name = it.name ?? it.type ?? "item";
    if (it.type === "ground") continue;
    if (it.type === "tree") {
      const h = it.height ?? 4;
      out.push({ name, x0: at[0] - 0.15, x1: at[0] + 0.15, y0: at[1] - 0.15, y1: at[1] + 0.15, z0: 0, z1: h * 0.55 });
      out.push({ name: `${name}_crown`, x0: at[0] - h * 0.3, x1: at[0] + h * 0.3, y0: at[1] - h * 0.3, y1: at[1] + h * 0.3, z0: h * 0.4, z1: h });
    } else if (it.type === "group") {
      for (const p of it.parts ?? []) {
        const pa = (p.at ?? [0, 0, 0]) as Vec3;
        out.push(...solidOf(p.type, p, [at[0] + pa[0], at[1] + pa[1], at[2] + pa[2]], name));
      }
    } else out.push(...solidOf(it.type, it, at, name));
  }
  return out;
}

/** Furniture a standing or walking person bumps into: it reaches from near the floor to above the shin. */
export const isObstacle = (s: Solid) => s.z0 < 0.5 && s.z1 > 0.25;

const R_BODY = 0.2;
/** Clearance a walking body keeps from furniture; an end of the walk closer than that (sitting down at a table) ignores that piece. */
const CLEAR = 0.15;
const inRect = (p: Vec2, s: Solid, pad = 0) => p[0] > s.x0 - pad && p[0] < s.x1 + pad && p[1] > s.y0 - pad && p[1] < s.y1 + pad;

/** Does the segment a→b pass through the rectangle grown by pad? */
export function segmentHits(a: Vec2, b: Vec2, s: Solid, pad: number): boolean {
  const x0 = s.x0 - pad, x1 = s.x1 + pad, y0 = s.y0 - pad, y1 = s.y1 + pad;
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]] as const) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return t1 - t0 > 1e-6;
}

/**
 * A walk from a to b that goes around furniture: the straight line if it is
 * clear, else through one or two corners of what blocks it. Undefined when
 * there is no way round.
 */
export function routeAround(a: Vec2, b: Vec2, solids: Solid[]): Vec2[] | undefined {
  const obs = solids.filter(isObstacle).filter((s) => !inRect(a, s, CLEAR + 0.02) && !inRect(b, s, CLEAR + 0.02));
  const clear = (p: Vec2, q: Vec2) => !obs.some((s) => segmentHits(p, q, s, CLEAR));
  if (clear(a, b)) return [];
  const pad = CLEAR + 0.12;
  const corners: Vec2[] = obs.flatMap((s) => [
    [s.x0 - pad, s.y0 - pad], [s.x1 + pad, s.y0 - pad], [s.x0 - pad, s.y1 + pad], [s.x1 + pad, s.y1 + pad],
  ] as Vec2[]).filter((c) => !obs.some((s) => inRect(c, s, CLEAR)));
  const len = (path: Vec2[]) => path.reduce((n, p, i) => (i ? n + Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0), 0);
  let best: Vec2[] | undefined;
  for (const c of corners) {
    if (clear(a, c) && clear(c, b) && (!best || len([a, c, b]) < len([a, ...best, b]))) best = [c];
  }
  if (best) return best;
  for (const c1 of corners)
    for (const c2 of corners) {
      if (c1 === c2 || !clear(a, c1) || !clear(c1, c2) || !clear(c2, b)) continue;
      if (!best || len([a, c1, c2, b]) < len([a, ...best, b])) best = [c1, c2];
    }
  return best;
}

type Cam = { at: Vec3; look: Vec3; lens: number };
type Box2 = [number, number, number, number];

/** Pinhole camera as Blender renders a 9:16 frame (36 mm sensor on the long side). */
export function projector(cam: Cam, aspect = 9 / 16) {
  const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const n3 = (v: Vec3): Vec3 => {
    const l = Math.hypot(...v) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const f = n3(sub(cam.look, cam.at));
  const r = n3([f[1], -f[0], 0]);
  const u: Vec3 = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  const k = cam.lens / 36;
  const point = (p: Vec3) => {
    const v = sub(p, cam.at);
    const z = dot(v, f);
    return { x: 0.5 + ((dot(v, r) / z) * k) / aspect, y: 0.5 - (dot(v, u) / z) * k, depth: z };
  };
  /** Screen box and nearest depth of an axis-aligned box; undefined when it is behind the camera. */
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): { box: Box2; near: number; far: number } | undefined => {
    const pts = [x0, x1].flatMap((x) => [y0, y1].flatMap((y) => [z0, z1].map((z) => point([x, y, z]))));
    if (pts.some((p) => p.depth < 0.1)) return undefined;
    return {
      box: [Math.min(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.y))],
      near: Math.min(...pts.map((p) => p.depth)),
      far: Math.max(...pts.map((p) => p.depth)),
    };
  };
  return { point, box };
}

const area = (b: Box2) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const inter = (a: Box2, b: Box2): Box2 => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

export type AuditIssue = {
  kind: "hidden_by_person" | "hidden_by_set" | "out_of_frame" | "bump" | "inside_set" | "walk_through" | "stuck_at_door" | "camera_inside";
  who: string;
  other?: string;
  at: "start" | "end";
  text: string;
};

/** Where an actor is at time t (keys are piecewise linear). */
export function actorAt(a: BlockoutActor, t: number): Vec2 {
  const k = a.keys;
  if (t <= k[0].t) return [k[0].at[0], k[0].at[1]];
  for (let i = 1; i < k.length; i++) {
    if (t <= k[i].t) {
      const u = (t - k[i - 1].t) / Math.max(1e-6, k[i].t - k[i - 1].t);
      return [k[i - 1].at[0] + (k[i].at[0] - k[i - 1].at[0]) * u, k[i - 1].at[1] + (k[i].at[1] - k[i - 1].at[1]) * u];
    }
  }
  const l = k[k.length - 1];
  return [l.at[0], l.at[1]];
}

export function auditBlockout(p: {
  shot: BlockoutShot;
  solids: Solid[];
  /** People the camera has to show (close shots: only the main person). */
  framed: string[];
  /** People who came in through the door in this shot, and where the door is. */
  entered?: string[];
  door?: Vec2;
}): AuditIssue[] {
  const { shot, solids } = p;
  const issues: AuditIssue[] = [];
  const add = (i: AuditIssue) => {
    if (!issues.some((x) => x.kind === i.kind && x.who === i.who && x.other === i.other)) issues.push(i);
  };
  const obstacles = solids.filter(isObstacle);
  for (const [when, t, cam] of [
    ["start", 0, shot.camera.keys[0]],
    ["end", shot.seconds, shot.camera.keys[shot.camera.keys.length - 1]],
  ] as const) {
    const proj = projector(cam);
    // The camera itself: never inside furniture, never behind a wall.
    const camIn = solids.find(
      (x) =>
        (cam.at[0] > x.x0 - 0.1 && cam.at[0] < x.x1 + 0.1 && cam.at[1] > x.y0 - 0.1 && cam.at[1] < x.y1 + 0.1 && cam.at[2] > x.z0 - 0.1 && cam.at[2] < x.z1 + 0.1) ||
        // the operator stands on the floor: not on a counter, a bench or a topchan
        (isObstacle(x) && cam.at[2] < 2.2 && inRect([cam.at[0], cam.at[1]], x, 0.2)) ||
        (x.z1 - x.z0 > 2.5 && x.x1 - x.x0 > 4 && cam.at[1] > x.y0)
    );
    if (camIn) add({ kind: "camera_inside", who: "camera", other: camIn.name, at: when, text: `the camera stands inside ${camIn.name}` });
    // Furniture between the camera and the place it looks at, low enough to stand in front of the lens.
    const people = shot.actors.map((a) => {
      const at = actorAt(a, t);
      const h = a.height ?? 1.7;
      const top = a.sit !== undefined ? a.sit + h * 0.5 : h;
      const head = proj.box(at[0] - 0.12, at[0] + 0.12, at[1] - 0.12, at[1] + 0.12, top - 0.28, top);
      const body = proj.box(at[0] - R_BODY, at[0] + R_BODY, at[1] - R_BODY, at[1] + R_BODY, 0, top);
      return { a, at, head, body };
    });
    for (const me of people) {
      const name = me.a.name;
      // Bodies inside each other, people inside furniture.
      for (const o of people) {
        if (o === me || o.a.name < name) continue;
        if (Math.hypot(o.at[0] - me.at[0], o.at[1] - me.at[1]) < 0.42)
          add({ kind: "bump", who: name, other: o.a.name, at: when, text: `${name} and ${o.a.name} stand inside each other` });
      }
      if (me.a.sit === undefined) {
        const s = obstacles.find((x) => inRect(me.at, x, R_BODY - 0.08));
        if (s) add({ kind: "inside_set", who: name, other: s.name, at: when, text: `${name} stands inside ${s.name}` });
      }
      if (!p.framed.includes(name) || !me.head) continue;
      const head = me.head.box;
      const headArea = area(head) || 1e-6;
      const inside = area(inter(head, [0, 0, 1, 1])) / headArea;
      if (inside < 0.5) {
        add({ kind: "out_of_frame", who: name, at: when, text: `${name}'s head is out of the picture` });
        continue;
      }
      for (const o of people) {
        if (o === me || !o.body || o.body.near >= me.head.near - 0.15) continue;
        if (area(inter(head, o.body.box)) / headArea > 0.45)
          add({ kind: "hidden_by_person", who: name, other: o.a.name, at: when, text: `${o.a.name} hides ${name} from the camera` });
      }
      for (const s of solids) {
        if (s.z1 - s.z0 > 2.5 && s.x1 - s.x0 > 4) continue; // walls are behind everybody
        const sb = proj.box(s.x0, s.x1, s.y0, s.y1, s.z0, s.z1);
        // Only furniture wholly between the camera and the head can hide it.
        if (!sb || sb.far >= me.head.near - 0.05) continue;
        if (area(inter(head, sb.box)) / headArea > 0.5)
          add({ kind: "hidden_by_set", who: name, other: s.name, at: when, text: `${s.name} hides ${name}'s head from the camera` });
      }
    }
  }
  for (const a of shot.actors) {
    for (let i = 1; i < a.keys.length; i++) {
      const from: Vec2 = [a.keys[i - 1].at[0], a.keys[i - 1].at[1]];
      const to: Vec2 = [a.keys[i].at[0], a.keys[i].at[1]];
      if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 0.05) continue;
      const s = obstacles.find((x) => !inRect(from, x, CLEAR + 0.02) && !inRect(to, x, CLEAR + 0.02) && segmentHits(from, to, x, CLEAR - 0.02));
      if (s) add({ kind: "walk_through", who: a.name, other: s.name, at: "end", text: `${a.name} walks through ${s.name}` });
    }
    if (p.door && p.entered?.includes(a.name)) {
      const end = actorAt(a, shot.seconds);
      if (Math.hypot(end[0] - p.door[0], end[1] - p.door[1]) < 0.6) add({ kind: "stuck_at_door", who: a.name, at: "end", text: `${a.name} came in and stays in the doorway` });
    }
  }
  return issues;
}

/**
 * Defects of a location file itself: a standing spot inside furniture,
 * behind a wall or outside the location camera's picture, a seat with
 * nothing to sit on, a spot hidden from the camera by furniture. (Two people
 * in one line from the camera are not a file defect: a 9:16 frame is too
 * narrow to keep every pair of spots apart, so each shot's audit moves one
 * of them aside.) Checked by the tests for every
 * file in previs/sets, so a new location cannot bring these in.
 */
export function validateSet(set: { id: string; camera: Cam; anchors: Record<string, { at: Vec2; sit?: number }>; solids: Solid[] }): string[] {
  const out: string[] = [];
  const pr = projector(set.camera);
  for (const [name, a] of Object.entries(set.anchors)) {
    const wall = set.solids.find((x) => x.z1 - x.z0 > 2.5 && x.x1 - x.x0 > 4 && a.at[1] > x.y0 - R_BODY && name !== "door");
    if (wall) out.push(`${set.id}.${name}: behind ${wall.name}`);
    if (a.sit === undefined) {
      const s = set.solids.filter(isObstacle).find((x) => inRect(a.at, x, R_BODY - 0.02));
      if (s) out.push(`${set.id}.${name}: stands inside ${s.name}`);
    } else {
      const seat = set.solids.some((x) => inRect(a.at, x, 0.25) && Math.abs(x.z1 - a.sit!) < 0.2);
      if (!seat) out.push(`${set.id}.${name}: sits at ${a.sit} m with no seat there`);
    }
    const top = a.sit !== undefined ? a.sit + 0.85 : 1.7;
    const head = pr.box(a.at[0] - 0.12, a.at[0] + 0.12, a.at[1] - 0.12, a.at[1] + 0.12, top - 0.28, top);
    if (!head || head.box[0] < 0 || head.box[2] > 1 || head.box[1] < 0 || head.box[3] > 1) {
      if (name !== "door") out.push(`${set.id}.${name}: head outside the location camera's picture`);
      continue;
    }
    for (const s of set.solids) {
      if (s.z1 - s.z0 > 2.5 && s.x1 - s.x0 > 4) continue;
      const sb = pr.box(s.x0, s.x1, s.y0, s.y1, s.z0, s.z1);
      if (sb && sb.far < head.near - 0.05 && area(inter(head.box, sb.box)) / (area(head.box) || 1e-6) > 0.5) out.push(`${set.id}.${name}: ${s.name} hides the head`);
    }
  }
  return out;
}
