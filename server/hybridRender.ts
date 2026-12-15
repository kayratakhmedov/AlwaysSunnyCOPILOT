// The episode in one ffmpeg pass.
//
// Talking close-ups (MAGI-2) play their own voice: each clip is cut to its
// speech with server/speechTrim.ts (0.15 s of air each side, 40 ms fades on
// the audio edges, so no click at a join), and its word captions move with
// the cut. B-roll (Wan 2.2, 5 s) is cut to its off-screen line: the ElevenLabs
// recording plus a breath, or — while that voice is pending — the line's
// estimated length with a silent slot and the caption. No frozen frames, no
// zoom inside a clip, no badges or swishes: hard cuts, room tone, music.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { EDGE_FADE_SEC, TRIM_PAD_SEC, trimWindow, wordCaptions, type SpeechSpan } from "./speechTrim.js";
import { EXPORT_FPS, FRAME_H, FRAME_W } from "./media.js";
import { brand, brandFontFamily, brandFontFile } from "./brand.js";
import { uzbekForReaders } from "./uzbekScript.js";
import { EXPORT_LUFS } from "./mediaMeter.js";
import type { Language, ShotMode } from "./types.js";

const run = promisify(execFile);

/** Breath after an off-screen line before the cut. */
export const BROLL_TAIL_SEC = 0.3;
/** Slowest playback of a b-roll whose line is a little longer than the clip. */
export const MIN_SPEED = 0.92;
/** The export check's own target (server/mediaMeter.ts): one number for the render and the check. */
export const LUFS = EXPORT_LUFS;
export const TRUE_PEAK = -1.5;

export interface CutScene {
  mode: ShotMode;
  clipPath: string;
  clipSec: number;
  line: string;
  /** Talking: where the speech is in the clip (measured). */
  speech?: SpeechSpan;
  /** Talking: a recoloured voice on the clip's timeline (ElevenLabs STS); else the clip's own track. B-roll: the off-screen recording. */
  voicePath?: string;
  /** B-roll: seconds of the recording, or the estimate while the voice is pending. */
  lineSec?: number;
  /** B-roll: the voice is not there yet (silent slot). */
  voicePending?: boolean;
  ambiencePath?: string;
  sfx?: string[];
}

export interface CutPiece {
  /** Source window of the clip. */
  from: number;
  to: number;
  /** Playback speed (1 = as made). */
  speed: number;
  /** Seconds on the timeline and where the piece starts. */
  dur: number;
  at: number;
  /** Where the speech sits on the timeline. */
  speechAt: number;
  speechSec: number;
}

const r3 = (v: number) => Number(v.toFixed(3));

/**
 * The timeline (pure, tested). Talking pieces are the speech window of the
 * clip; b-roll pieces are the line plus a breath, slowed to at most 8 % when
 * the line is a little longer than the clip. A line no slot can carry is an
 * issue: nothing is rendered.
 */
export function planCut(scenes: CutScene[]): { pieces: CutPiece[]; issues: string[] } {
  const issues: string[] = [];
  let at = 0;
  const pieces = scenes.map((s, i) => {
    let p: Omit<CutPiece, "at">;
    if (s.mode === "talking_closeup") {
      const span = s.speech ?? { start: 0, end: s.clipSec, duration: s.clipSec };
      const w = trimWindow({ ...span, duration: s.clipSec }, TRIM_PAD_SEC);
      p = { from: w.from, to: w.to, speed: 1, dur: r3(w.to - w.from), speechAt: r3(span.start - w.from), speechSec: r3(span.end - span.start) };
    } else {
      const line = Math.max(0.5, s.lineSec ?? 2.5);
      const want = line + BROLL_TAIL_SEC;
      if (want <= s.clipSec) p = { from: 0, to: r3(want), speed: 1, dur: r3(want), speechAt: 0, speechSec: r3(line) };
      else {
        const dur = Math.min(want, s.clipSec / MIN_SPEED);
        if (dur + 1e-6 < line) issues.push(`Сцена ${i + 1}: закадровая реплика ${line.toFixed(2)} с длиннее b-roll ${s.clipSec.toFixed(2)} с даже при замедлении до ${MIN_SPEED}.`);
        p = { from: 0, to: r3(s.clipSec), speed: r3(s.clipSec / dur), dur: r3(dur), speechAt: 0, speechSec: r3(Math.min(line, dur)) };
      }
    }
    const piece = { ...p, at: r3(at) };
    at += p.dur;
    return piece;
  });
  return { pieces, issues };
}

