import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { brandFontFile } from "./brand.js";
import { packCrop } from "./castPack.js";
import type { EditorialPanel } from "./editorialCut.js";
import type { SceneItem } from "./types.js";
import { coverHeadRects, figureLayout, reactionHeadRect, REACTION_HEAD_PX, safeZoneIssues, type Rect } from "./safeZone.js";
import type { PackEmotion } from "./castPack.js";
import { clampFocus, HERO_SHADOW, softShadowChain } from "./layers.js";
import { figureWordAt, phraseBreakNear, wordsOfLine } from "./wordTiming.js";

const run = promisify(execFile);

/**
 * Second of the panel where its second view, figure and reaction land: on the
 * word that says the figure, else on the pause between phrases nearest the
 * middle, else the middle. One picture serves both languages, so the RU and
 * UZ moments are averaged.
 */
export function panelBeatSec(scene: Pick<SceneItem, "ruWords" | "uzWords" | "ruNarration" | "uzNarration" | "replyRu" | "replyUz" | "editorialPanel">, duration: number): number {
  const ru = wordsOfLine(scene.ruWords, scene.ruNarration, scene.replyRu)?.line;
  const uz = wordsOfLine(scene.uzWords, scene.uzNarration, scene.replyUz)?.line;
  const avg = (xs: Array<number | undefined>) => { const v = xs.filter((x): x is number => x !== undefined); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined; };
  const figure = scene.editorialPanel?.figure;
  const at = avg([figureWordAt(ru, figure), figureWordAt(uz, figure)])
    ?? avg([phraseBreakNear(ru, duration / 2), phraseBreakNear(uz, duration / 2)])
    ?? duration / 2;
  return Math.min(Math.max(at, Math.min(0.6, duration / 2)), Math.max(duration - 0.6, duration / 2));
}

/** Two camera set-ups can share a drawing and one uninterrupted line of narration. */
/** Source canvas for the panel camera: 1.5× the frame, so pushes and drifts stay sharp and smooth. */
export const EDITORIAL_CANVAS = { w: 1620, h: 2880 };

