import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { brandFontFile } from "./brand.js";
import { packCrop } from "./castPack.js";
import type { EditorialPanel } from "./editorialCut.js";
import type { SceneItem } from "./types.js";
import { coverHeadRects, figureLayout, reactionHeadRect, safeZoneIssues, type Rect } from "./safeZone.js";
import type { PackEmotion } from "./castPack.js";
import { blurredBackdrop, clampFocus, HERO_SHADOW, softShadowChain } from "./layers.js";
import { cameraKeys, easeExpr, FPS, jCutPictureSeconds, punchHeadRect, punchlineIndex, pushExpr, speakerHeadRect, WHIP_FRAMES, ZOOM_DETAIL, ZOOM_WIDE, zoomExpr } from "./editRhythm.js";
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
    /** Whose head appears on a reaction panel or over the panel (the line's speaker). */ speakerId?: string;
    /** The cover: both arguing heroes with their emotion from frame 0 (owner's brief: within 1.5 s). */
    cover?: Array<{ id: string; emotion: PackEmotion }>;
    /** The punchline: the speaker goes to a tight close-up over a blurred picture on the beat. */ punch?: boolean;
    /** A new part of the story starts / the next one follows: whip in / out. */ whipIn?: boolean; whipOut?: boolean;
    /** Wide/detail pair: the macro close-up drawn on its own; the panel cuts between the two pictures on the beat. */
    detailArt?: string;
  } = {}
): Promise<void> {
  const frames = Math.max(1, Math.round(duration * FPS));
  const mid = Math.min(frames - 1, Math.max(1, Math.round(beatSec * FPS)));
  const speaker = panel.speaker && opts.speakerId && !opts.first && panel.cut !== "reaction" && panel.cut !== "motion" ? panel.speaker : undefined;
  // Heads come only from the approved emotion sheet (faces are never generated).
  const sprite = async (id: string, emotion: PackEmotion) => {
    const f = await packCrop(id, "emotion", emotion);
    if (!f) throw Error(`Нужен утверждённый лист эмоций ${id}.`);
    return f;
  };
  // Everything drawn over the art is placed in the Shorts safe zone and checked before drawing.
  const overlays: Rect[] = [];
  if (panel.cut === "reaction") overlays.push(reactionHeadRect(panel.focusX));
  const cover = opts.cover?.length === 2 && panel.cut !== "reaction" ? coverHeadRects() : undefined;
  if (cover) overlays.push(...cover);
  const fig = panel.figure ? figureLayout(panel.figure) : undefined;
  if (fig) overlays.push(fig.rect);
  const speakerRect = speaker ? speakerHeadRect(speaker, panel.focusX, panel.focusY, panel.figure) : undefined;
  if (speakerRect) overlays.push(speakerRect);
  const punchSprite = opts.punch && opts.speakerId ? await sprite(opts.speakerId, panel.emotion) : undefined;
  const punchRect = punchSprite ? punchHeadRect(await imageWidth(punchSprite)) : undefined;
  if (punchRect) overlays.push(punchRect);
  const unsafe = safeZoneIssues(overlays);
  if (unsafe.length) throw Error(unsafe.join(" "));

  // The camera works on a canvas with 1.5× headroom (EDITORIAL_CANVAS): zoompan
  // moves in whole source pixels, and on a 1080-wide source a slow push stepped
  // visibly. Zoom never drops below 1 and x/y = (iw−iw/zoom)·focus with focus
  // clamped to 0–1, so no empty edge can show. Every move is eased (fast start,
  // soft stop), a slow drift keeps the frame breathing, and no framing holds
  // longer than MAX_STILL_SEC.
  // A loop eases out of a close view and stops exactly on the first panel's opening frame.
  const openingZoom = (opts.opening?.cut === "detail_wide" ? ZOOM_DETAIL : ZOOM_WIDE);
  const z = panel.loop && opts.opening
    ? `${openingZoom}+0.24*pow(1-on/${Math.max(1, frames - 1)},2)`
    : zoomExpr(cameraKeys(panel.cut, frames, mid), frames, { in: opts.whipIn, out: opts.whipOut && !panel.loop });
  const inputs = ["-i", artwork];
  const cam = (k: number, zoom: string, fx: number, fy: number, label: string) =>
    `[${k}:v]scale=${EDITORIAL_CANVAS.w}:${EDITORIAL_CANVAS.h}:force_original_aspect_ratio=increase,crop=${EDITORIAL_CANVAS.w}:${EDITORIAL_CANVAS.h},setsar=1,` +
    `zoompan=z='${zoom}':x='(iw-iw/zoom)*${clampFocus(fx)}':y='(ih-ih/zoom)*${clampFocus(fy)}':d=${frames}:s=1080x1920:fps=${FPS}[${label}]`;
  const macro = opts.detailArt && (panel.cut === "wide_detail" || panel.cut === "detail_wide") && !panel.loop;
  let filter: string;
  if (macro) {
    // Two pictures, a hard cut on the beat: the wide one and the macro close-up, each with a light push.
    const wideFirst = panel.cut === "wide_detail";
    inputs.push("-i", opts.detailArt!);
    const at = (wide: boolean) => (wide ? [panel.focusX, panel.focusY] : [0.5, 0.5]) as [number, number];
    filter = cam(wideFirst ? 0 : 1, pushExpr(0, mid, { in: opts.whipIn, frames }), ...at(wideFirst), "pa") + ";" +
      cam(wideFirst ? 1 : 0, pushExpr(mid, frames, { out: opts.whipOut, frames }), ...at(!wideFirst), "pb") +
      `;[pa][pb]overlay=0:0:enable='gte(n,${mid})'[l0]`;
  } else filter = cam(0, z, panel.focusX, panel.focusY, "l0");
  let layer = 0;
  // A round head from the sheet on a soft shadow; it pops 0.96 → 1 in 150 ms when it appears.
  const addHead = (file: string, r: Rect, o: { fromFrame?: number; dim?: boolean } = {}) => {
    inputs.push("-i", file);
    const k = inputs.length / 2 - 1, d = r.w, c = d / 2, m = HERO_SHADOW.margin, D = d + 2 * m;
    const t0 = ((o.fromFrame ?? 0) / FPS).toFixed(3);
    filter += `;[${k}:v]scale=${d}:${d}:force_original_aspect_ratio=decrease,pad=${d}:${d}:(ow-iw)/2:(oh-ih)/2:color=white,format=rgba,` +
      `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-${c},Y-${c}),${c - 3}),255,0)'` +
      (o.dim ? `,colorchannelmixer=rr=0.8:gg=0.8:bb=0.8` : "") + `[hr${k}];` +
      softShadowChain(`hr${k}`, `hs${k}`) +
      `;[hs${k}]scale=w='${D}*(0.96+0.04*${easeExpr(`(t-${t0})/0.15`)})':h=ow:eval=frame[h${k}]` +
      `;[l${layer}][h${k}]overlay=x='${r.x - m}+(${D}-overlay_w)/2':y='${r.y - m}+(${D}-overlay_h)/2':format=auto` +
      (o.fromFrame ? `:enable='gte(n,${o.fromFrame})'` : "") + `[l${layer + 1}]`;
    layer++;
  };
  if (panel.cut === "reaction") {
    const who = opts.speakerId ?? "MASHA";
    const head = await packCrop(who, "emotion", panel.emotion);
    if (!head) throw Error(`Для реакции нужен утверждённый лист эмоций ${who}.`);
    addHead(head, reactionHeadRect(panel.focusX), { fromFrame: mid });
  }
  if (cover) {
    // Both heroes from the first frame: the one speaking full, the listener smaller and dimmed.
    const heads = await Promise.all(opts.cover!.map((h) => packCrop(h.id, "emotion", h.emotion)));
    if (heads.every(Boolean)) cover.forEach((r, k) => {
      const s = k === 0 ? 1 : 0.85, d = Math.round(r.w * s);
      addHead(heads[k]!, { ...r, x: k === 0 ? r.x : r.x + r.w - d, y: r.y + r.h - d, w: d, h: d }, { dim: k === 1 });
    });
  }
  if (speakerRect) addHead(await sprite(opts.speakerId!, panel.emotion), speakerRect);
  if (punchSprite && punchRect) {
    // Depth: the picture behind the close-up is a blur made once, not per frame.
    inputs.push("-i", await blurredBackdrop(artwork, 10));
    const k = inputs.length / 2 - 1;
    filter += `;[${k}:v]format=rgba[bd${k}];[l${layer}][bd${k}]overlay=0:0:enable='gte(n,${mid})'[l${layer + 1}]`;
    layer++;
    addHead(punchSprite, punchRect, { fromFrame: mid });
  }
  if (panel.figure) {
    // Never interpolate arbitrary text into a filtergraph (stored orders can predate validation).
    if (!/^[-+\d½¼¾][\d .,:/%½¼¾–—+-]{0,15}$/u.test(panel.figure)) throw Error("Недопустимый формат числа.");
    const figure = panel.figure.replace(/:/g, "\\:");
    const font = brandFontFile();
    const face = font ? `fontfile='${font.replace(/[\\':]/g, "\\$&")}'` : "font='DejaVu Sans'";
    filter += `;[l${layer}]drawtext=${face}:text='${figure}':expansion=none:fontsize=${fig!.sizePx}:fontcolor=white:` +
      `box=1:boxcolor=black@0.72:boxborderw=${fig!.border}:x=${fig!.rect.x}:y=${fig!.rect.y}${opts.first || panel.loop ? "" : `:enable='gte(n,${mid})'`}[l${layer + 1}]`;
    layer++;
  }
  // The whip: the frames either side of a cut between parts of the story smear along the move. No crossfade.
  const whip = [opts.whipIn ? `lt(n,${WHIP_FRAMES})` : "", opts.whipOut && !panel.loop ? `gte(n,${frames - WHIP_FRAMES})` : ""].filter(Boolean);
  filter += whip.length ? `;[l${layer}]avgblur=sizeX=48:sizeY=1:enable='${whip.join("+")}',format=yuv420p[out]` : `;[l${layer}]format=yuv420p[out]`;
  await run("ffmpeg", ["-y","-v","error","-filter_complex_threads","1",...inputs,
    "-filter_complex",filter,"-map","[out]","-frames:v",String(frames),"-an",
    "-c:v","libx264","-threads","2","-preset",process.env.STUDIO_DRAFT === "1" ? "ultrafast" : "veryfast","-pix_fmt","yuv420p",output]);
}

