// Free, local measurements of clips and of the finished episode (ffmpeg only).
// Claude sees a few still frames of a clip and hears nothing; these meters
// catch what stills miss:
//   a clip whose picture freezes (the model returned a still or repeats frames),
//   a cut inside a clip (the model jumped to another picture),
//   black frames, an episode cut where the plan has none, a too quiet or too
//   loud mix.
// Before: tools/av_meter.py and tools/video_strip.py did this for the agent
// by hand; now the studio runs it on every take and every episode.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";

const run = promisify(execFile);

export type VideoMeasure = {
  /** Scene-change candidates with their score (≥ CUT_SCORE_EPISODE). */
  changes: Array<[number, number]>;
  seconds: number;
  frames: number;
  /** Share of frames that repeat the previous one (frozen picture). */
  frozenShare: number;
  /** Longest run of repeated frames, seconds. */
  longestFreezeSec: number;
  /** Times of hard picture changes (scene cuts). */
  cuts: number[];
  /** Black intervals, seconds. */
  black: Array<[number, number]>;
  /** Frame-to-frame change: median, the strongest one and when (every frame, not stills). */
  motion?: { median: number; peak: number; peakAt: number };
};

/**
 * Motion with no jump: the strongest frame-to-frame change is at most this
 * many times the usual one. Live takes the judge called "jerky" from stills
 * 0.7 s apart measured 1.8× (smooth); a jump or a cut is far above it.
 */
export const SMOOTH_PEAK_RATIO = 3;

/** The whole take moved smoothly: no cut, no jump between neighbouring frames. */
export function measuredSmooth(m: VideoMeasure): boolean {
  if (!m.motion || m.cuts.length) return false;
  const base = Math.max(m.motion.median, 0.5);
  return m.motion.peak <= base * SMOOTH_PEAK_RATIO;
}

/** One line for the take judge: what ffmpeg measured on every frame. */
export function motionNote(m: VideoMeasure): string {
  if (!m.motion) return "";
  const ratio = m.motion.peak / Math.max(m.motion.median, 0.5);
  return measuredSmooth(m)
    ? `движение ровное на всех кадрах, скачков нет (самый резкий переход в ${ratio.toFixed(1)} раза сильнее обычного)`
    : `есть резкий переход около ${m.motion.peakAt.toFixed(1)} с (в ${ratio.toFixed(1)} раза сильнее обычного)${m.cuts.length ? `, склейки: ${m.cuts.map((c) => c.toFixed(1)).join(", ")} с` : ""}`;
}

/** Frame-to-frame change below this (YDIF, 0–255) is the same picture repeated. */
export const FROZEN_YDIF = 0.08;
/**
 * scdet scores (0–100). Calibrated on 69 real clips of earlier orders and
 * their episodes (2026-12-11): motion inside a good clip peaked at 5.5; real
 * cuts between shots of one place scored 6–20. A take is thrown away (a paid
 * redo) only at a clear jump; the band between is a note, not a defect.
 */
export const CUT_SCORE_CLIP = 12;
export const CUT_SCORE_EPISODE = 6;

