import { FPS, isBeatChange } from "./editRhythm.js";
import { execFile } from "node:child_process";
import { pictureTimeline, renderEditorialPanel } from "./editorialRender.js";
import { cueAudibilityDb } from "./mediaMeter.js";
import { captionChunks, proportionalWords, respell, wordsOfLine } from "./wordTiming.js";
import { brand, brandFontFamily, brandFontFile } from "./brand.js";
import { captionFontSize, captionLayout, captionRect, safeZoneIssues } from "./safeZone.js";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { getCharacterImageDiskPath } from "./cast.js";
import { wrapSubtitleLines } from "./editorialRules.js";
import { gainToTarget, measureLevels, mixVoiceOverBed } from "./soundDesign.js";
import { getPeopleFreeStyleReference } from "./styleReference.js";
import type { ResolvedWanMode, SceneItem, SettingSheetId } from "./types.js";
import type { PackEmotion } from "./castPack.js";
import { uzbekForReaders } from "./uzbekScript.js";

const execFileAsync = promisify(execFile);

export const VIDEO_WIDTH = 1080;
export const VIDEO_HEIGHT = 1920;

export interface ProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  sizeBytes: number;
  sha256: string;
}

export async function sha256File(filePath: string): Promise<string> {
  const bytes = await fs.readFile(filePath);
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

/**
 * Mean luma and saturation of an image (ffmpeg signalstats, 0–255). The
 * studio's approved sheets measure ≈ 160 luma (evening sheets ≈ 90–110);
 * the frames of «Первая пиала» measured ≈ 80 — visibly dull.
 */
export async function measureImageTone(filePath: string): Promise<{ luma: number; saturation: number } | undefined> {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error", "-f", "lavfi", "-i", `movie=${filePath.replace(/([\\:'])/g, "\\$1")},signalstats`,
      "-show_entries", "frame_tags=lavfi.signalstats.YAVG,lavfi.signalstats.SATAVG", "-of", "csv=p=0",
    ]);
    const [luma, saturation] = stdout.trim().split("\n")[0].split(",").map(Number);
    return Number.isFinite(luma) && Number.isFinite(saturation) ? { luma, saturation } : undefined;
  } catch {
    return undefined;
  }
}

/** Below this mean luma a master or shot frame counts as dull and is redrawn. */
export const MIN_FRAME_LUMA = 95;
/**
 * Evening and night shots: the approved evening sheets measure 90–110, so the
 * day threshold failed a correctly lit evening master twice (94 and 95) and
 * paused the order; the redraw note «draw brighter» fought the script's
 * «late evening». Dull is still dull: below this the evening frame is redrawn.
 */
export const MIN_EVENING_FRAME_LUMA = 78;
export function minFrameLuma(timeOfDay?: string): number {
  return /evening|night|dusk|sunset|twilight|dark|вечер|ноч|сумер|закат/i.test(timeOfDay ?? "") ? MIN_EVENING_FRAME_LUMA : MIN_FRAME_LUMA;
}

/** Adds a «too dark» failure to a check report (or makes one when no check ran). */
export function applyToneGate(
  qa: import("./types.js").KeyframeQaReport | undefined,
  tone: { luma: number; saturation: number } | undefined,
  timeOfDay?: string
): import("./types.js").KeyframeQaReport | undefined {
  const min = minFrameLuma(timeOfDay);
  if (!tone || tone.luma >= min) return qa;
  const note =
    min < MIN_FRAME_LUMA
      ? `Кадр слишком тёмный даже для вечера (средняя яркость ${Math.round(tone.luma)} из 255, у вечерних листов студии 90–110): оставь вечер, но лица и герои ярко освещены лампами.`
      : `Кадр слишком тёмный и тусклый (средняя яркость ${Math.round(tone.luma)} из 255, у утверждённых листов студии 110–165): нарисуй светлее, чище и ярче, лица хорошо освещены.`;
  return {
    extraPeople: false,
    identityOk: true,
    actionReadable: true,
    model: "яркость (ffmpeg)",
    checkedAt: new Date().toISOString(),
    ...(qa ?? {}),
    // The verdict and the reason come last, so the check's "passed" cannot override them.
    passed: false,
    notes: qa?.notes ? `${note} ${qa.notes}` : note,
  } as import("./types.js").KeyframeQaReport;
}

