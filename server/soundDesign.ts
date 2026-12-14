import { cueInGap, speechGaps } from "./wordTiming.js";
import { execFile } from "node:child_process";
import { studioLibraryRoot } from "./libraryRoot.js";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { SceneItem } from "./types.js";
import { isBeatChange, WHIP_FRAMES, FPS } from "./editRhythm.js";

const execFileAsync = promisify(execFile);

/**
 * Sound bed of an episode: one ambience loop per location plus sync sounds
 * placed at the second of the action that makes them (sfxCues from the
 * script). Every sound lives in sound/library as <tag>.wav; a missing one is
 * generated once (ElevenLabs sound effects via WaveSpeed, ~$0.002/s) and kept,
 * never silently skipped.
 *
 * Live lesson (2026-12-01, «Первая пиала»): the library held no sync sounds at
 * all, so all nine requested sounds were dropped with a log line; the home
 * ambience was mixed at -67 dB; and the video-to-audio foley model (MMAudio)
 * filled the silence with invented speech louder than the dialogue. MMAudio is
 * therefore off by default, levels are normalised, and gaps are reported.
 */
export const AMBIENCE_VOCABULARY = [
  "workshop",
  "atelier",
  "courtyard",
  "bazaar",
  "classroom",
  "corridor",
  "library",
  "shop",
  "street",
  "home",
  "hospital",
  "stadium",
  "office",
  "chaikhana",
  "hall",
  "none",
] as const;

export const SFX_VOCABULARY = [
  "brush_stroke",
  "ceramic_set_down",
  "ceramic_tap",
  "paper_rustle",
  "page_turn",
  "pencil_write",
  "eraser",
  "fabric_slide",
  "scissors_cut",
  "tape_measure",
  "wood_saw",
  "hammer_tap",
  "door_open",
  "door_close",
  "footsteps",
  "ball_bounce",
  "plastic_bottle",
  "zipper",
  "keys",
  "phone_notification",
  "phone_typing",
  "cup_set_down",
  "tea_pour",
  "coins",
  "receipt_print",
  "bag_rustle",
  "chair_scrape",
  "laugh_short",
  "sigh",
  "stamp_paper",
  "calculator_clicks",
  "piala_clink",
  "banknotes_rustle",
  "clock_ticking",
  "keyboard_typing",
  /** Transition swish: at most two per episode, only at the main turns (owner, 2026-12-14). */
  "whoosh",
] as const;

export type AmbienceTag = (typeof AMBIENCE_VOCABULARY)[number];

/** English prompts for generating a loopable ambience once per location. */
export const AMBIENCE_PROMPTS: Record<Exclude<AmbienceTag, "none">, string> = {
  workshop:
    "Quiet craft workshop room tone in Uzbekistan: soft ventilation hum, faint street outside the window, occasional sparrows, no voices, no music",
  atelier:
    "Small tailoring atelier room tone: faint sewing machine far away, quiet street through the window, no voices, no music",
  courtyard:
    "Uzbek mahalla courtyard on a warm afternoon: sparrows, grapevine leaves rustling, distant children playing, no clear voices, no music",
  bazaar:
    "Evening bazaar in Tashkent: distant crowd murmur without words, crates moved far away, light breeze, no music",
  classroom:
    "Empty school classroom room tone: clock ticking, faint corridor sounds far away, no voices, no music",
  corridor:
    "University corridor ambience: distant footsteps, doors far away, soft reverb, no clear voices, no music",
  library:
    "Quiet library room tone: occasional page turn far away, soft air conditioning, no voices, no music",
  shop:
    "Small neighbourhood shop room tone: fridge hum, street outside the open door, no voices, no music",
  street:
    "Residential street in Tashkent: light traffic far away, birds, breeze in trees, no voices, no music",
  home:
    "Quiet family home room tone: kettle far away, birds outside, no voices, no music",
  hospital:
    "Hospital ward room tone: steady heart monitor beep, soft ventilation, distant corridor, no voices, no music",
  stadium:
    "Football stadium crowd roar from the stands, wordless, distant chants as noise, no music",
  office:
    "Quiet office room tone: air conditioning hum, papers shuffled, a keyboard far away, no voices, no music",
  chaikhana:
    "Uzbek chaikhana teahouse at midday: wordless murmur of men talking far away, porcelain bowls clinking softly, a samovar bubbling, no clear words, no music",
  hall:
    "Busy public service hall in Tashkent: wordless crowd murmur, a queue ticket beep far away, footsteps on tiles, soft air conditioning, no clear words, no music",
};
export type SfxTag = (typeof SFX_VOCABULARY)[number];

