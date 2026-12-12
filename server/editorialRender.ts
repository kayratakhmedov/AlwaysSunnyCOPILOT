import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { packCrop } from "./castPack.js";
import type { EditorialPanel } from "./editorialCut.js";
import type { SceneItem } from "./types.js";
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
export async function renderEditorialPanel(
  panel: EditorialPanel, artwork: string, duration: number, output: string, beatSec = duration / 2,
  opts: { /** The first panel: the episode's cover, so its figure is on screen from frame 0. */ first?: boolean; /** The first panel, for a loop to land on its opening frame. */ opening?: EditorialPanel } = {}
): Promise<void> {
  const frames = Math.max(1, Math.round(duration * 30));
  const mid = Math.min(frames - 1, Math.max(1, Math.round(beatSec * 30)));
  const detail = panel.cut === "wide_detail" ? `gte(on,${mid})`
    : panel.cut === "detail_wide" ? `lt(on,${mid})` : "0";
  // A loop eases out of a close view and stops exactly on the first panel's opening frame.
  const openingZoom = 1.015 + (opts.opening?.cut === "detail_wide" ? 0.28 : 0);
  const z = panel.loop && opts.opening
    ? `${openingZoom}+0.24*pow(1-on/${Math.max(1, frames - 1)},2)`
    : `1.015+0.025*on/${frames}+0.28*(${detail})`;
  const camera = `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,` +
    `zoompan=z='${z}':x='(iw-iw/zoom)*${panel.focusX}':y='(ih-ih/zoom)*${panel.focusY}':d=${frames}:s=1080x1920:fps=30`;
  const inputs = ["-i", artwork];
  let filter = camera + "[out]";
  if (panel.cut === "reaction") {
    const head = await packCrop("MASHA", "emotion", panel.emotion);
    if (!head) throw Error("Для реакции нужен утверждённый лист эмоций MASHA.");
    inputs.push("-i", head);
    filter = camera + "[art];[1:v]scale=420:420:force_original_aspect_ratio=decrease," +
      "pad=420:420:(ow-iw)/2:(oh-ih)/2:color=white,format=rgba," +
      "geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-210,Y-210),207),255,0)'[head];" +
      `[art][head]overlay=${panel.focusX >= 0.5 ? "64" : "W-w-64"}:H-h-460:enable='gte(n,${mid})'[out]`;
  }
  if (panel.figure) {
    // Never interpolate arbitrary text into a filtergraph (stored orders can predate validation).
    if (!/^[-+\d½¼¾][\d .,:/%½¼¾–—+-]{0,15}$/u.test(panel.figure)) throw Error("Недопустимый формат числа.");
    const figure = panel.figure.replace(/:/g, "\\:");
    filter = filter.replace(/\[out\]$/, "[picture]") +
      `;[picture]drawtext=font='DejaVu Sans':text='${figure}':expansion=none:fontsize=108:fontcolor=white:` +
      `box=1:boxcolor=black@0.72:boxborderw=22:x=72:y=248${opts.first || panel.loop ? "" : `:enable='gte(n,${mid})'`}[out]`;
  }
  await run("ffmpeg", ["-y","-v","error","-filter_complex_threads","1",...inputs,
    "-filter_complex",filter,"-map","[out]","-frames:v",String(frames),"-an",
    "-c:v","libx264","-threads","2","-preset","veryfast","-pix_fmt","yuv420p",output]);
}
