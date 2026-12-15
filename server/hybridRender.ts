// The episode in one ffmpeg pass.
//
// Talking close-ups (MAGI-2) play their own voice: each clip is cut to its
// speech with server/speechTrim.ts (0.15 s of air each side, 40 ms fades on
// the audio edges, so no click at a join), and its word captions move with
// the cut. B-roll (Wan 2.2, 5 s) is cut to its off-screen line: 0.1 s lead-in,
// the ElevenLabs recording (its own leading silence cut off) and a breath, or —
// while that voice is pending — the line's estimated length with a silent slot
// and the caption. So the gap between two lines is 0.25–0.45 s at every kind
// of join. Each plan's voice is evened to the episode's median speech level
// before the mix (MAGI takes come out louder or quieter), the bed ducks under
// the voice, and loudnorm sets −14 LUFS. No frozen frames, no zoom inside a
// clip, no badges or swishes: hard cuts, room tone, music.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { EDGE_FADE_SEC, TRIM_PAD_SEC, trimWindow, wordCaptions, type SpeechSpan } from "./speechTrim.js";
import { EXPORT_FPS, FRAME_H, FRAME_W } from "./media.js";
import { brand, brandFontFamily, brandFontFile, captionFieldPx, textWidthPx } from "./brand.js";
import { uzbekForReaders } from "./uzbekScript.js";
import { EXPORT_LUFS } from "./mediaMeter.js";
import type { Language, ShotMode } from "./types.js";

const run = promisify(execFile);

/** Breath after an off-screen line before the cut. */
export const BROLL_TAIL_SEC = 0.3;
/** Air before an off-screen line (the talking plans keep TRIM_PAD_SEC). */
export const BROLL_LEAD_SEC = 0.1;
/** Gap between the end of one line and the start of the next that sounds like a conversation. */
export const LINE_GAP_SEC: [number, number] = [0.25, 0.45];
/** Largest correction of one plan's voice level toward the episode median, dB. */
export const MAX_VOICE_GAIN_DB = 9;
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
  /** Talking: where the speech is in the clip. B-roll: where it is in the recording. Measured, with its level. */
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
  /** B-roll with a recording: where the kept audio starts in the file (its own leading silence is cut). */
  voiceFrom?: number;
  /** B-roll with a recording that starts at once: silence put before it to keep the lead-in. */
  voiceDelay?: number;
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
      // A recording: its measured speech (leading silence dropped, BROLL_LEAD_SEC kept); pending: the estimate after the same lead.
      // A recording that starts at once is delayed to the same lead, so every join keeps its pause.
      const rec = s.voicePath && !s.voicePending && s.speech ? s.speech : undefined;
      const voiceFrom = rec ? r3(Math.max(0, rec.start - BROLL_LEAD_SEC)) : undefined;
      const voiceDelay = rec ? r3(Math.max(0, BROLL_LEAD_SEC - rec.start)) : 0;
      const lead = BROLL_LEAD_SEC;
      const line = rec ? r3(rec.end - rec.start) : Math.max(0.5, s.lineSec ?? 2.5);
      const want = lead + line + BROLL_TAIL_SEC;
      const extra = voiceFrom !== undefined ? { voiceFrom, ...(voiceDelay ? { voiceDelay } : {}) } : {};
      if (want <= s.clipSec) p = { from: 0, to: r3(want), speed: 1, dur: r3(want), speechAt: lead, speechSec: r3(line), ...extra };
      else {
        const dur = Math.min(want, s.clipSec / MIN_SPEED);
        if (dur + 1e-6 < lead + line) issues.push(`Сцена ${i + 1}: закадровая реплика ${line.toFixed(2)} с длиннее b-roll ${s.clipSec.toFixed(2)} с даже при замедлении до ${MIN_SPEED}.`);
        p = { from: 0, to: r3(s.clipSec), speed: r3(s.clipSec / dur), dur: r3(dur), speechAt: lead, speechSec: r3(Math.min(line, dur - lead)), ...extra };
      }
    }
    const piece = { ...p, at: r3(at) };
    at += p.dur;
    return piece;
  });
  return { pieces, issues };
}

/** Silence between the end of each line and the start of the next on the timeline (pure, tested). */
export function lineGaps(pieces: CutPiece[]): number[] {
  return pieces.slice(1).map((p, i) => r3(p.at + p.speechAt - (pieces[i].at + pieces[i].speechAt + pieces[i].speechSec)));
}

/** Joins where the conversation would sound glued or broken (owner-readable notes). */
export function gapIssues(pieces: CutPiece[]): string[] {
  return lineGaps(pieces).flatMap((g, i) => (g < LINE_GAP_SEC[0] - 0.06 ? [`Стык ${i + 1}→${i + 2}: пауза ${g.toFixed(2)} с — реплики наезжают.`] : g > LINE_GAP_SEC[1] + 0.25 ? [`Стык ${i + 1}→${i + 2}: пауза ${g.toFixed(2)} с — дыра в разговоре.`] : []));
}

/**
 * Gain of each plan's voice toward the episode's median speech level (pure,
 * tested): MAGI-2 takes, recoloured voices and recordings come out at
 * different levels, and one loudnorm over the whole episode would keep the
 * jumps. Unmeasured or silent plans get 0.
 */
