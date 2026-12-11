/**
 * The character packs (cast/packs/<ID>/turnaround.png and emotions.png) as
 * working references for every step of the studio.
 *
 * cast/pack_index.json (tools/cast_pack_index.py) says where each of the four
 * views and seven faces sits on the sheets, the costume colours and a height.
 * Here the studio:
 *  - picks the face for a shot's expression and the view for a hero's facing;
 *  - crops them once with ffmpeg into data/cache/cast_crops (not in git);
 *  - builds the reference list for the image model, the art director's check
 *    and the video model, within each model's image limit.
 *
 * The sheets are drawn in the 2D look. A 3D order keeps its 3D portraits only:
 * one flat face among rendered ones pulls the frame back to 2D.
 */
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export const PACK_VIEWS = ["front", "three_quarter", "side", "back"] as const;
export type PackView = (typeof PACK_VIEWS)[number];
export const PACK_EMOTIONS = ["joy", "sad", "angry", "surprised", "afraid", "calm", "talking"] as const;
export type PackEmotion = (typeof PACK_EMOTIONS)[number];

type Box = [number, number, number, number];
export type PackEntry = {
  turnaround: string;
  emotions_sheet: string;
  views: Record<PackView, Box>;
  emotions: Record<PackEmotion, Box>;
  gender: "female" | "male";
  height_m: number;
  colours: { hair: number[] | null; top: number[] | null; bottom: number[] | null };
};

/** What each face on the sheet looks like, in the words prompts use. */
export const EMOTION_EN: Record<PackEmotion, string> = {
  joy: "warm closed-mouth smile",
  sad: "sad: brows raised in the middle, mouth turned down",
  angry: "angry: brows pulled down, lips pressed",
  surprised: "surprised: brows up, eyes wide, small round open mouth",
  afraid: "afraid or worried: brows up and together, teeth clenched",
  calm: "calm, neutral, attentive",
  talking: "speaking with an open smile",
};

export const VIEW_EN: Record<PackView, string> = {
  front: "from the front",
  three_quarter: "in three-quarter view",
  side: "in profile, from the side",
  back: "from behind",
};

let cache: { root: string; data: Record<string, PackEntry> } | undefined;

export function packIndex(root = process.cwd()): Record<string, PackEntry> {
  if (cache?.root === root) return cache.data;
  let data: Record<string, PackEntry> = {};
  try {
    data = JSON.parse(fsSync.readFileSync(path.resolve(root, "cast/pack_index.json"), "utf8")).characters ?? {};
  } catch {
    data = {};
  }
  cache = { root, data };
  return data;
}

export function packFor(id: string, root = process.cwd()): PackEntry | undefined {
  return packIndex(root)[id.toUpperCase()];
}

// Order matters for ties: the stronger, more specific feeling first.
const EMOTION_WORDS: Array<[PackEmotion, RegExp]> = [
  ["surprised", /surpris|astonish|amaz|startl|wide[- ]eyed|jaw drop|удивл|изумл|ошеломл/i],
  ["afraid", /afraid|fear|scared|worr|anxious|nervous|alarm|panic|tense|uneas|испуг|страх|тревог|волну|беспоко|нерв/i],
  ["angry", /angr|annoy|irritat|furious|scowl|cross|indignan|сердит|злит|злой|раздраж|возмущ|гнев/i],
  ["sad", /\bsad|upset|disappoint|guilt|asham|downcast|hurt|sorry|грус|печал|расстро|огорч|виноват|стыд|обид/i],
  ["talking", /talk|speak|mid[- ]sentence|explain|laugh|excit|delight|cheer|говорит|объясня|смеёт|смеет|восторг|оживл/i],
  ["joy", /smil|happy|pleas|proud|relie|glad|warm|grin|joy|улыб|рад|довол|горд|облегч|тепл/i],
  ["calm", /calm|neutral|focus|concentrat|thought|attentive|serious|listen|спокой|сосредоточ|задумч|внимат|серьёз/i],
];

/** The sheet face for a shot's expression text (English or Russian). Calm when nothing matches. */
export function emotionFor(text: string | undefined): PackEmotion {
  if (!text) return "calm";
  // The writers start with the sheet's own word: "calm: brows knitted…".
  const label = text.trim().match(/^([a-z_]+)\s*:/i)?.[1]?.toLowerCase();
  if (label && (PACK_EMOTIONS as readonly string[]).includes(label)) return label as PackEmotion;
  let best: PackEmotion = "calm";
  let bestScore = 0;
  for (const [emotion, re] of EMOTION_WORDS) {
    const score = (text.match(new RegExp(re.source, "gi")) ?? []).length;
    if (score > bestScore) {
      best = emotion;
      bestScore = score;
    }
  }
  return best;
}

