// Clips that speak with their own voice (MAGI-2, live tests 2026-12-15) carry
// empty air at both edges: the line runs ~0.5–3.1 s of a 4 s clip. Placed one
// after another they leave a second of silence at every join. Here the speech
// span is found by loudness (the room tone of a hall sits ~20 dB under the
// voice, which defeated silencedetect), each clip is cut to the line with a
// little air, the audio edges get a short fade so the joins do not click, and
// word captions follow the cut (server/hybridRender.ts). Free: ffmpeg only.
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

export interface SpeechSpan {
  start: number;
  end: number;
  duration: number;
  /** Mean RMS level of the speech, dBFS (energy average of the loud steps); the cut evens the plans out by it. */
  levelDb?: number;
}

/** Where the voice is in a clip, by loudness every 0.1 s. A clip with no sound counts as speech throughout. */
export function spanFromLevels(db: number[], duration: number): SpeechSpan {
  if (!db.length) return { start: 0, end: duration, duration };
  const peak = Math.max(...db);
  const loud = db.map((v, i) => (v >= peak - SPAN_RANGE_DB ? i : -1)).filter((i) => i >= 0);
  if (!loud.length || peak < -90) return { start: 0, end: duration, duration };
  const energy = loud.reduce((a, i) => a + 10 ** (db[i] / 10), 0) / loud.length;
  return { start: r3(loud[0] * SPAN_STEP_SEC), end: r3(Math.min(duration, (loud[loud.length - 1] + 1) * SPAN_STEP_SEC)), duration, levelDb: Number((10 * Math.log10(energy)).toFixed(1)) };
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

function r3(v: number): number {
  return Number(v.toFixed(3));
}