export async function measureVideo(file: string): Promise<VideoMeasure> {
  const vf = [
    "signalstats",
    "metadata=print:key=lavfi.signalstats.YDIF",
    `scdet=threshold=${CUT_SCORE_EPISODE}`,
    "metadata=print:key=lavfi.scd.score",
    "blackdetect=d=0.15:pix_th=0.10",
  ].join(",");
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-an", "-vf", vf, "-f", "null", "-"], { maxBuffer: 64 * 1024 * 1024 });
  const ydif: Array<[number, number]> = [];
  const changes: Array<[number, number]> = [];
  const black: Array<[number, number]> = [];
  let t = 0;
  for (const line of stderr.split("\n")) {
    const pts = line.match(/pts_time:([0-9.]+)/);
    if (pts) t = Number(pts[1]);
    const y = line.match(/lavfi\.signalstats\.YDIF=([0-9.]+)/);
    if (y) ydif.push([t, Number(y[1])]);
    const c = line.match(/lavfi\.scd\.score=([0-9.]+)/);
    if (c && Number(c[1]) >= CUT_SCORE_EPISODE) changes.push([t, Number(c[1])]);
    const b = line.match(/black_start:([0-9.]+)\s+black_end:([0-9.]+)/);
    if (b) black.push([Number(b[1]), Number(b[2])]);
  }
  // The first frame has nothing to differ from.
  const diffs = ydif.slice(1);
  const frames = ydif.length;
  const seconds = frames ? ydif[frames - 1][0] + (frames > 1 ? ydif[frames - 1][0] / (frames - 1) : 0) : 0;
  let run0 = 0, longest = 0;
  const step = frames > 1 ? ydif[frames - 1][0] / (frames - 1) : 0;
  for (const [, v] of diffs) {
    run0 = v < FROZEN_YDIF ? run0 + 1 : 0;
    longest = Math.max(longest, run0);
  }
  return {
    seconds,
    frames,
    frozenShare: diffs.length ? diffs.filter(([, v]) => v < FROZEN_YDIF).length / diffs.length : 0,
    longestFreezeSec: longest * step,
    changes,
    cuts: changes.map(([at]) => Math.round(at * 100) / 100),
    black,
    motion: motionOf(diffs),
  };
}

function motionOf(diffs: Array<[number, number]>): VideoMeasure["motion"] {
  if (diffs.length < 3) return undefined;
  const sorted = diffs.map(([, v]) => v).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const [peakAt, peak] = diffs.reduce((a, b) => (b[1] > a[1] ? b : a));
  return { median: Math.round(median * 100) / 100, peak: Math.round(peak * 100) / 100, peakAt: Math.round(peakAt * 100) / 100 };
}

/** Hard defects of one paid take: each one is a reason to not use it. */
export function clipDefects(m: VideoMeasure): string[] {
  const out: string[] = [];
  if (m.frames > 4 && (m.frozenShare > 0.8 || m.longestFreezeSec > Math.max(1.5, m.seconds * 0.6)))
    out.push(`картинка застыла: ${Math.round(m.frozenShare * 100)}% кадров повторяют предыдущий (самая долгая остановка ${m.longestFreezeSec.toFixed(1)} с)`);
  const inside = m.changes.filter(([c, score]) => score >= CUT_SCORE_CLIP && c > 0.25 && c < m.seconds - 0.25).map(([c]) => c);
  if (inside.length) out.push(`внутри клипа склейка на ${inside.map((c) => c.toFixed(1)).join(", ")} с — модель перескочила на другую картинку`);
  const dark = m.black.filter(([a, b]) => b - a >= 0.3);
  if (dark.length) out.push(`чёрные кадры: ${dark.map(([a, b]) => `${a.toFixed(1)}–${b.toFixed(1)} с`).join(", ")}`);
  return out;
}

/** Picture changes too strong for motion, too weak to be sure of a cut: a note for the log. */
export function clipNotes(m: VideoMeasure): string[] {
  const maybe = m.changes.filter(([c, score]) => score < CUT_SCORE_CLIP && c > 0.25 && c < m.seconds - 0.25);
  return maybe.length ? [`резкая смена картинки на ${maybe.map(([c]) => c.toFixed(1)).join(", ")} с (возможно, скачок) — посмотрите`] : [];
}

/** English fix line for the redo of a take the meter rejected. */
export function clipDefectFixEn(defects: string[]): string {
  const parts: string[] = [];
  if (defects.some((d) => d.startsWith("картинка застыла"))) parts.push("Keep continuous natural motion through the whole clip; never freeze the picture.");
  if (defects.some((d) => d.startsWith("внутри клипа склейка"))) parts.push("One continuous shot: no cut, no jump to another picture.");
  if (defects.some((d) => d.startsWith("чёрные кадры"))) parts.push("No fade to black, no black frames.");
  return parts.join(" ");
}

/** Loudness of the publish file (Shorts, Reels, TikTok play near −14 LUFS); the render normalises to it. */
export const EXPORT_LUFS = -14;