const assTime = (s: number) => {
  const cs = Math.max(0, Math.round(s * 100));
  return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, "0")}:${String(Math.floor(cs / 100) % 60).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
};
const assText = (t: string) => t.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\n/g, "\\N");
const assColour = (hex: string) => { const h = hex.replace("#", ""); return `&H00${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase(); };

/** What the viewer reads: Uzbek in the readers' alphabet (oʻ gʻ, from 22.04.2027 ö ğ ş ç), Russian as is; capitals. */
export function captionText(text: string, language: Language): string {
  return (language === "uz" ? uzbekForReaders(text) : text).toLocaleUpperCase(language === "uz" ? "uz" : "ru");
}

/** Caption groups of a line: up to 3 words / 18 letters, timed by syllables over the speech, each held until the next (pure, tested). */
export function captionGroups(line: string, speechAt: number, speechSec: number, language: Language): Array<{ text: string; t0: number; t1: number }> {
  const words = wordCaptions(line, { start: 0, end: speechSec }, speechAt);
  const { maxWords, maxChars } = brand().subtitles;
  const groups: Array<{ text: string; t0: number; t1: number }> = [];
  let cur: typeof words = [];
  const flush = () => { if (cur.length) groups.push({ text: cur.map((w) => w.w).join(" "), t0: cur[0].t0, t1: cur[cur.length - 1].t1 }); cur = []; };
  for (const w of words) {
    if (cur.length && (cur.length >= maxWords || [...cur, w].map((x) => x.w).join(" ").length > maxChars)) flush();
    cur.push(w);
    if (/[.!?…,:;—]$/u.test(w.w)) flush();
  }
  flush();
  return groups.map((g, i) => ({ text: captionText(g.text, language), t0: r3(g.t0), t1: r3(i + 1 < groups.length ? groups[i + 1].t0 : g.t1) }));
}

export function episodeAss(scenes: CutScene[], pieces: CutPiece[], language: Language): string {
  const s = brand().subtitles;
  const z = brand().safeZone;
  const marginV = Math.round(FRAME_H * z.bottom + z.marginPx);
  const lines = [
    "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${FRAME_W}`, `PlayResY: ${FRAME_H}`, "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Caption,${brandFontFamily()},${s.sizePx},${assColour(s.colour)},&H000000FF,${assColour(s.outlineColour)},&H80000000,-1,0,0,0,100,100,0,0,1,${s.outlinePx},${s.shadowPx},2,${Math.round(FRAME_W * z.left)},${Math.round(FRAME_W * z.right)},${marginV},1`,
    "",
    "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  scenes.forEach((sc, i) => {
    const p = pieces[i];
    for (const g of captionGroups(sc.line, p.at + p.speechAt, p.speechSec, language)) {
      const t1 = Math.min(g.t1, p.at + p.dur);
      if (t1 - g.t0 > 0.05) lines.push(`Dialogue: 0,${assTime(g.t0)},${assTime(t1)},Caption,,0,0,0,,${assText(g.text)}`);
    }
  });
  return lines.join("\n") + "\n";
}

