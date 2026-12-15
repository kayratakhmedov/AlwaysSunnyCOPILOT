// Clips that speak with their own voice (MAGI-2, live tests 2026-12-15) carry
// empty air at both edges: the line runs ~0.5–3.1 s of a 4 s clip. Placed one
// after another they leave a second of silence at every join. Here the speech
// span is found by loudness (the room tone of a hall sits ~20 dB under the
// voice, which defeated silencedetect), each clip is cut to the line with a
// little air, the audio edges get a short fade so the joins do not click, and
// word captions follow the cut. Free: ffmpeg only.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Loudness step of the speech detector, seconds. */
export const SPAN_STEP_SEC = 0.1;
/** Speech is what stands within this many dB of the loudest step. */
export const SPAN_RANGE_DB = 15;
/** Air kept before and after the line. */
export const TRIM_PAD_SEC = 0.15;
/** Fade on each audio edge of a cut clip (owner: 30–50 ms), so a join never clicks. */
export const EDGE_FADE_SEC = 0.04;

export interface SpeechSpan { start: number; end: number; duration: number }

/** Where the voice is in a clip, by loudness every 0.1 s. A clip with no sound counts as speech throughout. */
export function spanFromLevels(db: number[], duration: number): SpeechSpan {
  if (!db.length) return { start: 0, end: duration, duration };
  const peak = Math.max(...db);
  const loud = db.map((v, i) => (v >= peak - SPAN_RANGE_DB ? i : -1)).filter((i) => i >= 0);
  if (!loud.length || peak < -90) return { start: 0, end: duration, duration };
  return { start: r3(loud[0] * SPAN_STEP_SEC), end: r3(Math.min(duration, (loud[loud.length - 1] + 1) * SPAN_STEP_SEC)), duration };
}

export async function mediaDuration(file: string): Promise<number> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  return Number(stdout.trim());
}

export async function speechSpanOf(file: string): Promise<SpeechSpan> {
  const duration = await mediaDuration(file);
  const { stderr } = await run("ffmpeg", ["-v", "info", "-i", file, "-vn", "-af",
    `aresample=48000,asetnsamples=${Math.round(48000 * SPAN_STEP_SEC)},astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level`, "-f", "null", "-"],
    { maxBuffer: 32 << 20 }).catch((e: { stderr?: string }) => ({ stderr: e.stderr ?? "" }));
  const db = [...stderr.matchAll(/RMS_level=(-?[\d.]+|-inf)/g)].map((m) => (m[1] === "-inf" ? -120 : Number(m[1])));
  return spanFromLevels(db, duration);
}

/** The part of the clip that is kept: the line with a little air, never outside the clip. */
export function trimWindow(span: SpeechSpan, pad = TRIM_PAD_SEC): { from: number; to: number } {
  return { from: r3(Math.max(0, span.start - pad)), to: r3(Math.min(span.duration, span.end + pad)) };
}

const VOWELS = /[aeiouаеёиоуыэюяўў]/gi;
/** Syllables of a word (Uzbek Latin or Cyrillic, Russian): vowels, at least one. */
export function syllables(word: string): number {
  return Math.max(1, (word.match(VOWELS) ?? []).length);
}

/** Word captions of a line spread over its speech span by syllables, shifted to where the clip sits in the cut. */
export function wordCaptions(text: string, span: { start: number; end: number }, at: number): Array<{ w: string; t0: number; t1: number }> {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const total = words.reduce((s, w) => s + syllables(w), 0);
  let t = span.start;
  return words.map((w) => {
    const d = ((span.end - span.start) * syllables(w)) / total;
    const out = { w, t0: r3(at + t), t1: r3(at + t + d) };
    t += d;
    return out;
  });
}

export interface OwnVoiceClip { path: string; text: string }
export interface OwnVoicePiece { from: number; to: number; at: number; span: SpeechSpan; words: Array<{ w: string; t0: number; t1: number }> }

/** The cut plan: each clip trimmed to its line, placed back to back, captions on the cut's clock. */
export function planOwnVoiceCut(clips: Array<{ text: string; span: SpeechSpan }>, pad = TRIM_PAD_SEC): OwnVoicePiece[] {
  let at = 0;
  return clips.map((c) => {
    const win = trimWindow(c.span, pad);
    const piece = { ...win, at: r3(at), span: c.span, words: wordCaptions(c.text, { start: c.span.start - win.from, end: c.span.end - win.from }, at) };
    at += win.to - win.from;
    return piece;
  });
}

const assTime = (t: number) => {
  const cs = Math.round(t * 100);
  return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, "0")}:${String(Math.floor(cs / 100) % 60).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
};

export function wordAss(pieces: OwnVoicePiece[], fontName = "DejaVu Sans"): string {
  const ev = pieces.flatMap((p) => p.words.map((x) => `Dialogue: 0,${assTime(x.t0)},${assTime(x.t1)},W,,0,0,0,,${x.w.toUpperCase()}`));
  return `[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: W,${fontName},88,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,1,0,0,0,100,100,0,0,1,6,2,2,60,60,520,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${ev.join("\n")}\n`;
}

/** ffmpeg arguments of the cut: trimmed clips back to back, 1080×1920, own sound with faded edges, word captions. */
export function ownVoiceCutArgs(clips: OwnVoiceClip[], pieces: OwnVoicePiece[], assPath: string, outPath: string, fontsDir?: string): string[] {
  const fg: string[] = [];
  const labels: string[] = [];
  pieces.forEach((p, i) => {
    const len = r3(p.to - p.from);
    const fade = Math.min(EDGE_FADE_SEC, len / 4);
    fg.push(`[${i}:v]trim=${p.from}:${p.to},setpts=PTS-STARTPTS,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1[v${i}]`);
    fg.push(`[${i}:a]atrim=${p.from}:${p.to},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,afade=t=in:d=${fade},afade=t=out:st=${r3(len - fade)}:d=${fade}[a${i}]`);
    labels.push(`[v${i}][a${i}]`);
  });
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/:/g, "\\:");
  fg.push(`${labels.join("")}concat=n=${pieces.length}:v=1:a=1[v][a]`);
  fg.push(`[v]subtitles='${esc(assPath)}'${fontsDir ? `:fontsdir='${esc(fontsDir)}'` : ""}[vs]`);
  return ["-y", "-v", "error", ...clips.flatMap((c) => ["-i", c.path]), "-filter_complex", fg.join(";"),
    "-map", "[vs]", "-map", "[a]", "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", outPath];
}

/** Measures each clip, plans the cut and renders it. Returns the plan (for reports and checks). */
export async function renderOwnVoiceCut(clips: OwnVoiceClip[], outPath: string, opts: { assPath: string; fontsDir?: string; writeFile: (p: string, s: string) => Promise<void> }): Promise<OwnVoicePiece[]> {
  const spans = await Promise.all(clips.map((c) => speechSpanOf(c.path)));
  const pieces = planOwnVoiceCut(clips.map((c, i) => ({ text: c.text, span: spans[i] })));
  await opts.writeFile(opts.assPath, wordAss(pieces));
  await run("ffmpeg", ownVoiceCutArgs(clips, pieces, opts.assPath, outPath, opts.fontsDir), { maxBuffer: 32 << 20 });
  return pieces;
}

function r3(v: number): number {
  return Number(v.toFixed(3));
}
