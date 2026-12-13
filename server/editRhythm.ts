// Rhythm of the illustrated edit, as the references cut it (@koshvkurse,
// @baronques, @MassInfluence): the camera never moves linearly and never
// stands still longer than 3 s, the speaker's face changes sides with the
// speaker (shot–reverse-shot), the punchline goes to a tight close-up, a new
// part of the story arrives with a whip, and the next voice leads the cut.
import { FRAME_H, FRAME_W } from "./brand.js";
import type { EditorialPanel } from "./editorialCut.js";
import { CAPTION_BAND_PX, figureLayout, safeArea, type Rect } from "./safeZone.js";
import type { SceneItem } from "./types.js";

export const FPS = 30;
/** Longest a framing may stay unchanged (owner's brief: 1.5–3 s). */
export const MAX_STILL_SEC = 3;
/** A camera move lands in 200 ms with a fast start and soft stop. */
export const SNAP_FRAMES = 6;
/** Whip between parts of the story: 100 ms out + 100 ms in, blurred along the move. */
export const WHIP_FRAMES = 3;
/** The next line's voice starts this long before the picture cuts to its speaker. */
export const J_CUT_SEC = 0.12;
export const ZOOM_WIDE = 1.015;
export const ZOOM_DETAIL = 1.295;
const ZOOM_STEP = 0.12;
/** Continuous slow drift over a panel: the frame always breathes (2–4%). */
export const DRIFT = 0.03;

/**
 * cubic-bezier(0.22, 1, 0.36, 1) — fast start, soft stop — as an FFmpeg
 * expression of progress x (clipped to 0–1). Quartic ease-out is within 2% of it.
 */
export const easeExpr = (x: string) => `(1-pow(1-clip(${x},0,1),4))`;
export const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 4);

export interface CameraKey { frame: number; zoom: number }

/**
 * Framings of one panel: where the camera holds and when it moves. A view
 * longer than MAX_STILL_SEC is split: the camera steps one size in and back,
 * so a long line never sits on one picture.
 */
export function cameraKeys(cut: EditorialPanel["cut"], frames: number, mid: number): CameraKey[] {
  const views: CameraKey[] = cut === "wide_detail" ? [{ frame: 0, zoom: ZOOM_WIDE }, { frame: mid, zoom: ZOOM_DETAIL }]
    : cut === "detail_wide" ? [{ frame: 0, zoom: ZOOM_DETAIL }, { frame: mid, zoom: ZOOM_WIDE }]
    : [{ frame: 0, zoom: ZOOM_WIDE }];
  const max = MAX_STILL_SEC * FPS;
  const keys: CameraKey[] = [];
  views.forEach((v, i) => {
    const end = views[i + 1]?.frame ?? frames;
    const parts = Math.max(1, Math.ceil((end - v.frame) / max));
    const step = v.zoom > ZOOM_WIDE + 0.1 ? -ZOOM_STEP : ZOOM_STEP;
    for (let k = 0; k < parts; k++)
      keys.push({ frame: Math.round(v.frame + ((end - v.frame) * k) / parts), zoom: v.zoom + (k % 2 ? step : 0) });
  });
  return keys;
}

/** Longest stretch of a panel, in seconds, with no change of framing. */
export function longestStillSec(keys: CameraKey[], frames: number): number {
  let longest = 0;
  keys.forEach((k, i) => { longest = Math.max(longest, ((keys[i + 1]?.frame ?? frames) - k.frame) / FPS); });
  return longest;
}

/** Light push on a macro close-up or its wide partner (owner: 5–12%): the picture is drawn for the frame, nothing is enlarged. */
export const MACRO_PUSH = 0.08;

/**
 * Zoom of one of the two pictures of a macro pair: a slow eased push of
 * MACRO_PUSH over its own part of the panel (frames from..to), with the
 * panel's whip kick at its outer edge.
 */
export function pushExpr(from: number, to: number, whip: { in?: boolean; out?: boolean; frames: number }): string {
  // A gentle quadratic ease: a slow push, not the snap of a framing change.
  const parts = [`${ZOOM_WIDE}`, `${MACRO_PUSH}*(1-pow(1-clip((on-${from})/${Math.max(1, to - from)},0,1),2))`];
  if (whip.in) parts.push(`0.08*(1-${easeExpr(`on/${WHIP_FRAMES * 2}`)})`);
  if (whip.out) parts.push(`0.08*${easeExpr(`(on-${whip.frames - WHIP_FRAMES})/${WHIP_FRAMES}`)}`);
  return parts.join("+");
}