/** SRT of the same captions (for platforms that take a subtitle file). */
export function episodeSrt(scenes: CutScene[], pieces: CutPiece[], language: Language): string {
  const t = (s: number) => { const ms = Math.round(s * 1000); return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`; };
  let n = 0;
  return scenes.map((sc, i) => `${++n}\n${t(pieces[i].at)} --> ${t(pieces[i].at + pieces[i].dur)}\n${language === "uz" ? uzbekForReaders(sc.line) : sc.line}\n`).join("\n");
}

const ffEsc = (p: string) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

/** ffmpeg arguments of the whole episode (pure, tested). */
export function cutArgs(p: { scenes: CutScene[]; pieces: CutPiece[]; assPath: string; musicPath?: string; outPath: string; fontsDir?: string; draft?: boolean }): string[] {
  const { scenes, pieces } = p;
  const total = r3(pieces.reduce((a, x) => a + x.dur, 0));
  const inputs: string[] = [];
  const fg: string[] = [];
  let n = 0;
  const add = (file: string, loop = false) => { inputs.push(...(loop ? ["-stream_loop", "-1"] : []), "-i", file); return n++; };
  const fill = `scale=${FRAME_W}:${FRAME_H}:force_original_aspect_ratio=increase,crop=${FRAME_W}:${FRAME_H},fps=${EXPORT_FPS},setsar=1`;
  const fade = (d: number) => Math.min(EDGE_FADE_SEC, d / 4).toFixed(3);
  scenes.forEach((s, i) => {
    const x = pieces[i];
    const k = add(s.clipPath);
    fg.push(`[${k}:v]trim=${x.from}:${x.to},setpts=(PTS-STARTPTS)/${x.speed},${fill},trim=0:${x.dur},setpts=PTS-STARTPTS[v${i}]`);
    const fmt = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo";
    if (s.mode === "talking_closeup") {
      // The clip's own voice (or its recoloured copy on the same timeline), cut with the picture; fades at both edges.
      const src = s.voicePath ? `${add(s.voicePath)}:a` : `${k}:a`;
      fg.push(`[${src}]${fmt},atrim=${x.from}:${x.to},asetpts=PTS-STARTPTS,apad=whole_dur=${x.dur},atrim=0:${x.dur},afade=t=in:d=${fade(x.dur)},afade=t=out:st=${(x.dur - Number(fade(x.dur))).toFixed(3)}:d=${fade(x.dur)}[a${i}]`);
    } else if (s.voicePath && !s.voicePending) {
      fg.push(`[${add(s.voicePath)}:a]${fmt},apad=whole_dur=${x.dur},atrim=0:${x.dur},asetpts=PTS-STARTPTS,afade=t=out:st=${(x.dur - Number(fade(x.dur))).toFixed(3)}:d=${fade(x.dur)}[a${i}]`);
    } else {
      fg.push(`anullsrc=r=48000:cl=stereo,atrim=0:${x.dur},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`);
    }
  });
  fg.push(`${scenes.map((_, i) => `[v${i}]`).join("")}concat=n=${scenes.length}:v=1:a=0[vcat]`);
  const fontsDir = p.fontsDir ? `:fontsdir='${ffEsc(p.fontsDir)}'` : "";
  fg.push(`[vcat]ass='${ffEsc(p.assPath)}'${fontsDir}${p.draft ? ",scale=540:960" : ""},format=yuv420p[vout]`);
  fg.push(`${scenes.map((_, i) => `[a${i}]`).join("")}concat=n=${scenes.length}:v=0:a=1[voicecat]`);
  fg.push(`[voicecat]asplit=2[voice][key]`);
  const bed: string[] = [];
  scenes.forEach((s, i) => {
    const x = pieces[i];
    const ms = Math.round(x.at * 1000);
    if (s.ambiencePath) {
      const k = add(s.ambiencePath, true);
      fg.push(`[${k}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${x.dur},afade=t=in:d=0.12,afade=t=out:st=${Math.max(0, x.dur - 0.15).toFixed(3)}:d=0.15,volume=0.2,adelay=${ms}|${ms}[amb${i}]`);
      bed.push(`[amb${i}]`);
    }
    (s.sfx ?? []).forEach((f, j) => {
      const k = add(f);
      const d = Math.round((x.at + 0.3) * 1000);
      fg.push(`[${k}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.45,adelay=${d}|${d}[sfx${i}_${j}]`);
      bed.push(`[sfx${i}_${j}]`);
    });
  });
  if (p.musicPath) {
    const k = add(p.musicPath, true);
    fg.push(`[${k}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${total},afade=t=out:st=${Math.max(0, total - 1.5).toFixed(3)}:d=1.5,volume=0.16[music]`);
    bed.push("[music]");
  }
  if (bed.length) {
    fg.push(`${bed.join("")}amix=inputs=${bed.length}:normalize=0:duration=longest,atrim=0:${total}[bedraw]`);
    fg.push(`[bedraw][key]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=350[bed]`);
    fg.push(`[voice][bed]amix=inputs=2:normalize=0:duration=first[mix]`);
  } else {
    fg.push(`[key]anullsink`);
    fg.push(`[voice]anull[mix]`);
  }
  fg.push(`[mix]loudnorm=I=${LUFS}:TP=${TRUE_PEAK}:LRA=11,aresample=48000[aout]`);
  return [
    "-y", "-v", "error", ...inputs, "-filter_complex", fg.join(";"), "-map", "[vout]", "-map", "[aout]",
    "-c:v", "libx264", "-preset", p.draft ? "ultrafast" : "medium", "-crf", p.draft ? "26" : "19",
    "-pix_fmt", "yuv420p", "-r", String(EXPORT_FPS), "-fps_mode", "cfr",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-t", String(total), "-movflags", "+faststart", p.outPath,
  ];
}

/** Renders video-<lang>.mp4 and its subtitles. Throws (nothing rendered) when a line does not fit its slot. */
export async function renderEpisode(p: { orderDir: string; scenes: CutScene[]; language: Language; musicPath?: string; draft?: boolean }): Promise<{ path: string; srtPath: string; durationSec: number; pieces: CutPiece[] }> {
  const { pieces, issues } = planCut(p.scenes);
  if (issues.length) throw Error(issues.join(" "));
  const work = path.join(p.orderDir, "render");
  await fs.mkdir(work, { recursive: true });
  const assPath = path.join(work, `captions-${p.language}.ass`);
  await fs.writeFile(assPath, episodeAss(p.scenes, pieces, p.language));
  const srtPath = path.join(p.orderDir, `subtitles-${p.language}.srt`);
  await fs.writeFile(srtPath, episodeSrt(p.scenes, pieces, p.language));
  const outPath = path.join(p.orderDir, `video-${p.language}${p.draft ? "-draft" : ""}.mp4`);
  const tmp = `${outPath}.part.mp4`;
  const font = brandFontFile();
  await run("ffmpeg", cutArgs({ scenes: p.scenes, pieces, assPath, musicPath: p.musicPath, outPath: tmp, fontsDir: font ? path.dirname(font) : undefined, draft: p.draft }), { maxBuffer: 64 * 1024 * 1024 });
  await fs.rename(tmp, outPath);
  return { path: outPath, srtPath, durationSec: r3(pieces.reduce((a, x) => a + x.dur, 0)), pieces };
}