const VIEW_WORDS: Array<[PackView, RegExp]> = [
  ["back", /from behind|back to (the )?camera|seen from the back|walks away|спиной|со спины|сзади/i],
  ["side", /profile|side view|from the side|в профиль|сбоку/i],
  ["three_quarter", /three[- ]quarter|3\/4|half[- ]turned|turned slightly|вполоборота|в три четверти/i],
];

/**
 * How a hero is turned to the camera, from the sentences of the shot that
 * name him or her (names in any language). Front when not said.
 */
export function viewFor(text: string | undefined, names: string[]): PackView {
  if (!text) return "front";
  const sentences = text.split(/(?<=[.!?;])\s+/);
  const own = sentences.filter((s) => names.some((n) => n && s.toLowerCase().includes(n.toLowerCase())));
  for (const s of own) {
    for (const [view, re] of VIEW_WORDS) if (re.test(s)) return view;
  }
  return "front";
}

/** Blender turns the same answer into numbers: the angle between the face and the camera. */
export function viewForAngle(deg: number): PackView {
  const a = Math.abs(((deg % 360) + 540) % 360 - 180); // 0 = facing the camera, 180 = back
  if (a < 30) return "front";
  if (a < 65) return "three_quarter";
  if (a < 125) return "side";
  return "back";
}

function cropDir(root: string): string {
  return path.resolve(root, "data/cache/cast_crops");
}

/** One view or face cut from the sheet, made once and reused. Undefined when the hero has no pack. */
export async function packCrop(
  id: string,
  kind: "view" | "emotion",
  key: PackView | PackEmotion,
  root = process.cwd()
): Promise<string | undefined> {
  const entry = packFor(id, root);
  if (!entry) return undefined;
  const box = kind === "view" ? entry.views[key as PackView] : entry.emotions[key as PackEmotion];
  const sheet = path.resolve(root, "cast", kind === "view" ? entry.turnaround : entry.emotions_sheet);
  if (!box || !fsSync.existsSync(sheet)) return undefined;
  const dest = path.join(cropDir(root), id.toUpperCase(), `${kind}_${key}.png`);
  try {
    const [s, d] = [fsSync.statSync(sheet), fsSync.statSync(dest)];
    if (d.mtimeMs >= s.mtimeMs && d.size > 1024) return dest;
  } catch {
    // not cut yet
  }
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const [x0, y0, x1, y1] = box;
  await run("ffmpeg", ["-y", "-loglevel", "error", "-i", sheet, "-vf", `crop=${x1 - x0}:${y1 - y0}:${x0}:${y0}`, dest]);
  return dest;
}

export type HeroReference = {
  path: string;
  characterId: string;
  kind: "portrait" | "view" | "face";
  view?: PackView;
  emotion?: PackEmotion;
};

/**
 * The reference images for the people of one frame, within `slots` images.
 *
 * Every person keeps one identity image: the approved portrait, or — when the
 * shot turns them away from the camera — the same person from the turnaround
 * in that view. With spare slots the main hero gets the face of the shot's
 * expression, then the others do. In a 3D order only the portraits are used.
 */
export async function heroReferences(params: {
  ids: string[];
  mainId: string;
  slots: number;
  portraitOf: (id: string) => string;
  look: "2d" | "3d";
  expression?: string;
  /** Text of the shot that may say how someone is turned (action, staging). */
  stagingText?: string;
  namesOf?: (id: string) => string[];
  /** Views known exactly (from the Blender blockout), by hero id. */
  views?: Record<string, PackView>;
  root?: string;
}): Promise<HeroReference[]> {
  const { ids, slots, look } = params;
  const people = ids.slice(0, Math.max(0, slots));
  const out: HeroReference[] = [];
  for (const id of people) {
    const view = params.views?.[id] ?? viewFor(params.stagingText, params.namesOf?.(id) ?? []);
    const crop = look === "2d" && view !== "front" ? await packCrop(id, "view", view, params.root) : undefined;
    out.push(crop ? { path: crop, characterId: id, kind: "view", view } : { path: params.portraitOf(id), characterId: id, kind: "portrait" });
  }
  // No expression written for the shot: the portrait's own face will do.
  if (look !== "2d" || !params.expression?.trim()) return out;
  const emotion = emotionFor(params.expression);
  const order = [params.mainId, ...people.filter((id) => id !== params.mainId)];
  for (const id of order) {
    if (out.length >= slots) break;
    if (!people.includes(id)) continue;
    // A face from behind shows nothing: skip it.
    if (out.find((r) => r.characterId === id)?.view === "back") continue;
    const face = await packCrop(id, "emotion", emotion, params.root);
    if (face) out.push({ path: face, characterId: id, kind: "face", emotion });
    // Only the main hero's expression is written in the shot plan.
    break;
  }
  return out;
}

/** The emotions a director may ask for, one line for prompts. */
export function emotionCatalogEn(): string {
  return PACK_EMOTIONS.map((e) => `${e} (${EMOTION_EN[e]})`).join("; ");
}