/** The zoom of a panel as an FFmpeg zoompan expression: eased steps between framings, a slow drift, an optional whip kick. */
export function zoomExpr(keys: CameraKey[], frames: number, whip: { in?: boolean; out?: boolean } = {}): string {
  const parts = [`${keys[0].zoom}`, `${DRIFT}*(0.5-0.5*cos(PI*on/${Math.max(1, frames - 1)}))`];
  keys.slice(1).forEach((k, i) => parts.push(`${(k.zoom - keys[i].zoom).toFixed(4)}*${easeExpr(`(on-${k.frame})/${SNAP_FRAMES}`)}`));
  if (whip.in) parts.push(`0.08*(1-${easeExpr(`on/${WHIP_FRAMES * 2}`)})`);
  if (whip.out) parts.push(`0.08*${easeExpr(`(on-${frames - WHIP_FRAMES})/${WHIP_FRAMES}`)}`);
  return parts.join("+");
}

/** Hero 1 (voices the stereotype) always on the left, hero 2 (breaks it) on the right: the eyeline of an argument. */
export const speakerSide = (speaker: 1 | 2) => (speaker === 1 ? "left" : "right");

/** The speaker's head over a panel: a medium close-up at the edge of their side. */
export const SPEAKER_HEAD_PX = 340;
/** The punchline's tight close-up: 70% of the frame width (owner's brief: 60–80%). */
export const PUNCH_HEAD_PX = Math.round(FRAME_W * 0.7);
/** Most a sprite may be enlarged before it goes soft. */
export const MAX_UPSCALE = 1.6;

const inside = (x: number, y: number, r: Rect, m: number) => x >= r.x - m && x <= r.x + r.w + m && y >= r.y - m && y <= r.y + r.h + m;

/**
 * Where the speaker's head goes: low on the speaker's side, above the
 * captions; if the picture's detail is there, high on the same side (under
 * the figure). The side never changes — that is the shot–reverse-shot.
 * Undefined when both places would cover the detail.
 */
export function speakerHeadRect(speaker: 1 | 2, focusX: number, focusY: number, figure?: string, W = FRAME_W, H = FRAME_H): Rect | undefined {
  const a = safeArea(W, H), d = SPEAKER_HEAD_PX;
  const x = speakerSide(speaker) === "left" ? a.left : a.right - d;
  const fig = figure ? figureLayout(figure, W, H).rect : undefined;
  const low = { name: "Голова говорящего", x, y: a.bottom - CAPTION_BAND_PX - d - 20, w: d, h: d };
  const high = { name: "Голова говорящего", x, y: a.top + (fig && fig.x < x + d && x < fig.x + fig.w ? fig.h + 16 : 0), w: d, h: d };
  const fx = focusX * W, fy = focusY * H;
  return [low, high].find((r) => !inside(fx, fy, r, 60));
}

/** The tight close-up of the punchline: centred, above the captions, as large as the sprite allows without going soft. */
export function punchHeadRect(spriteWidthPx: number, W = FRAME_W, H = FRAME_H): Rect {
  const a = safeArea(W, H);
  const d = Math.max(420, Math.min(PUNCH_HEAD_PX, Math.round(spriteWidthPx * MAX_UPSCALE), a.right - a.left));
  return { name: "Крупный план панчлайна", x: Math.round((a.left + a.right) / 2 - d / 2), y: a.bottom - CAPTION_BAND_PX - d - 20, w: d, h: d };
}

type Scene = Pick<SceneItem, "editorialPanel">;

/** The punchline: the line after the one dramatic pause, else the first line of the conclusion. */
export function punchlineIndex(scenes: Scene[]): number | undefined {
  const i = scenes.findIndex((s) => s.editorialPanel?.pauseBefore);
  if (i > 0) return i;
  const c = scenes.findIndex((s) => s.editorialPanel?.beat === "conclusion");
  return c > 0 ? c : undefined;
}

