// The series cast «В Узбекистане всегда солнечно»: three heroes, their
// pictures in assets/cast/ (PNG RGBA, straight alpha) and the slots of their
// future ElevenLabs voices. The one place that knows who is who.
import path from "node:path";
import fs from "node:fs";
import type { CastId } from "./types.js";

export interface CastMember {
  id: CastId;
  /** Name in the writer's brief and on screens. */
  nameRu: string;
  nameUz: string;
  role: string;
  /** What the picture model must keep (English, from the sheet). */
  lookEn: string;
  /** How the hero talks (for the writer). */
  voiceRu: string;
  /** Emotion key → picture file (relative to assets/cast). */
  emotions: Record<string, string>;
  /** The three acting emotions the writer chooses from (besides "neutral" and "signature"). */
  acting: string[];
  /** Pronoun-free label of the hero in English prompts. */
  labelEn: string;
  /** Env name of the ElevenLabs voice_id (set later by the owner). */
  voiceEnv: string;
}

const pics = (id: CastId, acting: string[]): Record<string, string> => ({
  neutral: `${id}/hero_chest_up.png`,
  signature: `${id}/signature_action.png`,
  turnaround: `${id}/turnaround.png`,
  ...Object.fromEntries(acting.map((e, i) => [e, `${id}/emotion_0${i + 1}_${e}.png`])),
});

export const CAST: Record<CastId, CastMember> = {
  keeper: {
    id: "keeper",
    nameRu: "Наш Кощей",
    nameUz: "Choyxonachi",
    role: "владелец закрытой чайханы в Эски-Жуве; спокойный ироничный циник с тихим авторитетом, разрушает стереотипы и ставит точку",
    lookEn: "a lean older Uzbek man with a long nose, grey goatee and grey hair, black embroidered doppi cap, plum-coloured chapan robe over a cream shirt",
    voiceRu: "говорит мало и спокойно, короткими фразами, сухая ирония, вопросы вместо ответов; на «sen» с молодыми",
    acting: ["wry", "piercing", "skeptical"],
    emotions: pics("keeper", ["wry", "piercing", "skeptical"]),
    labelEn: "the older man in the black doppi and plum chapan",
    voiceEnv: "ELEVENLABS_VOICE_KEEPER",
  },
  daughter: {
    id: "daughter",
    nameRu: "Девушка с махалли",
    nameUz: "Mahalla qizi",
    role: "молодая женщина с махалли; живой оппонент, говорит вслух страхи и бытовые штампы («что скажут соседи»)",
    lookEn: "a young Uzbek woman with a long dark braid and a coral ribbon, apricot blouse, turquoise ikat vest, light straw-yellow trousers",
    voiceRu: "быстро, эмоционально, перебивает, ссылается на соседей и родню; к keeper на «siz» и «aka»",
    acting: ["concern", "objection", "realization"],
    emotions: pics("daughter", ["concern", "objection", "realization"]),
    labelEn: "the young woman with the dark braid and turquoise ikat vest",
    voiceEnv: "ELEVENLABS_VOICE_DAUGHTER",
  },
  mechanic: {
    id: "mechanic",
    nameRu: "Трудяга с района",
    nameUz: "Usta",
    role: "парень-работяга, автомеханик с района; упрямый, гордый, верит в «сам разберусь» и в связи",
    lookEn: "a stocky young Uzbek mechanic with short straight hair and a dark doppi cap, light shirt with rolled-up sleeves, dark work trousers",
    voiceRu: "грубовато, по-пацански, с бравадой, но честно; уличные словечки дозированно; к keeper на «aka»",
    acting: ["pride", "irritation", "embarrassed"],
    emotions: pics("mechanic", ["pride", "irritation", "embarrassed"]),
    labelEn: "the stocky young mechanic in the dark doppi with rolled-up sleeves",
    voiceEnv: "ELEVENLABS_VOICE_MECHANIC",
  },
};

export const CAST_IDS = Object.keys(CAST) as CastId[];
export const isCastId = (v: unknown): v is CastId => typeof v === "string" && v in CAST;

/** Every emotion the writer may name for a hero. */
export const emotionsOf = (id: CastId): string[] => [...CAST[id].acting, "neutral", "signature"];

export function castRoot(root = process.cwd()): string {
  return path.join(root, "assets", "cast");
}

/** The picture of a hero in an emotion (unknown → neutral chest-up). */
export function castPicture(id: CastId, emotion: string, root = process.cwd()): string {
  const m = CAST[id];
  return path.join(castRoot(root), m.emotions[emotion] ?? m.emotions.neutral);
}

/** A prop the picture itself carries into the frame (the keeper's signature picture holds a piala). */
export function propOfPicture(id: CastId, emotion: string): string | undefined {
  return id === "keeper" && emotion === "signature" ? "piala" : undefined;
}

export const turnaroundOf = (id: CastId, root = process.cwd()): string => path.join(castRoot(root), CAST[id].emotions.turnaround);

/**
 * References of a start frame: the whole pack of the hero, not one default
 * picture. Talking: the speaker's emotion picture (chest-up, signature,
 * emotion_*) first, then the turnaround for the body and clothes. B-roll: each
 * visible hero's turnaround, and when the speaker is visible in an emotion of
 * their own, that picture too (the face of the scene). With nobody on screen
 * the keeper's chest-up goes in as the style reference only (the prompt says
 * not to draw him).
 */
export function frameReferences(p: { shotMode: "talking_closeup" | "broll_motion"; speaker: CastId; emotion: string; onScreen: CastId[] }, root = process.cwd()): { paths: string[]; styleOnly: boolean; roles: Array<{ id: CastId; kind: "emotion" | "turnaround" | "style" }> } {
  if (p.shotMode === "talking_closeup") return { paths: [castPicture(p.speaker, p.emotion, root), turnaroundOf(p.speaker, root)], styleOnly: false, roles: [{ id: p.speaker, kind: "emotion" }, { id: p.speaker, kind: "turnaround" }] };
  if (p.onScreen.length) {
    const heroes = p.onScreen.slice(0, 3);
    const roles: Array<{ id: CastId; kind: "emotion" | "turnaround" | "style" }> = heroes.map((id) => ({ id, kind: "turnaround" }));
    if (heroes.includes(p.speaker) && p.emotion !== "neutral") roles.push({ id: p.speaker, kind: "emotion" });
    return { paths: roles.map((r) => (r.kind === "turnaround" ? turnaroundOf(r.id, root) : castPicture(r.id, p.emotion, root))), styleOnly: false, roles };
  }
  return { paths: [castPicture("keeper", "neutral", root)], styleOnly: true, roles: [{ id: "keeper", kind: "style" }] };
}

/** Files of the registry that are missing on disk (checked before any paid picture). */
export function missingCastFiles(root = process.cwd()): string[] {
  return CAST_IDS.flatMap((id) => Object.values(CAST[id].emotions).map((f) => path.join(castRoot(root), f))).filter((f) => !fs.existsSync(f));
}

/** The hero's ElevenLabs voice_id, when the owner has set it. */
export function voiceIdOf(id: CastId, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env[CAST[id].voiceEnv]?.trim() || undefined;
}