export async function renderEditorialPanel(
  panel: EditorialPanel, artwork: string, duration: number, output: string, beatSec = duration / 2,
  opts: {
    /** The first panel: the episode's cover, so its figure is on screen from frame 0. */ first?: boolean;
    /** The first panel, for a loop to land on its opening frame. */ opening?: EditorialPanel;
    /** Whose head appears on a reaction panel (the line's speaker). */ speakerId?: string;
    /** The cover: both arguing heroes with their emotion from frame 0 (owner's brief: within 1.5 s). */
    cover?: Array<{ id: string; emotion: PackEmotion }>;
  } = {}
): Promise<void> {
  // Everything drawn over the art is placed in the Shorts safe zone and checked before drawing.
  const overlays: Rect[] = [];
  if (panel.cut === "reaction") overlays.push(reactionHeadRect(panel.focusX));
  const cover = opts.cover?.length === 2 && panel.cut !== "reaction" ? coverHeadRects() : undefined;
  if (cover) overlays.push(...cover);
  const fig = panel.figure ? figureLayout(panel.figure) : undefined;
  if (fig) overlays.push(fig.rect);
  const unsafe = safeZoneIssues(overlays);
  if (unsafe.length) throw Error(unsafe.join(" "));
  const frames = Math.max(1, Math.round(duration * 30));
  const mid = Math.min(frames - 1, Math.max(1, Math.round(beatSec * 30)));
  const detail = panel.cut === "wide_detail" ? `gte(on,${mid})`
    : panel.cut === "detail_wide" ? `lt(on,${mid})` : "0";
  // A loop eases out of a close view and stops exactly on the first panel's opening frame.
  const openingZoom = 1.015 + (opts.opening?.cut === "detail_wide" ? 0.28 : 0);
  const z = panel.loop && opts.opening
    ? `${openingZoom}+0.24*pow(1-on/${Math.max(1, frames - 1)},2)`
    : `1.015+0.025*on/${frames}+0.28*(${detail})`;
  // The camera works on a canvas with 1.5× headroom (EDITORIAL_CANVAS): zoompan
  // moves in whole source pixels, and on a 1080-wide source a slow push stepped
  // visibly. Zoom never drops below 1 and x/y = (iw−iw/zoom)·focus with focus
  // in 0–1 stay inside the canvas, so no empty edge can show.
  const camera = `[0:v]scale=${EDITORIAL_CANVAS.w}:${EDITORIAL_CANVAS.h}:force_original_aspect_ratio=increase,crop=${EDITORIAL_CANVAS.w}:${EDITORIAL_CANVAS.h},setsar=1,` +
    `zoompan=z='${z}':x='(iw-iw/zoom)*${clampFocus(panel.focusX)}':y='(ih-ih/zoom)*${clampFocus(panel.focusY)}':d=${frames}:s=1080x1920:fps=30`;
  const inputs = ["-i", artwork];
  let filter = camera + "[out]";
  if (panel.cut === "reaction") {
    const who = opts.speakerId ?? "MASHA";
    const head = await packCrop(who, "emotion", panel.emotion);
    if (!head) throw Error(`Для реакции нужен утверждённый лист эмоций ${who}.`);
    inputs.push("-i", head);
    const r = reactionHeadRect(panel.focusX), d = REACTION_HEAD_PX, c = d / 2;
    filter = camera + `[art];[1:v]scale=${d}:${d}:force_original_aspect_ratio=decrease,` +
      `pad=${d}:${d}:(ow-iw)/2:(oh-ih)/2:color=white,format=rgba,` +
      `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-${c},Y-${c}),${c - 3}),255,0)'[headraw];` +
      softShadowChain("headraw", "head") + ";" +
      `[art][head]overlay=${r.x - HERO_SHADOW.margin}:${r.y - HERO_SHADOW.margin}:enable='gte(n,${mid})'[out]`;
  }
  if (cover) {
    // Two round heads over the art, both visible from the first frame.
    const heads = await Promise.all(opts.cover!.map((h) => packCrop(h.id, "emotion", h.emotion)));
    if (heads.every(Boolean)) {
      const base = inputs.length / 2;
      heads.forEach((h) => inputs.push("-i", h!));
      filter = filter.replace(/\[out\]$/, "[c0]");
      cover.forEach((r, k) => {
        const d = r.w, c = d / 2;
        filter += `;[${base + k}:v]scale=${d}:${d}:force_original_aspect_ratio=decrease,pad=${d}:${d}:(ow-iw)/2:(oh-ih)/2:color=white,format=rgba,` +
          `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-${c},Y-${c}),${c - 3}),255,0)'[hr${k}];` +
          softShadowChain(`hr${k}`, `h${k}`) + `;[c${k}][h${k}]overlay=${r.x - HERO_SHADOW.margin}:${r.y - HERO_SHADOW.margin}[${k === 1 ? "out" : `c${k + 1}`}]`;
      });
    }
  }
  if (panel.figure) {
    // Never interpolate arbitrary text into a filtergraph (stored orders can predate validation).
    if (!/^[-+\d½¼¾][\d .,:/%½¼¾–—+-]{0,15}$/u.test(panel.figure)) throw Error("Недопустимый формат числа.");
    const figure = panel.figure.replace(/:/g, "\\:");
    const font = brandFontFile();
    const face = font ? `fontfile='${font.replace(/[\\':]/g, "\\$&")}'` : "font='DejaVu Sans'";
    filter = filter.replace(/\[out\]$/, "[picture]") +
      `;[picture]drawtext=${face}:text='${figure}':expansion=none:fontsize=${fig!.sizePx}:fontcolor=white:` +
      `box=1:boxcolor=black@0.72:boxborderw=${fig!.border}:x=${fig!.rect.x}:y=${fig!.rect.y}${opts.first || panel.loop ? "" : `:enable='gte(n,${mid})'`}[out]`;
  }
  await run("ffmpeg", ["-y","-v","error","-filter_complex_threads","1",...inputs,
    "-filter_complex",filter,"-map","[out]","-frames:v",String(frames),"-an",
    "-c:v","libx264","-threads","2","-preset","veryfast","-pix_fmt","yuv420p",output]);
}