/** How each sync sound is generated once for the library (English, no voices, no music). */
export const SFX_PROMPTS: Record<SfxTag, { prompt: string; seconds: number }> = {
  brush_stroke: { prompt: "a soft paint brush stroke on a glazed ceramic surface, close up, quiet room", seconds: 1.5 },
  ceramic_set_down: { prompt: "a small porcelain tea bowl set down gently on a wooden table, one clear clink, close up", seconds: 1 },
  ceramic_tap: { prompt: "a single light tap of a fingernail on a porcelain cup", seconds: 1 },
  paper_rustle: { prompt: "a sheet of paper rustling in hands, close up", seconds: 1.5 },
  page_turn: { prompt: "one page of a book turned slowly", seconds: 1.5 },
  pencil_write: { prompt: "a pencil writing a short line on paper, close up", seconds: 2 },
  eraser: { prompt: "a rubber eraser rubbing on paper, short", seconds: 1.5 },
  fabric_slide: { prompt: "soft cotton clothes rustling and a floor cushion compressing as a person sits down", seconds: 1.5 },
  scissors_cut: { prompt: "fabric scissors making two cuts through cotton cloth", seconds: 1.5 },
  tape_measure: { prompt: "a metal tape measure blade retracting with a soft snap", seconds: 1.5 },
  wood_saw: { prompt: "a hand saw cutting a wooden plank, four strokes", seconds: 2.5 },
  hammer_tap: { prompt: "two light hammer taps on a small nail in wood", seconds: 1.5 },
  door_open: { prompt: "an interior wooden door opening with a soft creak", seconds: 2 },
  door_close: { prompt: "an interior wooden door closing softly with a latch click", seconds: 1.5 },
  footsteps: { prompt: "three soft footsteps on a carpeted wooden floor indoors", seconds: 2.5 },
  ball_bounce: { prompt: "a football bouncing three times on a dusty courtyard ground", seconds: 2 },
  plastic_bottle: { prompt: "a plastic water bottle squeezed and its cap twisted", seconds: 1.5 },
  zipper: { prompt: "a backpack zipper pulled open", seconds: 1.5 },
  keys: { prompt: "a small bunch of keys jingling briefly", seconds: 1.5 },
  phone_notification: { prompt: "one short soft smartphone notification chime", seconds: 1 },
  phone_typing: { prompt: "fingers tapping quickly on a smartphone screen", seconds: 2 },
  cup_set_down: { prompt: "a glass cup set down on a wooden table, one soft knock", seconds: 1 },
  tea_pour: { prompt: "hot tea poured from a teapot spout into a small porcelain bowl, a steady thin stream", seconds: 3 },
  coins: { prompt: "a few coins placed on a shop counter", seconds: 1.5 },
  receipt_print: { prompt: "a small receipt printer printing a short receipt", seconds: 2 },
  bag_rustle: { prompt: "a plastic shopping bag rustling as it is picked up", seconds: 1.5 },
  chair_scrape: { prompt: "a wooden chair scraped back on a wooden floor", seconds: 1.5 },
  laugh_short: { prompt: "a short soft amused breath of an adult, no words", seconds: 1 },
  sigh: { prompt: "one quiet tired sigh of an adult, no words", seconds: 1.5 },
  stamp_paper: { prompt: "a rubber office stamp pressed firmly onto a paper document on a desk, two thuds", seconds: 1.5 },
  calculator_clicks: { prompt: "quick fingers typing numbers on a desktop calculator, plastic button clicks", seconds: 2 },
  piala_clink: { prompt: "two porcelain tea bowls clinking lightly together, close up", seconds: 1 },
  banknotes_rustle: { prompt: "a stack of paper banknotes counted quickly by hand, crisp rustle", seconds: 2 },
  clock_ticking: { prompt: "a wall clock ticking steadily in a quiet room", seconds: 3 },
  keyboard_typing: { prompt: "fast typing on a computer keyboard in an office", seconds: 2 },
  whoosh: { prompt: "one short soft air swish transition, cinematic, no impact", seconds: 1 },
};