export type AudioMeasure = { lufs: number | undefined; silences: Array<[number, number]> };

export async function measureAudio(file: string): Promise<AudioMeasure> {
  const { stderr } = await run(
    "ffmpeg",
    ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "silencedetect=noise=-45dB:d=0.3,ebur128", "-f", "null", "-"],
    { maxBuffer: 64 * 1024 * 1024 }
  );
  const lufs = [...stderr.matchAll(/^\s*I:\s+(-?[0-9.]+) LUFS/gm)].pop();
  const silences: Array<[number, number]> = [];
  let start: number | undefined;
  for (const line of stderr.split("\n")) {
    const s = line.match(/silence_start: (-?[0-9.]+)/);
    if (s) start = Math.max(0, Number(s[1]));
    const e = line.match(/silence_end: ([0-9.]+)/);
    if (e && start !== undefined) {
      silences.push([start, Number(e[1])]);
      start = undefined;
    }
  }
  return { lufs: lufs ? Number(lufs[1]) : undefined, silences };
}

/**
 * Warnings about a finished episode: cuts the plan does not have, black
 * frames, long silence, a mix far from the loudness phones expect (≈ −14 LUFS).
 * `plannedCuts` are the shot boundaries of the edit, seconds.
 */
export function episodeWarnings(v: VideoMeasure, a: AudioMeasure, plannedCuts: number[]): string[] {
  const out: string[] = [];
  const near = (t: number) => plannedCuts.some((p) => Math.abs(p - t) <= 0.3);
  const extra = v.cuts.filter((c) => c > 0.25 && c < v.seconds - 0.25 && !near(c));
  if (extra.length) out.push(`лишние склейки на ${extra.map((c) => c.toFixed(1)).join(", ")} с — в плане их нет (скачок внутри клипа)`);
  // Owner's brief: no picture stands still longer than 3 s (the references change something every 1.5–3 s).
  if ((v.longestFreezeSec ?? 0) > 3) out.push(`картинка стоит ${v.longestFreezeSec.toFixed(1)} с без движения (норма до 3 с)`);
  const dark = v.black.filter(([s, e]) => e - s >= 0.3);
  if (dark.length) out.push(`чёрные кадры в ролике: ${dark.map(([s, e]) => `${s.toFixed(1)}–${e.toFixed(1)} с`).join(", ")}`);
  const lead = a.silences.find(([s]) => s <= 0.05);
  if (lead && lead[1] > 0.3) out.push(`тишина в начале ролика ${lead[1].toFixed(2)} с — хук должен звучать с первого кадра`);
  const longSilence = a.silences.filter(([s, e]) => e - s >= 2);
  if (longSilence.length) out.push(`тишина дольше 2 с: ${longSilence.map(([s, e]) => `${s.toFixed(1)}–${e.toFixed(1)} с`).join(", ")}`);
  if (a.lufs !== undefined && (a.lufs < -20 || a.lufs > -9)) out.push(`громкость ролика ${a.lufs.toFixed(1)} LUFS — для телефона нужно около −14`);
  return out;
}

/** Mono 24 kHz samples of a recording (for measurements in code). */
async function readPcm(file: string): Promise<Float32Array> {
  const { stdout } = await promisify(execFile)("ffmpeg", ["-v", "error", "-i", file, "-f", "f32le", "-ac", "1", "-ar", "24000", "-"],
    { encoding: "buffer", maxBuffer: 512 * 1024 * 1024 });
  const buf = stdout as Buffer;
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength - (buf.byteLength % 4)));
}

/** A sound that adds less than this over the voice alone is not heard (measured on shorts). */
export const CUE_AUDIBLE_DB = 4;

/**
 * How much each sound cue adds to the voice, dB: the mix against the voice
 * alone in a short window from the cue (0.3 s — a click is lost in a longer
 * one), in its loudest 20 ms frame. A cue in a pause of speech counts as heard.
 */
