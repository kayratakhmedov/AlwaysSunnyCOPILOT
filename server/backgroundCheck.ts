// Free background check between the first and the last look frame of a shot.
//
// The video model has to get from the first frame to the last one in a few
// seconds. If the two frames disagree about the set (one topchan becomes two,
// sand becomes paving, a bush appears), the clip morphs the set on screen. If
// the blockout camera moves but the look frames do not show the move, the
// model moves furniture instead of the camera. Found on the 2026-12-11 test,
// shot 2.
//
// The check: downscale both frames, hide the people (their boxes, with a
// margin), find the camera move (scale + shift) that best maps the first frame
// onto the last, and measure what still differs. A large residual means the
// set changed. The found move is compared with the camera move the blockout
// shows (from the prop boxes in layout.json).
//
// Boxes: normalised 0..1, origin top-left, [x0, y0, x1, y1].

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Box } from "./framingCheck";

const run = promisify(execFile);

export type Gray = { w: number; h: number; px: Float32Array; rgb: Float32Array }; // rgb: w*h*3, 0..1

export type CameraMove = { scale: number; dx: number; dy: number }; // p_last = scale*(p_first - c) + c + d, c = centre

export type BackgroundTolerance = {
  cell: number; // a grid cell counts as changed above this mean abs colour difference (0..1)
  maxChangedCells: number; // more changed cells than this is a defect
  cellHard: number; // one cell above this is a defect on its own (an object appeared)
  scaleDiff: number; // allowed |found scale / blockout scale - 1|
  shiftDiff: number; // allowed shift difference, share of the frame
  minVisible: number; // share of pixels that must stay unmasked to judge
};

// Calibrated on the 2026-12-11 test frames (see server/backgroundCheck.test.ts).
// Test frames: shot 1 — 0 changed cells (max 0.099); shot 3 — 1 cell (0.133,
// at the edge of a moving person); shot 2 (second topchan, paving instead of
// sand) — 8 cells, max 0.305.
export const DEFAULT_BG_TOLERANCE: BackgroundTolerance = { cell: 0.12, maxChangedCells: 2, cellHard: 0.25, scaleDiff: 0.08, shiftDiff: 0.06, minVisible: 0.25 };

export type BackgroundVerdict = {
  ok: boolean;
  residual: number; // mean over the visible set
  changedCells: number;
  where: string[]; // Russian: where the set changed
  found: CameraMove;
  expected: CameraMove | null;
  issues: string[]; // Russian
  fixHint: string; // English, for the redraw prompt of the last frame
};