export interface SfxCue {
  tag: SfxTag;
  /** Second inside the shot when the action makes the sound. */
  atSec: number;
}

/** Words in a motion beat that tell when a tagged sound happens. */
const SFX_BEAT_HINTS: Partial<Record<SfxTag, RegExp>> = {
  tea_pour: /pour|stream|tilts? the teapot/i,
  ceramic_set_down: /set|place|put|lower|down on|onto the/i,
  cup_set_down: /set|place|put|lower|down on|onto the/i,
  ceramic_tap: /tap|clink/i,
  footsteps: /walk|step|enters|leaves|goes|crosses/i,
  fabric_slide: /sits?|sitting|stands? up|rises|kneel|cushion/i,
  door_open: /door.*open|opens? the door/i,
  door_close: /door.*clos|closes? the door/i,
  page_turn: /page/i,
  paper_rustle: /paper|sheet|note/i,
  pencil_write: /writ|pencil/i,
  zipper: /zip/i,
  tape_measure: /tape/i,
  phone_notification: /phone.*(light|buzz|ring|vibrat)/i,
};

/** Start and end second of a timed beat such as "1.5-3s: …". */
function beatSpan(beat: string): { start: number; end: number } | undefined {
  const m = beat.match(/^\s*(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)\s*s/i);
  return m ? { start: Number(m[1].replace(",", ".")), end: Number(m[2].replace(",", ".")) } : undefined;
}

/** Sounds made at the moment of contact, i.e. at the end of the beat (a bowl lowered, a person sitting down). */
const SFX_AT_BEAT_END = new Set<string>(["ceramic_set_down", "cup_set_down", "fabric_slide", "door_close", "ceramic_tap"]);

/**
 * Cues of one shot: the writer's timed cues when given; otherwise each tag is
 * placed at the beat that describes its action, or spread over the first half.
 */
