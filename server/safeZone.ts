import { brand, FRAME_H, FRAME_W, textWidthPx } from "./brand.js";

/**
 * Shorts safe zone. YouTube draws its buttons over the right edge and its
 * title, channel line and progress bar over the bottom of a vertical video:
 * nothing that must be read or seen goes into the bottom 20% or the right
 * 15% of the frame (brand/brand.json → safeZone). Every overlay the studio
 * draws is placed through these functions and checked before it is drawn.
 */
export interface Rect { name: string; x: number; y: number; w: number; h: number }

export function safeArea(W = FRAME_W, H = FRAME_H) {
  const z = brand().safeZone;
  return { left: z.marginPx, top: z.marginPx, right: Math.floor(W * (1 - z.right)) - z.marginPx, bottom: Math.floor(H * (1 - z.bottom)) - z.marginPx };
}

export function safeZoneIssues(rects: Rect[], W = FRAME_W, H = FRAME_H): string[] {
  const a = safeArea(W, H);
  const out: string[] = [];
  for (const r of rects) {
    if (r.x + r.w > a.right) out.push(`${r.name}: заходит в правые ${Math.round(brand().safeZone.right * 100)}% кадра под кнопки Shorts.`);
    if (r.y + r.h > a.bottom) out.push(`${r.name}: заходит в нижние ${Math.round(brand().safeZone.bottom * 100)}% кадра под подпись и полосу Shorts.`);
    if (r.x < 0 || r.y < 0) out.push(`${r.name}: выходит за край кадра.`);
  }
  return out;
}

/**
 * Caption layout: bottom-centre of the safe area. libass centres a line
 * between its left and right margins, so the right margin covers the
 * buttons and the bottom margin covers the Shorts title.
 */
export function captionLayout(W = FRAME_W, H = FRAME_H) {
  const a = safeArea(W, H);
  const marginL = 72;
  return { marginL, marginR: W - a.right, marginV: H - a.bottom, maxWidth: a.right - marginL };
}

/** Font size for a caption: the brand size, smaller only when a long word would not fit. */
export function captionFontSize(lines: string[], W = FRAME_W, H = FRAME_H): number {
  const s = brand().subtitles;
  const { maxWidth } = captionLayout(W, H);
  const widest = Math.max(1, ...lines.map((l) => textWidthPx(l, 1)));
  const fit = Math.floor((maxWidth - 2 * s.outlinePx) / widest);
  return Math.max(44, Math.min(s.sizePx, fit));
}

/** Where the caption box sits (for the check), lines stacked upwards from the bottom margin. */
export function captionRect(lines: string[], sizePx: number, W = FRAME_W, H = FRAME_H): Rect {
  const L = captionLayout(W, H);
  const out = brand().subtitles.outlinePx;
  const w = Math.max(...lines.map((l) => textWidthPx(l, sizePx))) + 2 * out;
  const h = lines.length * sizePx * 1.22 + 2 * out;
  const cx = (L.marginL + (W - L.marginR)) / 2;
  const rw = Math.ceil(w), rh = Math.ceil(h);
  // libass puts the bottom of the last line on the bottom margin: the box ends exactly there.
  return { name: "Субтитр", x: Math.floor(cx - rw / 2), y: H - L.marginV - rh, w: rw, h: rh };
}

export const REACTION_HEAD_PX = 420;

/** Height kept free above the bottom of the safe area for two caption lines. */
export const CAPTION_BAND_PX = 250;

/** The speaker's head on a reaction panel: opposite the picture's detail, inside the safe area, above the captions. */
export function reactionHeadRect(focusX: number, W = FRAME_W, H = FRAME_H): Rect {
  const a = safeArea(W, H);
  const x = focusX >= 0.5 ? Math.max(a.left, 64) : a.right - REACTION_HEAD_PX;
  return { name: "Голова реакции", x, y: a.bottom - CAPTION_BAND_PX - REACTION_HEAD_PX - 20, w: REACTION_HEAD_PX, h: REACTION_HEAD_PX };
}

/** The on-screen figure (score, percent): top-left, brand font; shrinks if a long figure would reach the right zone. */
export function figureLayout(figure: string, W = FRAME_W, H = FRAME_H): { rect: Rect; sizePx: number; border: number } {
  const a = safeArea(W, H);
  const border = 22;
  const x = 72, y = 248;
  const sizePx = Math.max(56, Math.min(brand().figure.sizePx, Math.floor((a.right - x - 2 * border) / Math.max(1, textWidthPx(figure, 1)))));
  return { rect: { name: "Экранное число", x, y, w: Math.round(textWidthPx(figure, sizePx) + 2 * border), h: Math.round(sizePx * 1.2 + 2 * border) }, sizePx, border };
}

export const COVER_HEAD_PX = 320;

/** The cover (first panel): both arguing heroes' heads, left and right, inside the safe area above the captions. */
export function coverHeadRects(W = FRAME_W, H = FRAME_H): [Rect, Rect] {
  const a = safeArea(W, H);
  const y = a.bottom - CAPTION_BAND_PX - COVER_HEAD_PX - 20;
  return [
    { name: "Герой 1 на обложке", x: Math.max(a.left, 64), y, w: COVER_HEAD_PX, h: COVER_HEAD_PX },
    { name: "Герой 2 на обложке", x: a.right - COVER_HEAD_PX, y, w: COVER_HEAD_PX, h: COVER_HEAD_PX },
  ];
}

/**
 * Every caption a line will produce (1–3 words, brand size or smaller for a
 * long word) inside the safe area. Run on the script, before any art is paid.
 */
export function captionSafeIssues(text: string, pieces: string[][]): string[] {
  return pieces.flatMap((lines) => safeZoneIssues([captionRect(lines, captionFontSize(lines))]).map((m) => `Субтитр «${lines.join(" ")}» в «${text.slice(0, 40)}»: ${m}`));
}