/** Decode a picture to a small RGB grid with ffmpeg (already a studio dependency). */
export async function loadSmall(file: string, w = 54, h = 96): Promise<Gray> {
  const { stdout } = await run(
    "ffmpeg",
    ["-v", "error", "-i", file, "-vf", `scale=${w}:${h}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    { encoding: "buffer", maxBuffer: 16 * 1024 * 1024 },
  );
  const buf = stdout as unknown as Buffer;
  const rgb = new Float32Array(w * h * 3);
  const px = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = buf[i * 3] / 255, g = buf[i * 3 + 1] / 255, b = buf[i * 3 + 2] / 255;
    rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
    px[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  return { w, h, px, rgb };
}

function maskOf(w: number, h: number, boxes: Box[], margin: number): Uint8Array {
  const m = new Uint8Array(w * h); // 1 = hidden
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor((b[0] - margin) * w)), x1 = Math.min(w, Math.ceil((b[2] + margin) * w));
    const y0 = Math.max(0, Math.floor((b[1] - margin) * h)), y1 = Math.min(h, Math.ceil((b[3] + margin) * h));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = 1;
  }
  return m;
}

/** Mean abs colour difference of `last` vs `first` moved by `mv`, over pixels
 *  hidden in neither frame. Returns [residual, visible share]. */
export function residualFor(first: Gray, last: Gray, mv: CameraMove, mFirst: Uint8Array, mLast: Uint8Array): [number, number] {
  const { w, h } = last;
  let sum = 0, n = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (mLast[i]) continue;
      // inverse map: where was this point in the first frame
      const u = ((x + 0.5) / w - 0.5 - mv.dx) / mv.scale + 0.5;
      const v = ((y + 0.5) / h - 0.5 - mv.dy) / mv.scale + 0.5;
      const fx = Math.floor(u * first.w), fy = Math.floor(v * first.h);
      if (fx < 0 || fy < 0 || fx >= first.w || fy >= first.h) continue;
      const j = fy * first.w + fx;
      if (mFirst[j]) continue;
      sum += (Math.abs(last.rgb[i * 3] - first.rgb[j * 3]) + Math.abs(last.rgb[i * 3 + 1] - first.rgb[j * 3 + 1]) + Math.abs(last.rgb[i * 3 + 2] - first.rgb[j * 3 + 2])) / 3;
      n++;
    }
  return [n ? sum / n : 1, n / (w * h)];
}

/** Residual per grid cell (cols x rows) for a given move; cells with too few
 *  visible pixels are NaN. Local changes (a chair appears) show up here even
 *  when the mean over the frame stays low. */
export function cellResiduals(first: Gray, last: Gray, mv: CameraMove, mFirst: Uint8Array, mLast: Uint8Array, cols = 6, rows = 8): number[] {
  const { w, h } = last;
  const sum = new Float64Array(cols * rows), cnt = new Float64Array(cols * rows);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (mLast[i]) continue;
      const u = ((x + 0.5) / w - 0.5 - mv.dx) / mv.scale + 0.5;
      const v = ((y + 0.5) / h - 0.5 - mv.dy) / mv.scale + 0.5;
      const fx = Math.floor(u * first.w), fy = Math.floor(v * first.h);
      if (fx < 0 || fy < 0 || fx >= first.w || fy >= first.h) continue;
      const j = fy * first.w + fx;
      if (mFirst[j]) continue;
      const c = Math.min(rows - 1, Math.floor((y / h) * rows)) * cols + Math.min(cols - 1, Math.floor((x / w) * cols));
      sum[c] += (Math.abs(last.rgb[i * 3] - first.rgb[j * 3]) + Math.abs(last.rgb[i * 3 + 1] - first.rgb[j * 3 + 1]) + Math.abs(last.rgb[i * 3 + 2] - first.rgb[j * 3 + 2])) / 3;
      cnt[c]++;
    }
  const minPx = (w * h) / (cols * rows) / 3;
  return Array.from(sum, (v, c) => (cnt[c] >= minPx ? v / cnt[c] : NaN));
}

/** Best camera move first → last by brute force over scale and shift. */
export function findMove(first: Gray, last: Gray, mFirst: Uint8Array, mLast: Uint8Array, minVisible: number): { mv: CameraMove; residual: number; visible: number } {
  let best = { mv: { scale: 1, dx: 0, dy: 0 }, residual: Infinity, visible: 0 };
  const sx = 1 / last.w, sy = 1 / last.h;
  const tryMove = (mv: CameraMove) => {
    const [r, vis] = residualFor(first, last, mv, mFirst, mLast);
    if (vis >= minVisible && r < best.residual) best = { mv, residual: r, visible: vis };
  };
  // coarse
  for (let s = 0.8; s <= 1.2501; s += 0.025)
    for (let dx = -0.2; dx <= 0.2001; dx += 2 * sx)
      for (let dy = -0.1; dy <= 0.1001; dy += 2 * sy) tryMove({ scale: s, dx, dy });
  // fine around the best
  const c = best.mv;
  for (let s = c.scale - 0.0125; s <= c.scale + 0.01251; s += 0.00625)
    for (let dx = c.dx - 2 * sx; dx <= c.dx + 2 * sx + 1e-9; dx += sx)
      for (let dy = c.dy - 2 * sy; dy <= c.dy + 2 * sy + 1e-9; dy += sy) tryMove({ scale: s, dx, dy });
  return best;
}

type LayoutBox = { in_frame_share: number; box: number[] };
type LayoutRow = { props?: Record<string, LayoutBox>; camera?: unknown };
export type LayoutWithProps = { frames: LayoutRow[]; meta?: { camera_moves?: boolean } };

const topLeft = (b: number[]): Box => [b[0], 1 - b[3], b[2], 1 - b[1]];

/** Camera move the blockout shows, fitted on props fully in frame in both the
 *  first and the last frame. null when there are none. */
export function expectedMove(layout: LayoutWithProps): CameraMove | null {
  const still = layout.meta?.camera_moves === false ? { scale: 1, dx: 0, dy: 0 } : null;
  const a = layout.frames[0]?.props, b = layout.frames[layout.frames.length - 1]?.props;
  if (!a || !b) return still;
  const pairs: [Box, Box][] = [];
  for (const k of Object.keys(a)) {
    if (!b[k] || a[k].in_frame_share < 0.98 || b[k].in_frame_share < 0.98) continue;
    pairs.push([topLeft(a[k].box), topLeft(b[k].box)]);
  }
  if (!pairs.length) return still;
  const med = (v: number[]) => v.sort((x, y) => x - y)[Math.floor(v.length / 2)];
  const scale = med(pairs.map(([p, q]) => ((q[2] - q[0]) + (q[3] - q[1])) / Math.max(1e-6, (p[2] - p[0]) + (p[3] - p[1]))));
  const cx = (bx: Box) => (bx[0] + bx[2]) / 2 - 0.5, cy = (bx: Box) => (bx[1] + bx[3]) / 2 - 0.5;
  const dx = med(pairs.map(([p, q]) => cx(q) - scale * cx(p)));
  const dy = med(pairs.map(([p, q]) => cy(q) - scale * cy(p)));
  return { scale, dx, dy };
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function describeMove(mv: CameraMove): string {
  const parts: string[] = [];
  if (mv.scale > 1.03) parts.push(`the camera moves closer: everything gets ${pct(mv.scale - 1)} larger`);
  else if (mv.scale < 0.97) parts.push(`the camera moves back: everything gets ${pct(1 - mv.scale)} smaller`);
  if (Math.abs(mv.dx) > 0.02) parts.push(`the whole picture shifts ${pct(Math.abs(mv.dx))} of the width to the ${mv.dx > 0 ? "right" : "left"}`);
  if (Math.abs(mv.dy) > 0.02) parts.push(`the whole picture shifts ${pct(Math.abs(mv.dy))} of the height ${mv.dy > 0 ? "down" : "up"}`);
  return parts.length ? parts.join(", ") : "the camera does not move";
}

/** Pure part: judge two small frames. */
export function judgeBackground(
  first: Gray, last: Gray, peopleFirst: Box[], peopleLast: Box[], expected: CameraMove | null,
  tol: BackgroundTolerance = DEFAULT_BG_TOLERANCE,
): BackgroundVerdict {
  const margin = 0.03;
  const mF = maskOf(first.w, first.h, peopleFirst, margin);
  const mL = maskOf(last.w, last.h, peopleLast, margin);
  const found = findMove(first, last, mF, mL, tol.minVisible);
  // On a featureless background (sky, a plain wall) many moves fit equally
  // well and the search picks one at random; the move the blockout expects
  // (or a still camera) wins whenever it fits about as well. Seen in the
  // simulation: flat frames failed as "camera zoomed ×0.8".
  const ref: CameraMove = expected ?? { scale: 1, dx: 0, dy: 0 };
  const [refResidual] = residualFor(first, last, ref, mF, mL);
  const best = Number.isFinite(refResidual) && refResidual <= found.residual + 0.005 ? { ...found, mv: ref, residual: refResidual } : found;
  const issues: string[] = [];
  const hints: string[] = [];
  if (!Number.isFinite(best.residual)) {
    // people cover the frame: nothing to judge, not a defect
    return { ok: true, residual: 0, changedCells: 0, where: [], found: best.mv, expected, issues: [], fixHint: "" };
  }
  const cols = 6, rows = 8;
  const cells = cellResiduals(first, last, best.mv, mF, mL, cols, rows);
  const changed = cells.map((v, i) => [v, i] as const).filter(([v]) => v > tol.cell);
  const worst = Math.max(0, ...cells.filter((v) => !Number.isNaN(v)));
  const whereRu = new Set<string>(), whereEn = new Set<string>();
  for (const [, i] of changed) {
    const r = Math.floor(i / cols), c = i % cols;
    const v = r < 3 ? ["вверху", "top"] : r < 6 ? ["в середине", "middle"] : ["внизу", "bottom"];
    const h = c < 2 ? ["слева", "left"] : c < 4 ? ["по центру", "centre"] : ["справа", "right"];
    whereRu.add(`${v[0]} ${h[0]}`);
    whereEn.add(`${v[1]} ${h[1]}`);
  }
  if (changed.length > tol.maxChangedCells || worst > tol.cellHard) {
    issues.push(`фон изменился между первым и последним кадром: ${changed.length} участков из ${cells.filter((v) => !Number.isNaN(v)).length} (${[...whereRu].join(", ")})`);
    hints.push(
      `Keep every prop, the ground, the walls, the plants and all colours exactly as in the first frame: same number of objects, same places, same shapes. The previous attempt changed the ${[...whereEn].join(", ")} of the picture. Only the people may change.`,
    );
  }
  if (expected) {
    const ds = Math.abs(best.mv.scale / expected.scale - 1);
    const dd = Math.hypot(best.mv.dx - expected.dx, best.mv.dy - expected.dy);
    if (ds > tol.scaleDiff || dd > tol.shiftDiff) {
      issues.push(`камера в кадрах: ${describeMoveRu(best.mv)}, а в болванке: ${describeMoveRu(expected)}`);
      hints.push(`Camera from the first frame to this one: ${describeMove(expected)}.`);
    }
  }
  return { ok: issues.length === 0, residual: best.residual, changedCells: changed.length, where: [...whereRu], found: best.mv, expected, issues, fixHint: hints.join(" ") };
}

function describeMoveRu(mv: CameraMove): string {
  const p: string[] = [];
  if (Math.abs(mv.scale - 1) > 0.03) p.push(`масштаб ×${mv.scale.toFixed(2)}`);
  if (Math.abs(mv.dx) > 0.02) p.push(`сдвиг ${pct(mv.dx)} по ширине`);
  if (Math.abs(mv.dy) > 0.02) p.push(`сдвиг ${pct(mv.dy)} по высоте`);
  return p.length ? p.join(", ") : "стоит";
}

/** Full check from files. */
export async function checkBackground(
  firstPng: string, lastPng: string, peopleFirst: Box[], peopleLast: Box[], layout: LayoutWithProps | null,
  tol: BackgroundTolerance = DEFAULT_BG_TOLERANCE,
): Promise<BackgroundVerdict> {
  const [a, b] = await Promise.all([loadSmall(firstPng), loadSmall(lastPng)]);
  return judgeBackground(a, b, peopleFirst, peopleLast, layout ? expectedMove(layout) : null, tol);
}