export async function cueAudibilityDb(voicePath: string, mixPath: string, cues: number[], windowSec = 0.3): Promise<number[]> {
  const [voice, mix] = await Promise.all([readPcm(voicePath), readPcm(mixPath)]);
  const rms = (x: Float32Array, a: number, b: number) => {
    let s = 0, n = 0;
    for (let i = Math.max(0, a); i < Math.min(x.length, b); i++) { s += x[i] * x[i]; n++; }
    return n ? Math.sqrt(s / n) : 0;
  };
  // A click lives a few to 50 ms: over the whole window the voice averages it
  // away. The ear resolves ~10–20 ms, so the cue is heard if it stands out in
  // its loudest 20 ms frame.
  const frame = Math.round(0.02 * 24000);
  return cues.map((t) => {
    const a = Math.round(t * 24000), b = a + Math.round(windowSec * 24000);
    if (rms(voice, a, b) < 1e-3) return 99; // no speech there: nothing masks the cue
    let best = -99;
    for (let f = a; f < b; f += frame / 2) {
      const v = rms(voice, f, f + frame), m = rms(mix, f, f + frame);
      best = Math.max(best, 20 * Math.log10(Math.max(m, 1e-9) / Math.max(v, 1e-3)));
    }
    return Math.round(best * 10) / 10;
  });
}

/**
 * Pauses in a finished voice track (voice only, before the bed): the owner's
 * brief allows 100–150 ms between and inside lines and one dramatic pause of
 * about 2–2.5 s before the twist. Anything else over 0.35 s is reported.
 */