export async function probeMedia(filePath: string): Promise<ProbeInfo> {
  const [{ stdout }, stat, sha256] = await Promise.all([
    execFileAsync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration:stream=width,height",
      "-of",
      "json",
      filePath,
    ]),
    fs.stat(filePath),
    sha256File(filePath),
  ]);

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ width?: number; height?: number }>;
  };

  const videoStream = parsed.streams?.find((s) => s.width && s.height);
  return {
    durationSec: Number.parseFloat(parsed.format?.duration ?? "0") || 0,
    width: videoStream?.width ?? VIDEO_WIDTH,
    height: videoStream?.height ?? VIDEO_HEIGHT,
    sizeBytes: stat.size,
    sha256,
  };
}

export async function getAudioDuration(wavPath: string): Promise<number> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    wavPath,
  ]);
  const dur = Number.parseFloat(stdout.trim());
  return Number.isFinite(dur) && dur > 0 ? dur : 3.2;
}

function formatAssTime(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function formatSrtTime(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.floor((safe - Math.floor(safe)) * 1000);
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

/** Both arguing heroes for the cover: speaker 1 as on the first line, speaker 2 caught by it. */
function editorialCover(scenes: SceneItem[]): Array<{ id: string; emotion: PackEmotion }> | undefined {
  const one = scenes.find((s) => s.editorialPanel?.speaker === 1);
  const two = scenes.find((s) => s.editorialPanel?.speaker === 2);
  if (!one || !two || one.characterId === two.characterId) return undefined;
  return [{ id: one.characterId, emotion: scenes[0].editorialPanel?.emotion ?? "talking" }, { id: two.characterId, emotion: "surprised" }];
}

/** ASS colour &HAABBGGRR from #RRGGBB. */
function assColour(hex: string, alpha = "00"): string {
  const h = hex.replace("#", "").padStart(6, "0");
  return `&H${alpha}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
}

/** Caption style from the brand: large white bold, thick black outline, bottom-centre of the Shorts safe zone. */
export function captionStyleLine(): string {
  const s = brand().subtitles;
  const L = captionLayout();
  const family = process.env.SUBTITLE_FONT?.replace(/[,\n]/g, " ").trim() || brandFontFamily();
  return `Style: Caption,${family},${s.sizePx},${assColour(s.colour)},&H000000FF,${assColour(s.outlineColour)},&H80000000,-1,0,0,0,100,100,0,0,1,${s.outlinePx},${s.shadowPx},2,${L.marginL},${L.marginR},${L.marginV},1`;
}

/** libass looks for the brand font in its own folder, so every machine draws the same letters. */
export function captionFontsDir(): string {
  const file = brandFontFile();
  if (!file) return "";
  return `:fontsdir='${path.dirname(file).replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'")}'`;
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/\n/g, "\\N");
}

async function resolveBackgroundSheetForScene(settingSheet: SettingSheetId): Promise<string> {
  // The full sheets contain Masha and Madina; the animatic used to paste the
  // hero card on top of them. Use the people-free crop instead.
  return (await getPeopleFreeStyleReference(settingSheet)).path;
}

/**
 * Decides how a generated clip fills its slot on the timeline.
 * Old behaviour: stretch up to 1.75x (visible slow motion) and then freeze the
 * last frame for the rest of the slot, which is a large part of why characters
 * "barely move". Now speed changes stay within ±10–15% and any remaining time is
 * an explicit hold that the caller can cover with a gentle push-in.
 */
export function computeClipTiming(
  srcDurationSec: number,
  slotDurationSec: number,
  /**
   * The lips follow the recorded line: a 5 s clip squeezed into a 4.6 s shot
   * would put the mouth 0.25 s ahead of the voice. Such a clip keeps its
   * speed and is cut (or held) at the shot's end.
   */
  keepSpeed = false
): { ptsScale: number; holdSec: number; pushIn: boolean } {
  const src = Math.max(0.5, srcDurationSec);
  const ratio = slotDurationSec / src;
  const ptsScale = keepSpeed ? 1 : ratio >= 0.9 && ratio <= 1.15 ? ratio : ratio < 0.9 ? 1 : 1.15;
  const holdSec = Math.max(0, slotDurationSec - src * ptsScale);
  return {
    ptsScale: Number(ptsScale.toFixed(4)),
    holdSec: Number(holdSec.toFixed(3)),
    pushIn: holdSec > 0.6,
  };
}

export async function createSilenceWav(outPath: string, seconds: number): Promise<void> {
  await execFileAsync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=24000:cl=mono",
    "-t",
    Math.max(0.3, seconds).toFixed(3),
    outPath,
  ]);
}