export function voiceGainsDb(scenes: CutScene[]): number[] {
  const level = (s: CutScene) => (s.mode === "broll_motion" && (s.voicePending || !s.voicePath) ? undefined : s.speech?.levelDb);
  const known = scenes.map(level).filter((v): v is number => typeof v === "number" && v > -70).sort((a, b) => a - b);
  if (known.length < 2) return scenes.map(() => 0);
  const mid = known.length % 2 ? known[(known.length - 1) / 2] : (known[known.length / 2 - 1] + known[known.length / 2]) / 2;
  return scenes.map((s) => {
    const v = level(s);
    if (typeof v !== "number" || v <= -70) return 0;
    return Number(Math.max(-MAX_VOICE_GAIN_DB, Math.min(MAX_VOICE_GAIN_DB, mid - v)).toFixed(1));
  });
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

/**
 * Caption groups of a line: up to 3 words / 18 letters and never wider than
 * the safe field in the brand font (one line, so the caption never climbs to
 * the faces), timed by syllables over the speech, each held until the next
 * (pure, tested).
 */
export function captionGroups(line: string, speechAt: number, speechSec: number, language: Language): Array<{ text: string; t0: number; t1: number }> {
  const words = wordCaptions(line, { start: 0, end: speechSec }, speechAt);
  const { maxWords, maxChars } = brand().subtitles;
  const field = captionFieldPx();
  const groups: Array<{ text: string; t0: number; t1: number }> = [];
  let cur: typeof words = [];
  const flush = () => { if (cur.length) groups.push({ text: cur.map((w) => w.w).join(" "), t0: cur[0].t0, t1: cur[cur.length - 1].t1 }); cur = []; };
  for (const w of words) {
    const next = [...cur, w].map((x) => x.w).join(" ");
    if (cur.length && (cur.length >= maxWords || next.length > maxChars || textWidthPx(captionText(next, language)) > field)) flush();
    cur.push(w);
    if (/[.!?…,:;—]$/u.test(w.w)) flush();
  }
  flush();
  return groups.map((g, i) => ({ text: captionText(g.text, language), t0: r3(g.t0), t1: r3(i + 1 < groups.length ? groups[i + 1].t0 : g.t1) }));
}

/** One word wider than the field (a long Uzbek compound) is narrowed, never wrapped or cut by the frame edge. */
export function squeeze(text: string): string {
  const w = textWidthPx(text);
  const field = captionFieldPx();
  return w > field ? `{\\fscx${Math.floor((field / w) * 100)}}` : "";
}

export function episodeAss(scenes: CutScene[], pieces: CutPiece[], language: Language): string {
  const s = brand().subtitles;
  const z = brand().safeZone;
  const marginV = Math.round(FRAME_H * z.bottom + z.marginPx);
  const lines = [
    // WrapStyle 2: libass never wraps; the groups are cut to one line above.
    "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${FRAME_W}`, `PlayResY: ${FRAME_H}`, "WrapStyle: 2", "ScaledBorderAndShadow: yes", "",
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
      if (t1 - g.t0 > 0.05) lines.push(`Dialogue: 0,${assTime(g.t0)},${assTime(t1)},Caption,,0,0,0,,${squeeze(g.text)}${assText(g.text)}`);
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
  const gains = voiceGainsDb(scenes);
  const gain = (i: number) => (gains[i] ? `,volume=${gains[i]}dB` : "");
  scenes.forEach((s, i) => {
    const x = pieces[i];
    const k = add(s.clipPath);
    fg.push(`[${k}:v]trim=${x.from}:${x.to},setpts=(PTS-STARTPTS)/${x.speed},${fill},trim=0:${x.dur},setpts=PTS-STARTPTS[v${i}]`);
    const fmt = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo";
    if (s.mode === "talking_closeup") {
      // The clip's own voice (or its recoloured copy on the same timeline), cut with the picture; fades at both edges.
      const src = s.voicePath ? `${add(s.voicePath)}:a` : `${k}:a`;
      fg.push(`[${src}]${fmt},atrim=${x.from}:${x.to},asetpts=PTS-STARTPTS,apad=whole_dur=${x.dur},atrim=0:${x.dur},afade=t=in:d=${fade(x.dur)},afade=t=out:st=${(x.dur - Number(fade(x.dur))).toFixed(3)}:d=${fade(x.dur)}${gain(i)}[a${i}]`);
    } else if (s.voicePath && !s.voicePending) {
      const from = x.voiceFrom ?? 0;
      const delay = x.voiceDelay ? `,adelay=${Math.round(x.voiceDelay * 1000)}:all=1` : "";
      fg.push(`[${add(s.voicePath)}:a]${fmt}${from ? `,atrim=start=${from}` : ""},asetpts=PTS-STARTPTS${delay},apad=whole_dur=${x.dur},atrim=0:${x.dur},afade=t=in:d=${from ? fade(x.dur) : "0.005"},afade=t=out:st=${(x.dur - Number(fade(x.dur))).toFixed(3)}:d=${fade(x.dur)}${gain(i)}[a${i}]`);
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