async function imageWidth(file: string): Promise<number> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=width", "-of", "csv=p=0", file]);
  return Number(stdout.trim()) || 0;
}

/**
 * The picture of an illustrated edit over its voice slots: J-cut lengths,
 * the beat second inside each panel, the punchline, and every moment the
 * picture changes at once (cuts, and the punchline's close-up over the blur).
 * The renderer and the meter of the finished file use the same timeline.
 */
export function pictureTimeline(scenes: SceneItem[], slots: number[], lang?: "ru" | "uz") {
  const illustrated = scenes.length > 0 && scenes.every((s) => s.editorialPanel);
  const { seconds, delay } = illustrated ? jCutPictureSeconds(scenes, slots, lang) : { seconds: slots, delay: slots.map(() => 0) };
  // One language's own cut hears only its own words: the renderer and the meter of that file must agree
  // (the meter once averaged RU and UZ and called a planned cut "extra").
  const heard = lang ? scenes.map((s) => ({ ...s, ...(lang === "ru" ? { uzWords: undefined } : { ruWords: undefined }) })) : scenes;
  const beats = heard.map((s, i) => Math.min(seconds[i] - 0.3, Math.max(0.3, (s.editorialPanel ? panelBeatSec(s, slots[i]) : seconds[i] / 2) - delay[i])));
  const punch = illustrated ? punchlineIndex(scenes) : undefined;
  const starts = seconds.map((_, i) => seconds.slice(0, i).reduce((a, b) => a + b, 0));
  const cuts = starts.slice(1);
  if (punch !== undefined) cuts.push(starts[punch] + beats[punch]);
  // A macro pair cuts from one picture to the other on its beat.
  scenes.forEach((s, i) => { if (s.editorialPanel?.detailEn && s.visualAssets?.detailFrame && !s.editorialPanel.loop && i !== punch) cuts.push(starts[i] + beats[i]); });
  return { seconds, delay, beats, punch, cuts: cuts.sort((a, b) => a - b) };
}