/** Frames of each shot of a rendered export for the auditor: start, middle, last moment. */
export async function extractAuditFrames(params: {
  mp4Path: string;
  outDir: string;
  sceneDurations: number[];
}): Promise<string[]> {
  await fs.mkdir(params.outDir, { recursive: true });
  const out: string[] = [];
  let cursor = 0;
  for (let i = 0; i < params.sceneDurations.length; i++) {
    const dur = params.sceneDurations[i];
    // Start, middle and last moment of every shot: the end of shot N next to
    // the start of shot N+1 shows the auditor a jump at the cut; the last
    // moment catches a hand that enters in the final second.
    const moments: Array<[string, number]> = [
      ["start", cursor + Math.min(0.15, dur * 0.1)],
      ["mid", cursor + dur * 0.5],
      ["end", cursor + Math.max(dur * 0.5, dur - 0.25)],
    ];
    cursor += dur;
    for (const [tag, at] of moments) {
      const framePath = path.join(params.outDir, `audit_${String(i).padStart(2, "0")}_${tag}.jpg`);
      try {
        await execFileAsync("ffmpeg", [
          "-y",
          "-v",
          "error",
          "-ss",
          at.toFixed(3),
          "-i",
          params.mp4Path,
          "-frames:v",
          "1",
          "-vf",
          "scale=432:-2",
          "-q:v",
          "4",
          framePath,
        ]);
        out.push(framePath);
      } catch {
        // skip a frame that cannot be extracted
      }
    }
  }
  return out;
}

async function fileExists(p?: string): Promise<boolean> {
  if (!p) return false;
  try {
    const stat = await fs.stat(p);
    return stat.size > 128;
  } catch {
    return false;
  }
}

export interface SharedVisualResult {
  visualPath: string;
  visualHash: string;
  sceneDurations: number[];
  isAnimatic: boolean;
  resolvedModes: Array<ResolvedWanMode | "illustrated">;
}