/** A new part of the story starts here: the cut into it is a whip, not a plain cut. */
export const isBeatChange = (scenes: Scene[], i: number) =>
  i > 0 && Boolean(scenes[i].editorialPanel?.beat) && scenes[i].editorialPanel?.beat !== scenes[i - 1].editorialPanel?.beat;

/**
 * Picture lengths with J-cuts. The voice keeps its slots; inside a dialogue
 * (the speaker changes, same part of the story, no dramatic pause) the
 * picture of the next speaker arrives J_CUT_SEC after their first word, so
 * the answer is heard a beat before it is seen. Total length is unchanged.
 * Returns the lengths and where each picture starts relative to its voice slot.
 */
export function jCutPictureSeconds(scenes: Array<Pick<SceneItem, "editorialPanel" | "ruWords" | "uzWords">>, slots: number[], lang?: "ru" | "uz"): { seconds: number[]; delay: number[] } {
  const delay = scenes.map((s, i) => {
    const p = s.editorialPanel, prev = scenes[i - 1]?.editorialPanel;
    if (!p || !prev || i === 0 || p.pauseBefore || isBeatChange(scenes, i) || p.cut === "motion" || prev.cut === "motion" || !p.speaker || p.speaker === prev.speaker) return 0;
    const words = lang === "uz" ? s.uzWords : s.ruWords;
    const lead = words?.[0]?.t0 ?? 0;
    // Each picture keeps at least a second; the moment the voice starts is what the cut follows.
    return Math.max(0, Math.min(lead + J_CUT_SEC, slots[i] - 1, slots[i - 1] - 1));
  });
  const seconds = slots.map((d, i) => Number((d - delay[i] + (delay[i + 1] ?? 0)).toFixed(3)));
  return { seconds, delay };
}

/**
 * Rhythm of the whole edit, checked before any art is paid for (with the
 * planned seconds) and again on the voiced lengths.
 */
export function editRhythmIssues(scenes: Array<Pick<SceneItem, "editorialPanel" | "index">>, seconds: number[]): string[] {
  const issues: string[] = [];
  const panels = scenes.map((s) => s.editorialPanel);
  if (!panels.length || panels.some((p) => !p)) return issues;
  const total = seconds.reduce((a, b) => a + b, 0);
  // A face (both heroes on the cover, or the speaker) is on screen within the first 4 s.
  let t = 0, face: number | undefined;
  panels.forEach((p, i) => {
    if (face === undefined && p!.cut !== "motion" && (i === 0 || p!.speaker)) face = t;
    t += seconds[i];
  });
  if (face === undefined || face > 4) issues.push("Лицо героя впервые появляется позже 4-й секунды: старт идёт с крупного или средне-крупного плана говорящего.");
  // Shot–reverse-shot: each speaker's head on their own side, whenever the detail allows.
  panels.forEach((p, i) => {
    if (i === 0 || p!.cut === "motion" || p!.cut === "reaction" || !p!.speaker) return;
    if (!speakerHeadRect(p!.speaker, p!.focusX, p!.focusY, p!.figure))
      issues.push(`План ${scenes[i].index + 1}: деталь картинки стоит там, где голова говорящего (${speakerSide(p!.speaker) === "left" ? "слева" : "справа"}): сдвиньте деталь к центру или к другому краю.`);
  });
  const punch = punchlineIndex(scenes);
  if (punch === undefined) issues.push("Нет панчлайна для плотного крупного плана: поставьте драматическую паузу перед сломом или часть «Вывод».");
  // The subject of the argument holds the screen at least 40% of the time.
  const faceTime = panels.reduce((n, p, i) => n + (p!.cut === "reaction" || i === punch ? seconds[i] / 2 : 0), 0);
  if (total && (total - faceTime) / total < 0.4) issues.push(`Предмет спора на экране ${Math.round(((total - faceTime) / total) * 100)}% времени, нужно не меньше 40%.`);
  // No framing stays unchanged longer than 3 s.
  panels.forEach((p, i) => {
    if (p!.cut === "motion") return;
    const frames = Math.max(1, Math.round(seconds[i] * FPS));
    const still = longestStillSec(cameraKeys(p!.cut, frames, Math.round(frames / 2)), frames);
    if (still > MAX_STILL_SEC + 1e-9) issues.push(`План ${scenes[i].index + 1}: картинка не меняется ${still.toFixed(1)} с (норма до ${MAX_STILL_SEC} с).`);
  });
  return issues;
}
