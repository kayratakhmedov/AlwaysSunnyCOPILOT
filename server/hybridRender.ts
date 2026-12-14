// Hybrid RU episode: one ffmpeg pass from the paid clips and the Azure lines.
//
// Owner's rules (2026-12-14): no frozen last frame (tpad clone) and no zoompan
// stretching. Each clip is trimmed to its line, or slowed by at most 8 %
// (speed 0.92) when it is a little short. A talking clip keeps its picture and
// takes the original Azure recording. Badges, captions by words, ambience,
// library sound effects and music are mixed in the same pass, −16 LUFS.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import type { WordTime } from "./wordTiming.js";
import { lineWords, wordWeight } from "./wordTiming.js";
import { VIDEO_WIDTH, VIDEO_HEIGHT, EXPORT_FPS, captionStyleLine, captionFontsDir, draftMode, DRAFT_SIZE } from "./videoRenderer.js";
import { brandFontFile } from "./brand.js";

const run = promisify(execFile);

/** Slowest allowed playback of a clip that is a little shorter than its line. */
export const HYBRID_MIN_SPEED = 0.92;
/** Breath after each line before the cut. */
export const HYBRID_TAIL_SEC = 0.25;
export const HYBRID_LUFS = -16;
export const HYBRID_TRUE_PEAK = -1.5;

export interface HybridSlot {
  /** Seconds on the timeline. */
  slotSec: number;
  /** Playback speed of the clip (1 = as made, 0.92 = 8 % slower). */
  speed: number;
  /** Seconds of the source clip used. */
  sourceSec: number;
}

/**
 * Where each clip sits on the timeline. The slot is the line plus a breath;
 * a longer clip is trimmed; a shorter one is slowed down to 0.92, and if even
 * that does not cover the line the shot is refused (no freeze, no zoom).
 */
export function planHybridSlots(items: Array<{ clipSec: number; audioSec: number }>): { slots: HybridSlot[]; issues: string[] } {
  const issues: string[] = [];
  const slots = items.map(({ clipSec, audioSec }, i) => {
    const want = audioSec + HYBRID_TAIL_SEC;
    if (clipSec >= want) return { slotSec: r3(want), speed: 1, sourceSec: r3(want) };
    const longest = clipSec / HYBRID_MIN_SPEED;
    if (longest + 1e-6 < audioSec) {
      issues.push(`Сцена ${i + 1}: клип ${clipSec.toFixed(2)} с короче реплики ${audioSec.toFixed(2)} с даже при замедлении до ${HYBRID_MIN_SPEED}.`);
    }
    const slotSec = Math.min(want, longest);
    return { slotSec: r3(slotSec), speed: r3(clipSec / slotSec), sourceSec: r3(clipSec) };
  });
  return { slots, issues };
}

const r3 = (v: number) => Number(v.toFixed(3));

/** B-roll changes picture every 2.5–4 s (owner, 2026-12-14). */
export const BROLL_MAX_SHOT_SEC = 4;
/** Punch-in of fragments: off (owner, 2026-12-14) — no artificial jumps inside one picture. */
export const PUNCH_IN = 1;
/** Internal cuts of one b-roll clip: off by default, the pace comes from 3–5 s scenes. STUDIO_BROLL_SPLIT=on brings them back. */
export const brollSplitOn = (): boolean => process.env.STUDIO_BROLL_SPLIT === "on";

export interface BrollPiece { from: number; to: number; at: number; dur: number; punch: boolean }

/**
 * Internal cuts of one b-roll slot: a slot longer than 4 s is shown as 2–3
 * fragments of its clip, taken from different moments of it, every second one
 * a little closer. A cut lands in a pause between words when one is near; the
 * voice runs on untouched (no silence is added). Slowed clips stay whole.
 */
export function planBrollPieces(slot: HybridSlot, clipSec: number, words?: WordTime[]): BrollPiece[] {
  if (slot.speed < 1 || slot.slotSec <= BROLL_MAX_SHOT_SEC) return [{ from: 0, to: slot.sourceSec, at: 0, dur: slot.slotSec, punch: false }];
  // As few fragments as keep each one within 4 s: long enough to read, short enough to keep the pace.
  const n = Math.max(2, Math.ceil(slot.slotSec / BROLL_MAX_SHOT_SEC));
  const gaps = (words ?? []).slice(1).map((w, i) => (w.t0 + words![i].t1) / 2);
  const cuts: number[] = [];
  for (let k = 1; k < n; k++) {
    const ideal = (slot.slotSec * k) / n;
    const near = gaps.filter((g) => Math.abs(g - ideal) <= 0.6).sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal))[0];
    const prev = cuts[cuts.length - 1] ?? 0;
    const c = near !== undefined && near - prev >= 1.5 && slot.slotSec - near >= 1.5 ? near : ideal;
    cuts.push(r3(c));
  }
  const bounds = [0, ...cuts, slot.slotSec];
  const pieces: BrollPiece[] = [];
  for (let k = 0; k < n; k++) {
    const dur = r3(bounds[k + 1] - bounds[k]);
    // Fragments spread over the whole clip: the picture jumps in time at each cut.
    const from = n === 1 ? 0 : r3(Math.max(0, ((clipSec - dur) * k) / (n - 1)));
    pieces.push({ from, to: r3(Math.min(clipSec, from + dur)), at: r3(bounds[k]), dur, punch: false });
  }
  return pieces;
}