export async function renderSharedVisualTrack(params: {
  orderDir: string;
  scenes: SceneItem[];
  sceneDurations: number[];
  /** A language's own cut ("ru" / "uz"); omitted, the one picture both languages share. */
  tag?: string;
}): Promise<SharedVisualResult> {
  const { orderDir, scenes, sceneDurations } = params;
  const tag = params.tag ?? "shared";
  await fs.mkdir(orderDir, { recursive: true });

  const clipPaths: string[] = [];
  const resolvedModes: Array<ResolvedWanMode | "illustrated"> = [];
  let anyAnimatic = false;

  // Illustrated edit: the next speaker's voice leads their picture (J-cut);
  // the voice keeps its slots, only the picture cuts move. Total length is unchanged.
  const timeline = pictureTimeline(scenes, sceneDurations, tag === "ru" || tag === "uz" ? tag : undefined);
  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const clipDuration = timeline.seconds[i];
    const outClipPath = path.join(orderDir, `${tag}_clip_${i}.mp4`);

    const generatedClipPath = scene.visualAssets?.clip?.localPath;
    const generatedStartFramePath = scene.visualAssets?.startFrame?.localPath;

    if (scene.editorialPanel?.cut === "motion" && !(generatedClipPath && await fileExists(generatedClipPath))) {
      throw Error(`План ${i + 1}: не найдена анимированная вставка.`);
    }
    if (scene.editorialPanel && scene.editorialPanel.cut !== "motion") {
      if (!generatedStartFramePath || !(await fileExists(generatedStartFramePath))) {
        throw Error(`План ${i + 1}: пропала иллюстрация для монтажа.`);
      }
      await renderEditorialPanel(scene.editorialPanel, generatedStartFramePath, clipDuration, outClipPath, timeline.beats[i],
        { first: i === 0, opening: scenes[0]?.editorialPanel, speakerId: scene.editorialPanel.speaker ? scene.characterId : undefined,
          cover: i === 0 ? editorialCover(scenes) : undefined, punch: i === timeline.punch,
          whipIn: isBeatChange(scenes, i), whipOut: i + 1 < scenes.length && isBeatChange(scenes, i + 1),
          detailArt: scene.editorialPanel.detailEn && scene.visualAssets?.detailFrame?.localPath && await fileExists(scene.visualAssets.detailFrame.localPath)
            ? scene.visualAssets.detailFrame.localPath : undefined,
          sign: tag === "uz" ? scene.editorialPanel.signUz : scene.editorialPanel.signRu,
          // The aphorism's last word opens to the cover's two-shot: the loop lands on the same composition.
          twoShot: timeline.finale?.index === i && editorialCover(scenes)
            ? { fromFrame: Math.round(timeline.finale.at * FPS), heads: editorialCover(scenes)!.map((h, k) => (k === 1 ? { ...h, emotion: scene.editorialPanel!.emotion } : h)) }
            : undefined });
      clipPaths.push(outClipPath);
      resolvedModes.push("illustrated");
      continue;
    }

    if (generatedClipPath && (await fileExists(generatedClipPath))) {
      const clipProbe = await probeMedia(generatedClipPath);
      // The part of the take the judge chose (best of N); the whole clip otherwise.
      const seg = scene.visualAssets?.clipSegment;
      const segStart = seg ? Math.max(0, Math.min(seg.startSec, clipProbe.durationSec - 0.2)) : 0;
      const srcDur = seg ? Math.max(0.2, Math.min(seg.endSec, clipProbe.durationSec) - segStart) : clipProbe.durationSec;
      const timing = computeClipTiming(srcDur, clipDuration, Boolean(scene.visualAssets?.clip?.voiceSynced));
      const totalFrames = Math.max(1, Math.round(clipDuration * 30));
      // No dark band over the picture any more: subtitles carry their own
      // outline/shadow. Upscale with lanczos + light sharpening instead of the
      // default bicubic (480x832 sources are enlarged 2.25x).
      const filterComplex = [
        `[0:v]scale=${VIDEO_WIDTH}:${VIDEO_HEIGHT}:force_original_aspect_ratio=increase:flags=lanczos,` +
          `crop=${VIDEO_WIDTH}:${VIDEO_HEIGHT},setsar=1,unsharp=5:5:0.5:5:5:0.0,` +
          `setpts=${timing.ptsScale.toFixed(4)}*PTS,fps=30,` +
          `tpad=stop_mode=clone:stop_duration=${(timing.holdSec + 0.15).toFixed(3)}` +
          (timing.pushIn
            ? `,zoompan=z='1+0.04*on/${totalFrames}':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${VIDEO_WIDTH}x${VIDEO_HEIGHT}:fps=30`
            : "") +
          `[outv]`,
      ].join(";");

      await execFileAsync("ffmpeg", [
        "-y",
        ...(seg ? ["-ss", segStart.toFixed(3), "-t", srcDur.toFixed(3)] : []),
        "-i",
        generatedClipPath,
        "-filter_complex",
        filterComplex,
        "-map",
        "[outv]",
        "-t",
        clipDuration.toFixed(3),
        "-r",
        "30",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-pix_fmt",
        "yuv420p",
        outClipPath,
      ]);

      clipPaths.push(outClipPath);
      resolvedModes.push(scene.visualAssets?.clip?.mode ?? scene.visualMode ?? "wan_fast");
      continue;
    }

    // Animatic assembly from generated keyframe or fallback clean 2D artwork (no rectangular mat card)
    anyAnimatic = true;
    resolvedModes.push("animatic");

    if (generatedStartFramePath && (await fileExists(generatedStartFramePath))) {
      const filterComplex = [
        `[0:v]scale=1134:2016:force_original_aspect_ratio=increase,crop=1134:2016,setsar=1,` +
          `crop=${VIDEO_WIDTH}:${VIDEO_HEIGHT}:x='(1134-${VIDEO_WIDTH})/2':y='(2016-${VIDEO_HEIGHT})*(0.35 + 0.25*(t/${clipDuration.toFixed(3)}))'[outv]`,
      ].join(";");

      await execFileAsync("ffmpeg", [
        "-y",
        "-loop",
        "1",
        "-t",
        clipDuration.toFixed(3),
        "-i",
        generatedStartFramePath,
        "-filter_complex",
        filterComplex,
        "-map",
        "[outv]",
        "-r",
        "30",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        outClipPath,
      ]);
      clipPaths.push(outClipPath);
      continue;
    }

    // Clean full-bleed fallback animatic without framed card mat or dark header boxes
    const backdropPath = await resolveBackgroundSheetForScene(scene.settingSheet);
    let charPath = getCharacterImageDiskPath(scene.characterId);
    if (!(await fileExists(charPath))) {
      charPath = getCharacterImageDiskPath("MASHA");
    }

    const panSign = i % 2 === 0 ? "1" : "-1";
    const filterComplex = [
      `[0:v]scale=1160:2062:force_original_aspect_ratio=increase,crop=1160:2062,setsar=1,` +
        `crop=${VIDEO_WIDTH}:${VIDEO_HEIGHT}:x='(1160-${VIDEO_WIDTH})/2 + ${panSign}*24*(t/${clipDuration.toFixed(3)})':y='(2062-${VIDEO_HEIGHT})*(0.25 + 0.35*(t/${clipDuration.toFixed(3)}))'[bg]`,
      `[1:v]scale=-1:1140[hero]`,
      `[bg][hero]overlay=x='(W-w)/2 + ${panSign}*12*(1 - t/${clipDuration.toFixed(3)})':y=240[outv]`,
    ].join(";");

    await execFileAsync("ffmpeg", [
      "-y",
      "-loop",
      "1",
      "-t",
      clipDuration.toFixed(3),
      "-i",
      backdropPath,
      "-loop",
      "1",
      "-t",
      clipDuration.toFixed(3),
      "-i",
      charPath,
      "-filter_complex",
      filterComplex,
      "-map",
      "[outv]",
      "-r",
      "30",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      outClipPath,
    ]);

    clipPaths.push(outClipPath);
  }

  const concatList = path.join(orderDir, `vconcat_${tag}.txt`);
  await fs.writeFile(
    concatList,
    clipPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n"),
    "utf8"
  );

  const visualPath = path.join(orderDir, `visual_${tag}.mp4`);
  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    concatList,
    "-c",
    "copy",
    visualPath,
  ]);

  await Promise.allSettled([
    ...clipPaths.map((f) => fs.unlink(f)),
    fs.unlink(concatList),
  ]);

  const visualHash = await sha256File(visualPath);
  return {
    visualPath,
    visualHash,
    sceneDurations,
    isAnimatic: anyAnimatic,
    resolvedModes,
  };
}

