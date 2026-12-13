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
  /** Sprites from the sprite brief, each with its defects (tools/sprite_check.py); only clean ones are used. */
  sprites?: Record<string, string[]>;
  /** Sprites named by an alias (portrait/front/calm.png -> portrait/front/neutral.png; tools/sprite_check.py ALIASES). */
  sprite_files?: Record<string, string>;
  /** The head square measured on this hero's front portraits (median of all emotions): one box, no jump between them. */
  sprite_face_box?: Box;
};

/**
 * Fallback head square when the index has no measured one (sprite_face_box).
 * The face on a chest-up portrait sprite (1536×2048; eye line y≈640, chin
 * y≈1060, pupils centred on x≈768 — sprite brief, section 4): a square from
 * above the headwear to under the chin, as the emotion sheet's head box.
 */
export const SPRITE_FACE_BOX: Box = [318, 190, 1218, 1090];
/** The cream of the emotion sheets (tools/alpha_edge.py CREAM). */
const SHEET_CREAM = "FBF0E1";

/** A clean sprite file of the hero, or undefined (missing, or the index lists a defect). */
export function cleanSprite(id: string, rel: string, root = process.cwd()): string | undefined {
  const entry = packFor(id, root);
  // The brief's name first, then the file the index lists for it under an alias.
  const own = entry?.sprites?.[rel] ? rel : entry?.sprite_files?.[rel];
  const defects = own ? entry?.sprites?.[own] : undefined;
  if (!entry || !own || !defects || defects.length) return undefined;
  const file = path.resolve(root, "cast", path.dirname(entry.turnaround), own);
  return fsSync.existsSync(file) ? file : undefined;
}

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
 * How each hero is turned to the camera, from the text of the shot (names in
 * any language). A facing phrase belongs to the hero named closest before it
 * in the same sentence, or, when none is, the closest after it: «Anvar and
 * Aziz come up, Aziz from behind» turns only Aziz. A sentence-wide match
 * once turned all three people of a bazaar shot away from the camera.
 */
export function viewsFor(text: string | undefined, namesById: Record<string, string[]>): Record<string, PackView> {
  const out: Record<string, PackView> = {};
  if (!text) return out;
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    const low = sentence.toLowerCase();
    const mentions: Array<{ at: number; id: string }> = [];
    for (const [id, names] of Object.entries(namesById)) {
      for (const n of names) {
        if (!n) continue;
        let at = low.indexOf(n.toLowerCase());
        while (at >= 0) {
          mentions.push({ at, id });
          at = low.indexOf(n.toLowerCase(), at + 1);
        }
      }
    }
    if (!mentions.length) continue;
    for (const [view, re] of VIEW_WORDS) {
      for (const m of sentence.matchAll(new RegExp(re.source, "gi"))) {
        const at = m.index ?? 0;
        const before = mentions.filter((x) => x.at < at).sort((a, b) => b.at - a.at)[0];
        const after = mentions.filter((x) => x.at > at).sort((a, b) => a.at - b.at)[0];
        const who = (before ?? after)?.id;
        if (who && !out[who]) out[who] = view;
      }
    }
  }
  return out;
}

/** One hero's facing (front when the text does not say). */
export function viewFor(text: string | undefined, names: string[]): PackView {
  return viewsFor(text, { hero: names }).hero ?? "front";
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
  // A clean portrait sprite beats a face cut from the sheet: drop-in, no code change (sprite brief).
  // A hero drawn as sprites stays in that drawing: a missing emotion falls back to the
  // neutral (calm) sprite, not to the sheet, whose style and scale differ.
  const sprite = kind === "emotion"
    ? cleanSprite(id, `portrait/front/${key}.png`, root) ?? cleanSprite(id, "portrait/front/calm.png", root)
    : undefined;
  const spriteKey = sprite && !cleanSprite(id, `portrait/front/${key}.png`, root) ? "calm" : key;
  const box = sprite ? (entry.sprite_face_box ?? SPRITE_FACE_BOX) : kind === "view" ? entry.views[key as PackView] : entry.emotions[key as PackEmotion];
  const sheet = sprite ?? path.resolve(root, "cast", kind === "view" ? entry.turnaround : entry.emotions_sheet);
  if (!box || !fsSync.existsSync(sheet)) return undefined;
  const dest = path.join(cropDir(root), id.toUpperCase(), `${sprite ? "sprite" : kind}_${sprite ? spriteKey : key}.png`);
  try {
    const [s, d] = [fsSync.statSync(sheet), fsSync.statSync(dest)];
    if (d.mtimeMs >= s.mtimeMs && d.size > 1024) return dest;
  } catch {
    // not cut yet
  }
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const [x0, y0, x1, y1] = box;
  // A sprite's transparent background goes onto the sheet's cream: the round head
  // badge masks alpha by a circle, so transparent pixels would show black.
  const crop = `crop=${x1 - x0}:${y1 - y0}:${x0}:${y0}`;
  await run("ffmpeg", ["-y", "-loglevel", "error", "-i", sheet, ...(sprite
    ? ["-filter_complex", `color=c=0x${SHEET_CREAM}:s=${x1 - x0}x${y1 - y0}[bg];[0:v]format=rgba,${crop}[f];[bg][f]overlay=format=auto,format=rgb24`, "-frames:v", "1"]
    : ["-vf", crop]), dest]);
  return dest;
}

export type HeroReference = {
  path: string;
  characterId: string;
  /** identity: the front portrait of a hero already shown turned (same person, for the face). */
  kind: "portrait" | "view" | "face" | "identity";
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
  const fromText = viewsFor(params.stagingText, Object.fromEntries(people.map((id) => [id, params.namesOf?.(id) ?? []])));
  for (const id of people) {
    const view = params.views?.[id] ?? fromText[id] ?? "front";
    const crop = look === "2d" && view !== "front" ? await packCrop(id, "view", view, params.root) : undefined;
    out.push(crop ? { path: crop, characterId: id, kind: "view", view } : { path: params.portraitOf(id), characterId: id, kind: "portrait" });
  }
  // No expression written for the shot: the portrait's own face will do.
  if (look !== "2d") return out;
  if (params.expression?.trim()) await addFace();
  // Spare slots: the front portrait too for a hero shown half-turned — the
  // turnaround view keeps the body, the portrait keeps the face readable.
  // Seen from behind there is no face to keep, and a front portrait would
  // pull the figure round to the camera.
  for (const r of [...out]) {
    if (out.length >= slots) break;
    if (r.kind === "view" && r.view !== "back") out.push({ path: params.portraitOf(r.characterId), characterId: r.characterId, kind: "identity" });
  }
  return out;

  async function addFace() {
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
  }
}

/** The emotions a director may ask for, one line for prompts. */
export function emotionCatalogEn(): string {
  return PACK_EMOTIONS.map((e) => `${e} (${EMOTION_EN[e]})`).join("; ");
}

/** Heroes with a clean front portrait sprite: the pairs the owner can pin to an illustrated order. */
export function spriteHeroIds(root = process.cwd()): string[] {
  return Object.entries(packIndex(root))
    .filter(([, e]) => Object.entries(e.sprites ?? {}).some(([rel, defects]) => rel.startsWith("portrait/front/") && !defects.length))
    .map(([id]) => id)
    .sort();
}