/** Caption pieces of a line: up to 3 words / 20 letters each, timed by the measured words or by syllables. */
export function captionPieces(text: string, audioSec: number, words?: WordTime[]): Array<{ text: string; t0: number; t1: number }> {
  const said = lineWords(text);
  if (!said.length) return [];
  const timed: WordTime[] = words && words.length === said.length
    ? words
    : (() => {
        const total = said.reduce((n, w) => n + wordWeight(w), 0);
        let t = 0;
        return said.map((w) => {
          const d = (wordWeight(w) / total) * audioSec;
          const out = { w, t0: t, t1: t + d };
          t += d;
          return out;
        });
      })();
  const pieces: Array<{ text: string; t0: number; t1: number }> = [];
  let cur: WordTime[] = [];
  const flush = () => {
    if (!cur.length) return;
    pieces.push({ text: cur.map((w) => w.w).join(" "), t0: cur[0].t0, t1: cur[cur.length - 1].t1 });
    cur = [];
  };
  for (const w of timed) {
    const len = [...cur, w].map((x) => x.w).join(" ").length;
    if (cur.length && (cur.length >= 3 || len > 20)) flush();
    cur.push(w);
    if (/[.!?…,:;—]$/u.test(w.w)) flush();
  }
  flush();
  // Each piece stays until the next one starts (no blinking between words).
  return pieces.map((p, i) => ({ ...p, t1: i + 1 < pieces.length ? pieces[i + 1].t0 : Math.max(p.t1, audioSec) }));
}

const assTime = (s: number) => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const sec = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
};
const assText = (t: string) => t.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\n/g, "\\N");