/**
 * Evenly spaced small frames across one generated clip, for Claude's clip
 * check (expression snaps, popping props, marks appearing away from the tool).
 */
export async function extractClipFrames(params: {
  clipPath: string;
  outDir: string;
  count?: number;
}): Promise<Array<{ path: string; atSec: number }>> {
  await fs.mkdir(params.outDir, { recursive: true });
  const probe = await probeMedia(params.clipPath);
  const dur = Math.max(0.5, probe.durationSec);
  const count = Math.max(3, params.count ?? 8);
  const out: Array<{ path: string; atSec: number }> = [];
  for (let k = 0; k < count; k++) {
    // The last sample sits a little before the end: a seek to the very last
    // frame of a 12–24 fps clip finds nothing and the frame was lost.
    const atSec = Math.min(dur - 0.12, 0.02 + ((dur - 0.14) * k) / (count - 1));
    const framePath = path.join(params.outDir, `clip_${String(k).padStart(2, "0")}.jpg`);
    try {
      await execFileAsync("ffmpeg", [
        "-y", "-v", "error", "-ss", atSec.toFixed(3), "-i", params.clipPath,
        "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "4", framePath,
      ]);
      out.push({ path: framePath, atSec: Number(atSec.toFixed(2)) });
    } catch {
      // skip a frame that cannot be extracted
    }
  }
  return out;
}

export async function extractComparisonFrames(params: {
  mp4Path: string;
  outDir: string;
  prefix: string;
}): Promise<{ firstPath: string; midPath: string; lastPath: string }> {
  const { mp4Path, outDir, prefix } = params;
  await fs.mkdir(outDir, { recursive: true });
  const probe = await probeMedia(mp4Path);
  const dur = Math.max(0.5, probe.durationSec);
  const midTs = (dur * 0.5).toFixed(3);
  const lastTs = Math.max(0.05, dur - 0.08).toFixed(3);

  const firstPath = path.join(outDir, `${prefix}_first.png`);
  const midPath = path.join(outDir, `${prefix}_mid.png`);
  const lastPath = path.join(outDir, `${prefix}_last.png`);

  await execFileAsync("ffmpeg", ["-y", "-ss", "0.00", "-i", mp4Path, "-frames:v", "1", firstPath]);
  await execFileAsync("ffmpeg", ["-y", "-ss", midTs, "-i", mp4Path, "-frames:v", "1", midPath]);
  await execFileAsync("ffmpeg", ["-y", "-ss", lastTs, "-i", mp4Path, "-frames:v", "1", lastPath]);

  return { firstPath, midPath, lastPath };
}