export async function speechPauseWarnings(voicePath: string, language: "RU" | "UZ", dramatic: number): Promise<string[]> {
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", voicePath, "-af", "silencedetect=noise=-45dB:d=0.35", "-f", "null", "-"], { maxBuffer: 16 * 1024 * 1024 });
  const total = Number(/Duration: (\d+):(\d+):([\d.]+)/.exec(stderr)?.slice(1).reduce((t, v, i) => t + Number(v) * [3600, 60, 1][i], 0) ?? 0);
  const gaps: Array<[number, number]> = [];
  for (const m of stderr.matchAll(/silence_start: (-?[\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)) gaps.push([Math.max(0, Number(m[1])), Number(m[2])]);
  const inner = gaps.filter(([a, b]) => a > 0.05 && (!total || b < total - 0.05));
  const lead = gaps.find(([a]) => a <= 0.05);
  const drama = inner.filter(([a, b]) => b - a >= 1.8 && b - a <= 2.8).slice(0, dramatic);
  const out: string[] = [];
  const extra = inner.filter((g) => !drama.includes(g));
  if (extra.length) out.push(`Паузы ${language}: ${extra.length} пауз длиннее 0,35 с (${extra.slice(0, 4).map(([a, b]) => `${a.toFixed(1)} с — ${(b - a).toFixed(2)} с`).join(", ")}); по ТЗ между репликами 100–150 мс.`);
  if (drama.length < dramatic) out.push(`Паузы ${language}: нет драматической паузы 2–2,5 с перед сломом.`);
  if (lead && lead[1] > 0.35) out.push(`Паузы ${language}: голос начинается на ${lead[1].toFixed(2)} с — первая реплика звучит с первого кадра.`);
  return out;
}

/** The last word must end this long before the loop jumps back to the hook. */
export const TAIL_MIN_SEC = 0.15;
/** The hook is heard from the first frame: the first word starts by this time. */
export const HEAD_MAX_SEC = 0.15;

/**
 * Where the voice really ends (last 10 ms frame above −40 dBFS) against the
 * episode's length: a word still sounding in the last 150 ms is cut by the
 * loop back to the hook (second QA audit).
 */
export async function voiceTailWarning(voicePath: string, episodeSec: number, language: "RU" | "UZ"): Promise<string[]> {
  const x = await readPcm(voicePath);
  const frame = 240, floor = 10 ** (-40 / 20);
  let first = -1, last = 0;
  for (let f = 0; f + frame <= x.length; f += frame) {
    let s = 0;
    for (let i = f; i < f + frame; i++) s += x[i] * x[i];
    if (Math.sqrt(s / frame) > floor) { last = (f + frame) / 24000; if (first < 0) first = f / 24000; }
  }
  const end = Math.min(episodeSec, x.length / 24000);
  const out: string[] = [];
  if (first > HEAD_MAX_SEC) out.push(`Старт ${language}: первое слово на ${first.toFixed(2)} с — звук должен начинаться с первого кадра (до ${HEAD_MAX_SEC} с).`);
  if (last > end - TAIL_MIN_SEC) out.push(`Хвост ${language}: голос звучит до ${last.toFixed(2)} с при длине ролика ${end.toFixed(2)} с — последняя фраза обрезана перед петлёй.`);
  return out;
}

/**
 * The finished file against the one export preset for Shorts, Reels, TikTok
 * and Telegram (videoRenderer EXPORT_*): H.264 yuv420p 1080×1920, constant
 * 30 fps, BT.709, AAC 48 kHz, moov first, −14 LUFS ±1.5, true peak ≤ −1 dBTP.
 * Re-encoders on those platforms shift colour, stutter or clip otherwise.
 */
export async function exportWarnings(file: string, size = process.env.STUDIO_DRAFT === "1" ? { w: 540, h: 960 } : { w: 1080, h: 1920 }): Promise<string[]> {
  const out: string[] = [];
  if (size.w !== 1080) out.push(`черновик ${size.w}×${size.h} — не для публикации`);
  const { stdout } = await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", file], { maxBuffer: 8 * 1024 * 1024 });
  const streams = (JSON.parse(String(stdout)).streams ?? []) as Array<Record<string, string | number>>;
  const v = streams.find((s) => s.codec_type === "video");
  const a = streams.find((s) => s.codec_type === "audio");
  if (!v) out.push("в файле нет видео");
  else {
    if (v.codec_name !== "h264") out.push(`видео ${v.codec_name}, нужно H.264`);
    if (v.pix_fmt !== "yuv420p") out.push(`цвет ${v.pix_fmt}, нужно yuv420p (иначе площадки искажают цвет)`);
    if (v.width !== size.w || v.height !== size.h) out.push(`размер ${v.width}×${v.height}, нужно ${size.w}×${size.h}`);
    if (v.r_frame_rate !== "30/1" || v.avg_frame_rate !== "30/1") out.push(`частота кадров ${v.avg_frame_rate} (заявлено ${v.r_frame_rate}), нужно ровно 30/1 — переменная частота даёт рывки после пережатия`);
    if (v.color_primaries !== "bt709" || v.color_transfer !== "bt709") out.push("нет пометки цвета BT.709 — площадки могут сдвинуть цвета");
  }
  if (!a) out.push("в файле нет звука");
  else {
    if (a.codec_name !== "aac") out.push(`звук ${a.codec_name}, нужно AAC`);
    if (Number(a.sample_rate) !== 48000) out.push(`частота звука ${a.sample_rate} Гц, нужно 48000`);
  }
  const head = await fs.readFile(file).then((b) => b.subarray(0, Math.min(b.length, 4 * 1024 * 1024)));
  const moov = head.indexOf("moov"), mdat = head.indexOf("mdat");
  if (moov < 0 || (mdat >= 0 && moov > mdat)) out.push("индекс moov не в начале файла (нужен +faststart) — ролик дольше стартует в ленте");
  if (a) {
    const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"], { maxBuffer: 64 * 1024 * 1024 });
    const lufs = Number([...String(stderr).matchAll(/^\s*I:\s+(-?[0-9.]+) LUFS/gm)].pop()?.[1]);
    const peak = Number([...String(stderr).matchAll(/^\s*Peak:\s+(-?[0-9.]+|-inf) dBFS/gm)].pop()?.[1]);
    if (Number.isFinite(lufs) && Math.abs(lufs - EXPORT_LUFS) > 1.5) out.push(`громкость ${lufs.toFixed(1)} LUFS, нужно −14 ±1,5`);
    if (Number.isFinite(peak) && peak > -1) out.push(`пик ${peak.toFixed(1)} dBTP, нужно не выше −1`);
  }
  return out;
}