export function hybridAss(scenes: Array<{ text: string; audioSec: number; words?: WordTime[] }>, slots: HybridSlot[]): string {
  const lines = [
    "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${VIDEO_WIDTH}`, `PlayResY: ${VIDEO_HEIGHT}`, "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    captionStyleLine(), "",
    "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  let at = 0;
  scenes.forEach((s, i) => {
    for (const p of captionPieces(s.text, s.audioSec, s.words)) {
      const t0 = at + p.t0;
      const t1 = Math.min(at + slots[i].slotSec, at + p.t1);
      if (t1 - t0 > 0.05) lines.push(`Dialogue: 0,${assTime(t0)},${assTime(t1)},Caption,,0,0,0,,${assText(p.text.toUpperCase())}`);
    }
    at += slots[i].slotSec;
  });
  return lines.join("\n") + "\n";
}

/** Library ambience for a location, by its words; undefined when nothing fits. */
export function ambienceFor(location: string, libraryDir: string): string | undefined {
  const l = location.toLowerCase();
  const pick =
    /court|yard|mahalla|wedding|toy|tent/.test(l) ? "courtyard" :
    /street|road|bazaar|market|bus|car|city/.test(l) ? "street" :
    /office|bank|desk|shop|store/.test(l) ? "office" :
    /hospital|clinic/.test(l) ? "hospital" :
    /stadium|field/.test(l) ? "stadium" :
    /workshop|garage/.test(l) ? "workshop" :
    /home|kitchen|room|house|flat|apartment/.test(l) ? "home" : undefined;
  const file = pick && path.join(libraryDir, `ambience_${pick}.wav`);
  return file && fsSync.existsSync(file) ? file : undefined;
}

/** Library sound effects of a scene (names of files in sound/library, e.g. "tea_pour"). */
export function sfxFor(names: string[] | undefined, libraryDir: string): string[] {
  return (names ?? [])
    .map((t) => path.join(libraryDir, `${String(t).replace(/[^a-z0-9_]/gi, "")}.wav`))
    .filter((f) => fsSync.existsSync(f));
}

export interface HybridRenderScene {
  /** b-roll may be cut inside its slot; a talking shot never is (lips). */
  mode?: "talking_closeup" | "broll_motion";
  /** Room tone file of the scene's place (resolved by the pipeline); else matched by location words. */
  ambiencePath?: string;
  clipPath: string;
  clipSec: number;
  voicePath: string;
  audioSec: number;
  text: string;
  words?: WordTime[];
  badgeText?: string;
  location: string;
  sfx: string[];
}

const ffEsc = (p: string) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

/** The ffmpeg arguments of the whole episode (pure: tested without running ffmpeg). */
export function hybridFfmpegArgs(p: {
  scenes: HybridRenderScene[];
  slots: HybridSlot[];
  assPath: string;
  badgeFiles: Array<string | undefined>;
  musicPath?: string;
  libraryDir: string;
  outPath: string;
}): string[] {
  const { scenes, slots } = p;
  const total = r3(slots.reduce((n, s) => n + s.slotSec, 0));
  const inputs: string[] = [];
  const fg: string[] = [];
  let n = 0;
  const add = (file: string, loop = false) => {
    inputs.push(...(loop ? ["-stream_loop", "-1"] : []), "-i", file);
    return n++;
  };
  const W = VIDEO_WIDTH, H = VIDEO_HEIGHT;
  // Picture: each clip trimmed (or slowed ≤ 8 %) to its slot, filled to 9:16;
  // a long b-roll slot is shown as 2–3 fragments of its clip (planBrollPieces).
  const labels: string[] = [];
  scenes.forEach((s, i) => {
    const k = add(s.clipPath);
    const sl = slots[i];
    const pieces = s.mode === "talking_closeup" || !brollSplitOn() ? [] : planBrollPieces(sl, s.clipSec, s.words);
    if (pieces.length > 1) {
      fg.push(`[${k}:v]split=${pieces.length}${pieces.map((_, j) => `[s${i}_${j}]`).join("")}`);
      pieces.forEach((p, j) => {
        const fill = p.punch
          ? `scale=${Math.round(W * PUNCH_IN)}:${Math.round(H * PUNCH_IN)}:force_original_aspect_ratio=increase,crop=${W}:${H}`
          : `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;
        fg.push(`[s${i}_${j}]trim=${p.from}:${p.to},setpts=PTS-STARTPTS,${fill},fps=${EXPORT_FPS},setsar=1,trim=0:${p.dur},setpts=PTS-STARTPTS[v${i}_${j}]`);
        labels.push(`[v${i}_${j}]`);
      });
      return;
    }
    fg.push(`[${k}:v]trim=0:${sl.sourceSec},setpts=(PTS-STARTPTS)/${sl.speed},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${EXPORT_FPS},setsar=1,trim=0:${sl.slotSec},setpts=PTS-STARTPTS[v${i}]`);
    labels.push(`[v${i}]`);
  });
  fg.push(`${labels.join("")}concat=n=${labels.length}:v=1:a=0[vcat]`);
  // Badges: the scene's short text at the top of the safe zone, for its whole slot.
  const font = brandFontFile();
  const face = font ? `fontfile='${ffEsc(font)}'` : "font='DejaVu Sans'";
  let vlast = "vcat";
  let at = 0;
  scenes.forEach((_, i) => {
    const file = p.badgeFiles[i];
    if (file) {
      const out = `vb${i}`;
      const { size, border, y } = i === 0 ? hookBadgeLook(scenes[0].badgeText ?? "") : { size: 64, border: 26, y: "h*0.17" };
      fg.push(`[${vlast}]drawtext=${face}:textfile='${ffEsc(file)}':fontsize=${size}:fontcolor=white:box=1:boxcolor=0xE8452C@0.92:boxborderw=${border}:x=(w-text_w)/2:y=${y}:enable='between(t,${at.toFixed(3)},${(at + slots[i].slotSec - 0.04).toFixed(3)})'[${out}]`);
      vlast = out;
    }
    at += slots[i].slotSec;
  });
  const size = draftMode() ? `,scale=${DRAFT_SIZE.w}:${DRAFT_SIZE.h}` : "";
  fg.push(`[${vlast}]ass='${ffEsc(p.assPath)}'${captionFontsDir()}${size},format=yuv420p[vout]`);
  // Voice: the Azure lines, each padded to its slot.
  scenes.forEach((s, i) => {
    const k = add(s.voicePath);
    fg.push(`[${k}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_dur=${slots[i].slotSec},atrim=0:${slots[i].slotSec},asetpts=PTS-STARTPTS[a${i}]`);
  });
  fg.push(`${scenes.map((_, i) => `[a${i}]`).join("")}concat=n=${scenes.length}:v=0:a=1[voicecat]`);
  fg.push(`[voicecat]asplit=2[voice][key]`);
  // Bed: ambience of each place under its slots, library effects at their scene's start, music.
  const bed: string[] = [];
  at = 0;
  scenes.forEach((s, i) => {
    const amb = s.ambiencePath ?? ambienceFor(s.location, p.libraryDir);
    if (amb) {
      const k = add(amb, true);
      const ms = Math.round(at * 1000);
      fg.push(`[${k}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${slots[i].slotSec},afade=t=in:d=0.15,afade=t=out:st=${Math.max(0, slots[i].slotSec - 0.2).toFixed(3)}:d=0.2,volume=0.22,adelay=${ms}|${ms}[amb${i}]`);
      bed.push(`[amb${i}]`);
    }
    s.sfx.forEach((f, j) => {
      const k = add(f);
      // The swish crosses the cut into its scene; object sounds sit a beat after the cut, under the voice.
      const swish = /whoosh/.test(path.basename(f));
      const ms = Math.max(0, Math.round((at + (swish ? -0.25 : 0.3)) * 1000));
      fg.push(`[${k}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${swish ? 0.35 : 0.45},adelay=${ms}|${ms}[sfx${i}_${j}]`);
      bed.push(`[sfx${i}_${j}]`);
    });
    at += slots[i].slotSec;
  });
  if (p.musicPath) {
    const k = add(p.musicPath, true);
    fg.push(`[${k}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${total},afade=t=out:st=${Math.max(0, total - 1.5).toFixed(3)}:d=1.5,volume=0.18[music]`);
    bed.push("[music]");
  }
  if (bed.length) {
    fg.push(`${bed.join("")}amix=inputs=${bed.length}:normalize=0:duration=longest,atrim=0:${total}[bedraw]`);
    // The bed ducks under the voice.
    fg.push(`[bedraw][key]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=350[bed]`);
    fg.push(`[voice][bed]amix=inputs=2:normalize=0:duration=first[mix]`);
  } else {
    fg.push(`[key]anullsink`);
    fg.push(`[voice]anull[mix]`);
  }
  fg.push(`[mix]loudnorm=I=${HYBRID_LUFS}:TP=${HYBRID_TRUE_PEAK}:LRA=11,aresample=48000[aout]`);
  return [
    "-y", "-v", "error", ...inputs,
    "-filter_complex", fg.join(";"),
    "-map", "[vout]", "-map", "[aout]",
    "-c:v", "libx264", "-preset", draftMode() ? "ultrafast" : "medium", "-crf", draftMode() ? "26" : "19",
    "-pix_fmt", "yuv420p", "-r", String(EXPORT_FPS), "-fps_mode", "cfr",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
    "-t", String(total), "-movflags", "+faststart", p.outPath,
  ];
}

/** Renders RU.mp4 of a hybrid order. Throws (nothing rendered) when a clip cannot cover its line. */
/**
 * Scene 1's hook badge (0–4 s) is the bigger one: 2–4 words of intrigue that
 * must read on a phone in the first second; the size shrinks with length so it
 * stays inside the 1080 px frame.
 */
export function hookBadgeLook(text: string): { size: number; border: number; y: string } {
  const n = [...text.trim()].length;
  return { size: n <= 12 ? 96 : n <= 18 ? 80 : 68, border: 30, y: "h*0.14" };
}

export async function renderHybridEpisode(p: {
  orderDir: string;
  scenes: HybridRenderScene[];
  musicPath?: string;
  libraryDir?: string;
  outName?: string;
}): Promise<{ path: string; durationSec: number; slots: HybridSlot[] }> {
  const { slots, issues } = planHybridSlots(p.scenes.map((s) => ({ clipSec: s.clipSec, audioSec: s.audioSec })));
  if (issues.length) throw Error(issues.join(" "));
  const workDir = path.join(p.orderDir, "hybrid_render");
  await fs.mkdir(workDir, { recursive: true });
  const assPath = path.join(workDir, "captions-ru.ass");
  await fs.writeFile(assPath, hybridAss(p.scenes, slots));
  const badgeFiles = await Promise.all(p.scenes.map(async (s, i) => {
    if (!s.badgeText?.trim()) return undefined;
    const f = path.join(workDir, `badge_${i}.txt`);
    await fs.writeFile(f, s.badgeText.trim().toUpperCase());
    return f;
  }));
  const outPath = path.join(p.orderDir, p.outName ?? (draftMode() ? "video-ru-draft.mp4" : "video-ru.mp4"));
  const tmp = `${outPath}.part.mp4`;
  await run("ffmpeg", hybridFfmpegArgs({
    scenes: p.scenes, slots, assPath, badgeFiles, musicPath: p.musicPath,
    libraryDir: p.libraryDir ?? path.resolve("sound/library"), outPath: tmp,
  }), { maxBuffer: 64 * 1024 * 1024 });
  await fs.rename(tmp, outPath);
  return { path: outPath, durationSec: r3(slots.reduce((n, s) => n + s.slotSec, 0)), slots };
}