/** Mean level of every line: each is a separate TTS call, and their loudness differed by several dB. */
export const VOICE_MEAN_DB = -18;
/** Loudness of the finished track: YouTube, Reels and TikTok normalise to about −14 LUFS. */
export const FINAL_LOUDNESS_LUFS = -14;
/** True peak ceiling of the finished track, dBTP (platform re-encodes clip above −1). */
export const FINAL_TRUE_PEAK_DB = -1.5;

/**
 * The one export preset for every platform (Shorts, Reels, TikTok, Telegram):
 * H.264 High, yuv420p, BT.709 tags, constant 30 fps, AAC 48 kHz stereo,
 * moov atom first. Social re-encoders mangle colour on untagged or 4:4:4 files
 * and stutter on variable frame rate. Checked on the file by exportWarnings.
 */
export const EXPORT_FPS = 30;
export const EXPORT_VIDEO_ARGS = [
  "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-profile:v", "high", "-level:v", "4.1",
  "-pix_fmt", "yuv420p", "-r", String(EXPORT_FPS), "-fps_mode", "cfr",
  "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
];
/**
 * Draft render (STUDIO_DRAFT=1, simulator --draft): 540×960, fastest x264
 * settings, for checking an edit in minutes. Captions are burned at full size
 * first and the frame scaled after, so the layout is the publish layout.
 * A draft is never published: exportWarnings says so on the file.
 */
export const draftMode = () => process.env.STUDIO_DRAFT === "1";
export const DRAFT_SIZE = { w: 540, h: 960 };
/** The finished file's name: a draft never takes the publish name, so a later full render never reuses it as final. */
export const finalVideoName = (language: "ru" | "uz") => `video-${language}${draftMode() ? "-draft" : ""}.mp4`;
export const exportSize = () => (draftMode() ? DRAFT_SIZE : { w: VIDEO_WIDTH, h: VIDEO_HEIGHT });
export const exportVideoArgs = () => draftMode()
  ? EXPORT_VIDEO_ARGS.map((a, i, all) => (all[i - 1] === "-preset" ? "ultrafast" : all[i - 1] === "-crf" ? "26" : a))
  : EXPORT_VIDEO_ARGS;
export const EXPORT_AUDIO_ARGS = ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2"];
export const EXPORT_CONTAINER_ARGS = ["-movflags", "+faststart"];

export async function renderMergedLanguageAudio(params: {
  orderDir: string;
  language: "ru" | "uz";
  wavPaths: string[];
  sceneDurations: number[];
  /** Optional language-independent ambience/SFX bed (see soundDesign.ts). */
  soundBedPath?: string;
  /** Seconds of the bed's sound cues: measured against the voice after mixing. */
  cueTimes?: number[];
  onCueAudibility?: (addedDb: number[]) => void;
}): Promise<string> {
  const { orderDir, language, wavPaths, sceneDurations } = params;
  const paddedWavPaths: string[] = [];

  for (let i = 0; i < wavPaths.length; i++) {
    const dur = sceneDurations[i];
    const paddedWav = path.join(orderDir, `scene_${language}_${i}_padded.wav`);
    // Every line at the same level (a silent shot is left alone), peaks held
    // under −1.5 dBFS.
    const levels = await measureLevels(wavPaths[i]);
    const gain = levels && levels.mean > -60 ? gainToTarget(levels.mean, VOICE_MEAN_DB) : 0;
    const level = gain !== 0 ? `volume=${gain}dB,alimiter=limit=0.84:level=disabled,` : "";
    await execFileAsync("ffmpeg", [
      "-y",
      "-i",
      wavPaths[i],
      "-af",
      // Exactly the shot's length: a longer line would shift every later
      // line off its picture for the rest of the episode.
      // A 12 ms fade at both edges: a word cut by the slot or a breath at its
      // start would otherwise click at the join (second QA audit).
      `${level}apad=whole_dur=${dur.toFixed(3)},atrim=0:${dur.toFixed(3)},afade=t=in:d=0.012,afade=t=out:st=${Math.max(0, dur - 0.012).toFixed(3)}:d=0.012`,
      "-ar",
      "24000",
      "-ac",
      "1",
      paddedWav,
    ]);
    paddedWavPaths.push(paddedWav);
  }

  const audioConcatList = path.join(orderDir, `aconcat_${language}.txt`);
  await fs.writeFile(
    audioConcatList,
    paddedWavPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n"),
    "utf8"
  );

  const mergedAudioPath = path.join(orderDir, `merged_${language}.wav`);
  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    audioConcatList,
    "-c",
    "copy",
    mergedAudioPath,
  ]);

  await Promise.allSettled([
    ...paddedWavPaths.map((f) => fs.unlink(f)),
    fs.unlink(audioConcatList),
  ]);

  if (params.soundBedPath && (await fileExists(params.soundBedPath))) {
    const voiceOnly = path.join(orderDir, `voice_only_${language}.wav`);
    await fs.rename(mergedAudioPath, voiceOnly);
    await mixVoiceOverBed({
      voicePath: voiceOnly,
      bedPath: params.soundBedPath,
      outPath: mergedAudioPath,
    });
    if (params.cueTimes?.length && params.onCueAudibility) {
      params.onCueAudibility(await cueAudibilityDb(voiceOnly, mergedAudioPath, params.cueTimes).catch(() => []));
    }
  }

  // The whole track at one loudness: the episode no longer plays quieter
  // than the clip before it in the feed (it measured −23 dB).
  const beforeLoudness = path.join(orderDir, `pre_loudness_${language}.wav`);
  await fs.rename(mergedAudioPath, beforeLoudness);
  try {
    await execFileAsync("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-i",
      beforeLoudness,
      "-af",
      `loudnorm=I=${FINAL_LOUDNESS_LUFS}:TP=${FINAL_TRUE_PEAK_DB}:LRA=11`,
      "-ar",
      "24000",
      "-ac",
      "1",
      mergedAudioPath,
    ]);
    await fs.unlink(beforeLoudness).catch(() => undefined);
  } catch {
    await fs.rename(beforeLoudness, mergedAudioPath);
  }

  return mergedAudioPath;
}

