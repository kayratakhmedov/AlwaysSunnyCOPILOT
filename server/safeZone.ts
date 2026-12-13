import { brand, FRAME_H, FRAME_W, textWidthPx } from "./brand.js";

/**
 * One safe zone for every platform the same .mp4 goes to: YouTube Shorts,
 * Instagram Reels, TikTok and Telegram. Each edge takes the strictest of them
 * (brand/brand.json → safeZone): top 14% (Reels/TikTok header), bottom 25%
 * (Reels/TikTok caption, nick and audio line; Shorts title), right 15%
 * (buttons), left 6%. Every overlay the studio draws is placed through these
 * functions and checked before it is drawn, so one render fits all four.
 */
export interface Rect { name: string; x: number; y: number; w: number; h: number }

export function safeArea(W = FRAME_W, H = FRAME_H) {
  const z = brand().safeZone;
  return {
    left: Math.ceil(W * z.left) + z.marginPx, top: Math.ceil(H * z.top) + z.marginPx,
    right: Math.floor(W * (1 - z.right)) - z.marginPx, bottom: Math.floor(H * (1 - z.bottom)) - z.marginPx,
  };
}

export function safeZoneIssues(rects: Rect[], W = FRAME_W, H = FRAME_H): string[] {
  const a = safeArea(W, H);
  const out: string[] = [];
  const z = brand().safeZone;
  const pc = (v: number) => Math.round(v * 100);
  for (const r of rects) {
    if (r.x + r.w > a.right) out.push(`${r.name}: заходит в правые ${pc(z.right)}% кадра под кнопки Shorts, Reels и TikTok.`);
    if (r.y + r.h > a.bottom) out.push(`${r.name}: заходит в нижние ${pc(z.bottom)}% кадра под подпись, ник и звук Reels/TikTok и название Shorts.`);
    if (r.y < a.top) out.push(`${r.name}: заходит в верхние ${pc(z.top)}% кадра под шапку Reels и TikTok.`);
    if (r.x < a.left) out.push(`${r.name}: заходит в левые ${pc(z.left)}% кадра — край, который Reels закрывает.`);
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
  const marginL = a.left;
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
  const x = focusX >= 0.5 ? a.left : a.right - REACTION_HEAD_PX;
  return { name: "Голова реакции", x, y: a.bottom - CAPTION_BAND_PX - REACTION_HEAD_PX - 20, w: REACTION_HEAD_PX, h: REACTION_HEAD_PX };
}

/** The on-screen figure (score, percent): top-left, brand font; shrinks if a long figure would reach the right zone. */
export function figureLayout(figure: string, W = FRAME_W, H = FRAME_H): { rect: Rect; sizePx: number; border: number } {
  const a = safeArea(W, H);
  const border = 22;
  const x = a.left, y = a.top;
  const sizePx = Math.max(56, Math.min(brand().figure.sizePx, Math.floor((a.right - x - 2 * border) / Math.max(1, textWidthPx(figure, 1)))));
  return { rect: { name: "Экранное число", x, y, w: Math.round(textWidthPx(figure, sizePx) + 2 * border), h: Math.round(sizePx * 1.2 + 2 * border) }, sizePx, border };
}

export const COVER_HEAD_PX = 320;

/** The cover (first panel): both arguing heroes' heads, left and right, inside the safe area above the captions. */
export function coverHeadRects(W = FRAME_W, H = FRAME_H): [Rect, Rect] {
  const a = safeArea(W, H);
  const y = a.bottom - CAPTION_BAND_PX - COVER_HEAD_PX - 20;
  return [
    { name: "Герой 1 на обложке", x: a.left, y, w: COVER_HEAD_PX, h: COVER_HEAD_PX },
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

/** Where the important detail of a picture may sit, as 0–1 of the frame (for the writer and the board check). */
export function safeFocusBox() {
  const z = brand().safeZone;
  return { minX: z.left, maxX: 1 - z.right, minY: z.top, maxY: 1 - z.bottom };
}

/** One sentence for image prompts: keep the subject out of every platform's interface. */
export function safeZonePromptEn(): string {
  const z = brand().safeZone;
  const pc = (v: number) => Math.round(v * 100);
  return `Keep the main subject and any face inside the central safe area: away from the top ${pc(z.top)}%, the bottom ${pc(z.bottom)}%, the right-hand ${pc(z.right)}% and the left-hand ${pc(z.left)}% of the frame (phone interfaces of Shorts, Reels and TikTok cover them).`;
}

/**
 * A label stamped over the art (signRu / signUz): the brand font on a paper
 * plate, right-aligned at the top of the safe area, under the on-screen
 * figure when there is one. One line, shrunk to fit.
 */
export function signLayout(sign: string, figure?: Rect, W = FRAME_W, H = FRAME_H): { rect: Rect; sizePx: number; border: number } {
  const a = safeArea(W, H);
  const border = 18;
  const room = a.right - a.left - 2 * border;
  const sizePx = Math.max(36, Math.min(64, Math.floor(room / Math.max(1, textWidthPx(sign, 1)))));
  const w = Math.round(Math.min(room, textWidthPx(sign, sizePx)) + 2 * border);
  const y = figure ? figure.y + figure.h + 24 : a.top;
  return { rect: { name: "Надпись", x: a.right - w, y, w, h: Math.round(sizePx * 1.25 + 2 * border) }, sizePx, border };
}