export function normalizeSfxCues(
  rawCues: unknown,
  fallbackTags: unknown,
  motionBeats: string[] = []
): SfxCue[] {
  const allowed = new Set<string>(SFX_VOCABULARY);
  const clamp = (n: number) => Math.max(0, Math.min(5.5, Math.round(n * 10) / 10));
  const cues: SfxCue[] = [];
  if (Array.isArray(rawCues)) {
    for (const c of rawCues as Array<{ tag?: unknown; atSec?: unknown }>) {
      const tag = String(c?.tag ?? "").trim().toLowerCase();
      const at = Number(c?.atSec);
      if (allowed.has(tag) && Number.isFinite(at)) cues.push({ tag: tag as SfxTag, atSec: clamp(at) });
    }
  }
  if (cues.length === 0) {
    normalizeSfxTags(fallbackTags).forEach((tag, i) => {
      const hint = SFX_BEAT_HINTS[tag];
      const beat = hint ? motionBeats.find((b) => hint.test(b)) : undefined;
      const span = beat !== undefined ? beatSpan(beat) : undefined;
      const at = span ? (SFX_AT_BEAT_END.has(tag) ? Math.max(span.start, span.end - 0.3) : span.start) : undefined;
      cues.push({ tag, atSec: clamp(at ?? 0.35 + i * 1.2) });
    });
  }
  const seen = new Set<string>();
  return cues
    .filter((c) => {
      const key = `${c.tag}@${c.atSec}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4);
}

/** Loudness targets of the bed under the voice (TTS speech averages about -19 dB). */
/** Room sound of the place at -24…-28 dB (owner, Dec 2026: the bed was too quiet to feel); the voice ducks it further. */
export const AMBIENCE_TARGET_MEAN_DB = -27;
export const SFX_TARGET_PEAK_DB = -8;
/** Effects generated from the picture: one track, peaks a little under the library sounds. */
export const PICTURE_SFX_TARGET_PEAK_DB = -10;
/**
 * Background music: about 12 dB under the voices (which sit near -20 dB
 * mean) and never peaking above -16 dB; the voice mix ducks it further while
 * someone speaks.
 */
export const MUSIC_TARGET_MEAN_DB = -32;
export const MUSIC_MAX_PEAK_DB = -16;

const levelCache = new Map<string, { mean: number; peak: number }>();

/**
 * Mean and peak level of a file (ffmpeg volumedetect), cached per file
 * version: a file rewritten at the same path (a re-rendered bed, a
 * regenerated sound) is measured again.
 */
export async function measureLevels(file: string): Promise<{ mean: number; peak: number } | undefined> {
  const st = await fs.stat(file).catch(() => undefined);
  if (!st) return undefined;
  const cacheKey = `${file}:${st.size}:${st.mtimeMs}`;
  const cached = levelCache.get(cacheKey);
  if (cached) return cached;
  try {
    const { stderr } = await execFileAsync("ffmpeg", ["-hide_banner", "-i", file, "-af", "volumedetect", "-f", "null", "-"]);
    const mean = Number(stderr.match(/mean_volume:\s*(-?[\d.]+) dB/)?.[1]);
    const peak = Number(stderr.match(/max_volume:\s*(-?[\d.]+) dB/)?.[1]);
    if (!Number.isFinite(mean) || !Number.isFinite(peak)) return undefined;
    const levels = { mean, peak };
    levelCache.set(cacheKey, levels);
    return levels;
  } catch {
    return undefined;
  }
}

/** Gain in dB that brings a level to its target, bounded so a silent file is not blown up into noise. */
export function gainToTarget(level: number, target: number): number {
  return Math.round(Math.max(-24, Math.min(30, target - level)) * 10) / 10;
}

/** The studio's sound library (see studioLibraryRoot: a simulation keeps its own). */
export function soundLibraryDir(): string {
  return path.join(studioLibraryRoot(), "sound/library");
}
const EXTENSIONS = [".wav", ".mp3", ".ogg", ".flac"];

export function normalizeSfxTags(raw: unknown): SfxTag[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<string>(SFX_VOCABULARY);
  return Array.from(
    new Set(
      raw
        .map((t) => String(t).trim().toLowerCase())
        .filter((t) => allowed.has(t))
    )
  ).slice(0, 3) as SfxTag[];
}

/** Words a script or an older order uses for a place, mapped to the ambience vocabulary. */
// Checked in order: "workshop" before "shop", which it contains.
const AMBIENCE_SYNONYMS: Array<[RegExp, AmbienceTag]> = [
  [/workshop|carpent|garage|мастерск|гараж/, "workshop"],
  [/kitchen|living|house|flat|apartment|bedroom|dining|home|кухн|дом|квартир/, "home"],
  [/market|bazaar|bozor|базар|рын/, "bazaar"],
  [/yard|courtyard|mahall|hovli|двор|махал/, "courtyard"],
  [/class|school|lesson|класс|школ|урок/, "classroom"],
  [/corridor|hall|коридор/, "corridor"],
  [/library|библиот/, "library"],
  [/street|road|park|square|bus|улиц|дорог|парк/, "street"],
  [/atelier|sewing|tailor|ателье|швей/, "atelier"],
  [/shop|store|kiosk|магаз|лавк/, "shop"],
  [/hospital|clinic|ward|doctor|больниц|клиник|поликлин|врач/, "hospital"],
  [/stadium|arena|football|match|стадион|матч|футбол/, "stadium"],
  [/office|bank|bureau|desk|офис|банк|контор/, "office"],
];

/**
 * The ambience tag for a place. Exact vocabulary words pass; a longer or
 * looser name («courtyard_morning», «Bazaar evening», «kitchen») is mapped to
 * the nearest tag instead of being dropped — a dropped tag left whole places
 * silent («звучит как вакуум»).
 */
export function normalizeAmbience(raw: unknown): AmbienceTag {
  const value = String(raw ?? "").trim().toLowerCase();
  if ((AMBIENCE_VOCABULARY as readonly string[]).includes(value)) return value as AmbienceTag;
  if (!value) return "none";
  const word = value.split(/[^a-zа-яё']+/i).find((w) => (AMBIENCE_VOCABULARY as readonly string[]).includes(w) && w !== "none");
  if (word) return word as AmbienceTag;
  return AMBIENCE_SYNONYMS.find(([re]) => re.test(value))?.[1] ?? "none";
}

export async function resolveSoundFile(
  tag: string,
  libraryDir = soundLibraryDir()
): Promise<string | undefined> {
  for (const ext of EXTENSIONS) {
    const candidate = path.join(libraryDir, `${tag}${ext}`);
    try {
      const st = await fs.stat(candidate);
      if (st.size > 256) return candidate;
    } catch {
      // try next extension
    }
  }
  return undefined;
}

export interface SoundBedResult {
  path?: string;
  usedTags: string[];
  missingTags: string[];
  /** Sync sounds actually placed on the timeline. */
  cueCount?: number;
  /** Where each library cue landed on the episode timeline, seconds. */
  cues?: Array<{ tag: string; scene: number; atSec: number }>;
}

/**
 * Renders a language-independent bed (ambience loop + sync SFX) matching the
 * shared timeline. Returns no path when nothing from the library is available.
 */
export async function renderSoundBed(params: {
  orderDir: string;
  scenes: SceneItem[];
  sceneDurations: number[];
  ambience?: string;
  /**
   * Ambience of every shot (its place's): each run of shots in one place
   * gets its own loop, crossfaded at the change of place.
   */
  ambienceByShot?: string[];
  libraryDir?: string;
  /** Synchronised foley generated from the edited picture (MMAudio). */
  foleyPath?: string;
  /**
   * Effects generated from the edited picture with voices removed. When
   * present they replace the library cues: the sounds are already where the
   * action is, and a second copy at the planned second would double them.
   */
  sfxPath?: string;
  /** Background music for the whole episode. */
  musicPath?: string;
  /** File name of the bed in orderDir (a second language's cut has its own). */
  outName?: string;
  /** Extra dB per placed library cue (same order as the returned cues): the studio's fix for a cue the voice masked. */
  cueBoostDb?: number[];
}): Promise<SoundBedResult> {
  const { orderDir, scenes, sceneDurations } = params;
  const libraryDir = params.libraryDir ?? soundLibraryDir();
  const total = sceneDurations.reduce((a, b) => a + b, 0);
  const usedTags: string[] = [];
  const missingTags: string[] = [];

  const inputs: string[] = [];
  const filters: string[] = [];
  const mixLabels: string[] = [];

  // Runs of shots with the same ambience: [tag, from, to] on the timeline.
  const runs: Array<{ tag: AmbienceTag; from: number; to: number }> = [];
  if (params.ambienceByShot?.length === sceneDurations.length) {
    let t = 0;
    sceneDurations.forEach((d, i) => {
      const tag = normalizeAmbience(params.ambienceByShot![i]);
      const last = runs[runs.length - 1];
      if (last && last.tag === tag) last.to = t + d;
      else runs.push({ tag, from: t, to: t + d });
      t += d;
    });
  }
  const ambienceTag = runs.length > 1 ? "none" : runs.length === 1 ? runs[0].tag : normalizeAmbience(params.ambience);
  for (const [k, run] of (runs.length > 1 ? runs : []).entries()) {
    if (run.tag === "none") continue;
    const file = await resolveSoundFile(`ambience_${run.tag}`, libraryDir);
    if (!file) {
      missingTags.push(`ambience_${run.tag}`);
      continue;
    }
    inputs.push("-stream_loop", "-1", "-i", file);
    const idx = inputs.filter((x) => x === "-i").length - 1;
    const lv = await measureLevels(file);
    const gain = lv ? Math.min(gainToTarget(lv.mean, AMBIENCE_TARGET_MEAN_DB), -12 - lv.peak) : 0;
    const len = run.to - run.from;
    const fade = Math.min(0.5, len / 4);
    filters.push(
      `[${idx}:a]aformat=sample_rates=24000:channel_layouts=mono,atrim=0:${len.toFixed(3)},volume=${gain}dB,afade=t=in:st=0:d=${fade.toFixed(2)},afade=t=out:st=${(len - fade).toFixed(3)}:d=${fade.toFixed(2)},adelay=${Math.round(run.from * 1000)}:all=1[amb${k}]`
    );
    mixLabels.push(`[amb${k}]`);
    usedTags.push(`ambience_${run.tag}`);
  }
  if (ambienceTag !== "none") {
    const file = await resolveSoundFile(`ambience_${ambienceTag}`, libraryDir);
    if (file) {
      inputs.push("-stream_loop", "-1", "-i", file);
      const idx = inputs.filter((x) => x === "-i").length - 1;
      // The ambience is brought to an audible bed level (the generated home
      // loop sat at -51 dB and was then mixed at 16 %, i.e. inaudible).
      const lv = await measureLevels(file);
      const gain = lv ? Math.min(gainToTarget(lv.mean, AMBIENCE_TARGET_MEAN_DB), -12 - lv.peak) : 0;
      filters.push(
        `[${idx}:a]aformat=sample_rates=24000:channel_layouts=mono,atrim=0:${total.toFixed(3)},volume=${gain}dB[amb]`
      );
      mixLabels.push("[amb]");
      usedTags.push(`ambience_${ambienceTag}`);
    } else {
      missingTags.push(`ambience_${ambienceTag}`);
    }
  }

  if (params.foleyPath) {
    try {
      const st = await fs.stat(params.foleyPath);
      if (st.size > 256) {
        inputs.push("-i", params.foleyPath);
        const idx = inputs.filter((x) => x === "-i").length - 1;
        filters.push(
          `[${idx}:a]aformat=sample_rates=24000:channel_layouts=mono,atrim=0:${total.toFixed(3)},volume=0.8[foley]`
        );
        mixLabels.push("[foley]");
        usedTags.push("foley_from_picture");
      }
    } catch {
      // no foley file
    }
  }

  const usable = async (p?: string) => Boolean(p) && (await fs.stat(p!).then((st) => st.size > 256).catch(() => false));
  const pictureSfx = await usable(params.sfxPath);
  if (pictureSfx) {
    inputs.push("-i", params.sfxPath!);
    const idx = inputs.filter((x) => x === "-i").length - 1;
    const lv = await measureLevels(params.sfxPath!);
    const gain = lv ? gainToTarget(lv.peak, PICTURE_SFX_TARGET_PEAK_DB) : 0;
    filters.push(
      `[${idx}:a]aformat=sample_rates=24000:channel_layouts=mono,atrim=0:${total.toFixed(3)},volume=${gain}dB[psfx]`
    );
    mixLabels.push("[psfx]");
    usedTags.push("sfx_from_picture");
  }
  if (await usable(params.musicPath)) {
    inputs.push("-i", params.musicPath!);
    const idx = inputs.filter((x) => x === "-i").length - 1;
    const lv = await measureLevels(params.musicPath!);
    const gain = lv ? Math.min(gainToTarget(lv.mean, MUSIC_TARGET_MEAN_DB), MUSIC_MAX_PEAK_DB - lv.peak) : -18;
    const fadeOutAt = Math.max(0, total - 2);
    filters.push(
      `[${idx}:a]aformat=sample_rates=24000:channel_layouts=mono,atrim=0:${total.toFixed(3)},volume=${gain}dB,afade=t=in:st=0:d=1.5,afade=t=out:st=${fadeOutAt.toFixed(3)}:d=2[music]`
    );
    mixLabels.push("[music]");
    usedTags.push("music");
  }

  let cursor = 0;
  let cueCount = 0;
  // Sync sounds go to their own stem: the voice ducks the music and the room, never the cues.
  const sfxLabels: string[] = [];
  const placed: Array<{ tag: string; scene: number; atSec: number }> = [];
  for (let i = 0; !pictureSfx && i < scenes.length; i++) {
    const scene = scenes[i];
    const cues = normalizeSfxCues(scene.sfxCues, scene.sfxTags, scene.shotPlan?.motionBeats ?? []);
    // The clip is stretched to the slot, so the cue moves with it.
    const stretch = sceneDurations[i] / Math.max(1, scene.targetSeconds || sceneDurations[i]);
    for (const cue of cues) {
      const file = await resolveSoundFile(cue.tag, libraryDir);
      if (!file) {
        missingTags.push(cue.tag);
        continue;
      }
      inputs.push("-i", file);
      const idx = inputs.filter((x) => x === "-i").length - 1;
      // Into a pause of speech (both languages share this bed): a cue under the voice is not heard.
      // An illustrated panel is one still picture, so its sound may go to any pause of the panel;
      // a scene's sound stays within 0.4 s of its action.
      const planned = Math.min(sceneDurations[i] - 0.2, cue.atSec * stretch);
      const at = cueInGap(planned, speechGaps([scene.ruWords, scene.uzWords], sceneDurations[i], CUE_GAP_MIN_SEC), scene.editorialPanel ? Infinity : 0.4);
      placed.push({ tag: cue.tag, scene: i, atSec: Math.round((cursor + Math.max(0, at)) * 1000) / 1000 });
      const offsetMs = Math.round((cursor + Math.max(0, at)) * 1000);
      const lv = await measureLevels(file);
      const gain = (lv ? gainToTarget(lv.peak, SFX_TARGET_PEAK_DB) : 0) + (params.cueBoostDb?.[placed.length - 1] ?? 0);
      const label = `sfx${idx}`;
      filters.push(
        `[${idx}:a]aformat=sample_rates=24000:channel_layouts=mono,atrim=0:${Math.max(0.3, sceneDurations[i] - at).toFixed(3)},volume=${gain}dB,adelay=${offsetMs}:all=1[${label}]`
      );
      sfxLabels.push(`[${label}]`);
      usedTags.push(cue.tag);
      cueCount += 1;
    }
    cursor += sceneDurations[i];
  }

  const sfxOut = sfxStemPath(path.join(orderDir, params.outName ?? "sound_bed.wav"));
  await fs.rm(sfxOut, { force: true });
  // The whip between parts of the story is heard: a whoosh peaking on the cut (synthesised, $0).
  if (!pictureSfx && scenes.some((s) => s.editorialPanel)) {
    let at = 0;
    const cuts: number[] = [];
    scenes.forEach((_, i) => { if (isBeatChange(scenes, i)) cuts.push(at); at += sceneDurations[i]; });
    if (cuts.length) {
      const whoosh = await synthWhoosh(orderDir);
      for (const t of cuts) {
        inputs.push("-i", whoosh);
        const idx = inputs.filter((x) => x === "-i").length - 1;
        const start = Math.max(0, t - WHOOSH_PEAK_SEC);
        filters.push(`[${idx}:a]aformat=sample_rates=24000:channel_layouts=mono,adelay=${Math.round(start * 1000)}:all=1[wh${idx}]`);
        sfxLabels.push(`[wh${idx}]`);
        placed.push({ tag: "whoosh", scene: scenes.findIndex((_, i) => Math.abs(sceneDurations.slice(0, i).reduce((a, b) => a + b, 0) - t) < 1e-6), atSec: Math.round(start * 1000) / 1000 });
      }
      usedTags.push("whoosh");
    }
  }

  if (mixLabels.length === 0 && sfxLabels.length === 0) {
    return { usedTags, missingTags: Array.from(new Set(missingTags)), cueCount, cues: placed };
  }

  const out = path.join(orderDir, params.outName ?? "sound_bed.wav");
  const stem = (labels: string[], name: string) => labels.length
    ? `${labels.join("")}amix=inputs=${labels.length}:normalize=0:duration=longest,apad=whole_dur=${total.toFixed(3)},atrim=0:${total.toFixed(3)}[${name}]`
    : `anullsrc=r=24000:cl=mono,atrim=0:${total.toFixed(3)}[${name}]`;
  filters.push(stem(mixLabels, "bed"));
  // A raised cue may pass full scale: held under −1 dBFS instead of clipping.
  if (sfxLabels.length) filters.push(stem(sfxLabels, "sfxraw"), "[sfxraw]alimiter=limit=0.89:level=disabled[sfx]");
  await execFileAsync("ffmpeg", [
    "-y",
    "-v",
    "error",
    ...inputs,
    "-filter_complex",
    filters.join(";"),
    "-map", "[bed]", "-ar", "24000", "-ac", "1", out,
    ...(sfxLabels.length ? ["-map", "[sfx]", "-ar", "24000", "-ac", "1", sfxOut] : []),
  ]);
  return {
    path: out,
    usedTags: Array.from(new Set(usedTags)),
    missingTags: Array.from(new Set(missingTags)),
    cueCount,
    cues: placed,
  };
}

/** Sound tags an episode needs from the library (ambience + every cue). */
export function requiredSoundTags(scenes: SceneItem[], ambience: unknown): string[] {
  const tags = new Set<string>();
  for (const a of Array.isArray(ambience) ? ambience : [ambience]) {
    const amb = normalizeAmbience(a);
    if (amb !== "none") tags.add(`ambience_${amb}`);
  }
  for (const s of scenes) {
    for (const c of normalizeSfxCues(s.sfxCues, s.sfxTags, s.shotPlan?.motionBeats ?? [])) tags.add(c.tag);
  }
  return Array.from(tags);
}

/** Library tags that are not on disk yet (sync check for cost estimates). */
export function missingLibraryTagsSync(tags: string[], libraryDir = soundLibraryDir()): string[] {
  return tags.filter(
    (tag) => !EXTENSIONS.some((ext) => {
      try {
        return fsSync.statSync(path.join(libraryDir, `${tag}${ext}`)).size > 256;
      } catch {
        return false;
      }
    })
  );
}

/** The stem of sync sounds that goes with a bed file (never ducked under the voice). */
export const sfxStemPath = (bedPath: string) => bedPath.replace(/(\.wav)?$/, "_sfx.wav");

/**
 * Mixes the voice over the bed: music and room are ducked under the voice;
 * the sync sounds (the bed's _sfx stem) are not — ducking them is what made
 * a cup on the table measure +0.0 dB under speech.
 */
export async function mixVoiceOverBed(params: {
  voicePath: string;
  bedPath: string;
  outPath: string;
}): Promise<void> {
  const sfx = sfxStemPath(params.bedPath);
  const hasSfx = await fs.access(sfx).then(() => true, () => false);
  await execFileAsync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-i",
    params.voicePath,
    "-i",
    params.bedPath,
    ...(hasSfx ? ["-i", sfx] : []),
    "-filter_complex",
    "[0:a]asplit=2[voice][sc];[1:a][sc]sidechaincompress=threshold=0.05:ratio=6:attack=20:release=300[ducked];" +
      (hasSfx ? "[voice][ducked][2:a]amix=inputs=3:normalize=0:duration=first[out]" : "[voice][ducked]amix=inputs=2:normalize=0:duration=first[out]"),
    "-map",
    "[out]",
    "-ar",
    "24000",
    "-ac",
    "1",
    params.outPath,
  ]);
}

/**
 * Shortest pause of speech a sync sound may sit in. A click or a set-down
 * needs ~0.1 s; the studio cuts pauses inside a line to 0.10–0.15 s, so a
 * 0.25 s minimum found no place in a continuous line and the cue stayed
 * under the words (+3.7 dB even at +15 dB of boost).
 */
export const CUE_GAP_MIN_SEC = 0.1;

/** Where the whoosh is loudest: the middle of the whip, on the cut. */
export const WHOOSH_PEAK_SEC = (WHIP_FRAMES / FPS) * 2;

/**
 * A whoosh made from noise (no library file, no paid call): pink noise
 * swelling into the cut and dying fast after it, band-limited like air.
 * Peak at −8 dBFS, so it sits above the music and under the voice's peaks.
 */
export async function synthWhoosh(dir: string): Promise<string> {
  const out = path.join(dir, "whoosh_synth.wav");
  if (fsSync.existsSync(out)) return out;
  const up = WHOOSH_PEAK_SEC, down = 0.22;
  const tmp = `${out}.${process.pid}.tmp.wav`;
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `anoisesrc=d=${(up + down).toFixed(3)}:c=pink:a=0.9:r=24000`,
    "-af", `highpass=f=350,lowpass=f=5500,volume=20dB,afade=t=in:d=${up}:curve=qua,afade=t=out:st=${up}:d=${down}:curve=exp,alimiter=limit=0.4:level=disabled`,
    "-ac", "1", tmp]);
  await fs.rename(tmp, out);
  return out;
}