export interface RenderedVideoResult {
  mp4Path: string;
  srtPath: string;
  assPath: string;
  probe: ProbeInfo;
}

export async function muxLanguageVideoWithSubtitles(params: {
  orderDir: string;
  language: "ru" | "uz";
  title: string;
  scenes: SceneItem[];
  sceneDurations: number[];
  visualPath: string;
  mergedAudioPath: string;
}): Promise<RenderedVideoResult> {
  const {
    orderDir,
    language,
    scenes,
    sceneDurations,
    visualPath,
    mergedAudioPath,
  } = params;

  const assPath = path.join(orderDir, `subtitles-${language}.ass`);
  const srtPath = path.join(orderDir, `subtitles-${language}.srt`);

  // Clean speech-only subtitles in lower safe zone (145px margin from bottom).
  // No technical role/speaker strings and no repeating top banner burned into video frames.
  const assLines: string[] = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${VIDEO_WIDTH}`,
    `PlayResY: ${VIDEO_HEIGHT}`,
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    captionStyleLine(),
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const srtBlocks: string[] = [];
  let cursor = 0;
  let srtIndex = 1;

  for (let i = 0; i < scenes.length; i++) {
    const dur = sceneDurations[i];
    const scene = scenes[i];
    const start = cursor;
    const end = cursor + dur;
    cursor = end;

    // Limit subtitle visibility to the actual speech duration within the scene window
    const actualSpeech =
      language === "ru"
        ? scene.actualRuSeconds ?? dur
        : scene.actualUzSeconds ?? dur;
    const speechEnd = Math.min(end, Math.max(start + 0.8, start + actualSpeech + 0.15));

    // Uzbek captions: one apostrophe shape, or the 2027 alphabet (see uzbekScript.ts).
    const rawSub =
      language === "ru"
        ? scene.ruSubtitle || scene.ruNarration
        : uzbekForReaders(scene.uzSubtitle || scene.uzNarration);
    // An answer in the same shot is its own caption from the moment it is heard.
    const replyText = (language === "ru" ? scene.replyRu : uzbekForReaders(scene.replyUz ?? ""))?.trim() ?? "";
    const replyStart = language === "ru" ? scene.replyStartRuSec : scene.replyStartUzSec;
    const replyAt = replyText && replyStart && start + replyStart < speechEnd - 0.3 ? start + replyStart : undefined;
    // The caption appears with the voice, not over the action before it.
    const lineFrom = Math.min(start + (rawSub.trim() ? scene.lineAtSec ?? 0 : 0), (replyAt ?? speechEnd) - 0.6);
    // Measured word times: each caption piece appears with its own words.
    const said = wordsOfLine(language === "ru" ? scene.ruWords : scene.uzWords,
      language === "ru" ? scene.ruNarration : scene.uzNarration, language === "ru" ? scene.replyRu : scene.replyUz);
    const byWords = said && [
      ...captionChunks(respell(said.line, rawSub), brand().subtitles.maxChars, brand().subtitles.maxWords),
      ...captionChunks(respell(said.reply, replyText), brand().subtitles.maxChars, brand().subtitles.maxWords),
    ].map((c) => ({ text: c.text, from: start + c.from, to: Math.min(end, start + c.to + 0.1) }))
      // One caption on screen at a time.
      .map((c, k, all) => ({ ...c, to: k + 1 < all.length ? Math.min(c.to, all[k + 1].from) : c.to }));
    const pieces: Array<{ text: string; from: number; to: number }> = byWords?.length ? byWords : [
      { text: rawSub, from: Math.max(start, lineFrom), to: replyAt ? replyAt - 0.05 : speechEnd },
      ...(replyAt ? [{ text: replyText, from: replyAt, to: speechEnd }] : []),
    ];

    // 1–3 words per caption, in the brand font, inside the Shorts safe zone.
    const cap = brand().subtitles;
    const shown = pieces.flatMap((p) => p.text.trim().split(/\s+/u).filter(Boolean).length > cap.maxWords || p.text.length > cap.maxChars
      ? captionChunks(proportionalWords(p.text, p.from, p.to), cap.maxChars, cap.maxWords) : [p]);
    for (const piece of shown) {
      if (!piece.text.trim()) continue;
      const lines = wrapSubtitleLines(piece.text, cap.maxChars).split("\n");
      const size = captionFontSize(lines);
      const unsafe = safeZoneIssues([captionRect(lines, size)]);
      if (unsafe.length) throw Error(`Субтитр «${piece.text}»: ${unsafe.join(" ")}`);
      const sized = size !== cap.sizePx ? `{\\fs${size}}` : "";
      assLines.push(
        `Dialogue: 0,${formatAssTime(piece.from)},${formatAssTime(piece.to)},Caption,,0,0,0,,${sized}${escapeAssText(lines.join("\n"))}`
      );
      srtBlocks.push(
        `${srtIndex++}\n${formatSrtTime(piece.from)} --> ${formatSrtTime(piece.to)}\n${lines.join("\n")}\n`
      );
    }
  }

  await fs.writeFile(assPath, assLines.join("\n"), "utf8");
  await fs.writeFile(srtPath, srtBlocks.join("\n"), "utf8");

  const finalMp4Path = path.join(orderDir, finalVideoName(language));
  const escapedAssPath = assPath
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'");

  await execFileAsync("ffmpeg", [
    "-y",
    "-i",
    visualPath,
    "-i",
    mergedAudioPath,
    "-vf",
    `ass='${escapedAssPath}'${captionFontsDir()}${draftMode() ? `,scale=${DRAFT_SIZE.w}:${DRAFT_SIZE.h}:flags=bicubic` : ""},format=yuv420p`,
    // The track is already at the platform loudness (renderMergedLanguageAudio):
    // a second loudnorm here only pumped the level.
    ...exportVideoArgs(),
    ...EXPORT_AUDIO_ARGS,
    ...EXPORT_CONTAINER_ARGS,
    "-shortest",
    finalMp4Path,
  ]);
  await renderContactSheet(finalMp4Path, path.join(orderDir, `contact-${language}.jpg`)).catch(() => undefined);

  const probe = await probeMedia(finalMp4Path);

  return {
    mp4Path: finalMp4Path,
    srtPath,
    assPath,
    probe,
  };
}

/**
 * One picture of the finished episode: 12 frames evenly spread, 3×4, with the
 * time on each. The owner and the audit check composition and captions on it
 * in seconds instead of watching the whole video.
 */
export async function renderContactSheet(mp4Path: string, outPath: string, cols = 3, rows = 4): Promise<string> {
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4Path]);
  const dur = Math.max(0.1, Number(stdout.trim()) || 0.1);
  const n = cols * rows;
  const step = dur / n;
  const font = brandFontFile();
  const fontArg = font ? `fontfile='${font.replace(/'/g, "\\'")}':` : "";
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-i", mp4Path, "-vf",
    `select='gte(t\\,${(step / 2).toFixed(3)}+${step.toFixed(4)}*selected_n)',scale=270:480,` +
    `drawtext=${fontArg}text='%{pts\\:hms}':x=8:y=8:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.6,` +
    `tile=${cols}x${rows}:padding=6:margin=6:color=gray`,
    "-fps_mode", "passthrough", "-frames:v", "1", "-q:v", "4", outPath]);
  return outPath;
}
