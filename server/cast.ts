import { packFor } from "./castPack.js";
import fsSync from "node:fs";
import { currentLook, fileReady, portrait3dPath } from "./look.js";
import fs from "node:fs/promises";
import path from "node:path";
// @ts-expect-error ESM script without .d.ts
import { verifyAssets } from "../tools/check_assets.mjs";
import type { CharacterCard, EpisodeExtra, SettingSheetId, StyleSheetAsset } from "./types.js";

interface RawCastIndex {
  version: string;
  characters: Array<{
    id: string;
    name: { ru: string; uz: string };
    kind: "lead" | "supporting" | "guest" | "background";
    card: string;
    pack?: { turnaround: string; emotions: string };
    reference: string;
  }>;
}

interface RawCharacterCardJson {
  version: string;
  id: string;
  name: { ru: string; uz: string };
  age_years: number | null;
  occupation: string;
  kind: "lead" | "supporting" | "guest" | "background";
  casting: {
    topics: string[];
    preferred_modes: string[];
    functions: string[];
    choose_when: string;
    partner?: { id: string; scene: string };
  };
  writer: {
    motivation_and_blind_spot: string;
    constructive_action: string;
    harmful_choice_and_repair: string;
  };
  animator: {
    reference: string;
    identity_and_wardrobe: string;
    appearance_en?: string;
    behavior_beats: string;
  };
  sound: {
    delivery: string;
    sync_foley: string;
    voice_name?: CharacterCard["voiceName"];
    style_en?: string;
    voice_profile: string;
    lines: {
      ordinary: { ru: string; uz: string };
      after_mistake?: { ru: string; uz: string };
    };
  };
}

const VOICE_MAP: Record<string, CharacterCard["voiceName"]> = {
  MASHA: "Zephyr",
  MADINA: "Kore",
  P01: "Zephyr",
  P02: "Puck",
  P03: "Kore",
  P04: "Puck",
  P05: "Kore",
  P06: "Charon",
  P07: "Kore",
  P08: "Fenrir",
  P09: "Kore",
  P10: "Charon",
  P11: "Zephyr",
  P12: "Puck",
};

/**
 * How each voice sounds, for the speech model (Gemini TTS reads
 * `speechMetadata.style`, documented as a short English instruction such as
 * "excited, fast-paced"). The card's delivery note is Russian prose with
 * conditions ("when embarrassed, speaks quieter") that a single line cannot
 * use; it stays for the writers. Age and sex are named because one prebuilt
 * voice serves several people (a 9-year-old girl shares Zephyr with a host).
 */
const VOICE_STYLE_EN: Record<string, string> = {
  MASHA: "bright, focused young woman; quick curious questions with a tiny pause before the last word",
  MADINA: "warm mid-range woman's voice; soft starts, calm and unhurried",
  P01: "quiet 16-year-old girl; short careful phrases, never shouts",
  P02: "lively 17-year-old boy; mid-range, speeds up when sure of himself",
  P03: "clear mid-range voice of a 21-year-old woman; precise, a little brisk",
  P04: "open ringing voice of a 23-year-old man; energetic, often starts with the verb",
  P05: "warm quiet voice of a 29-year-old woman; measured short instructions",
  P06: "soft baritone of a 35-year-old man; crisp word endings, one thought per phrase",
  P07: "full chesty voice of a 43-year-old woman; energetic start, firm ending",
  P08: "low dry voice of a 51-year-old man; few words, deadpan humour",
  P09: "warm low voice of a 68-year-old woman with a lively chuckle; natural pace, not slow",
  P10: "even, quiet, precise voice of a 70-year-old man; natural pace, no drawn-out vowels",
  P11: "clear voice of a 9-year-old girl; short playful commands, natural, not babyish",
  P12: "quick lively voice of a 10-year-old boy; fast questions, natural, not babyish",
};

/** The style line for one language: the voice, then the register. */
export function voiceStyle(voice: string, language: "ru" | "uz"): string {
  return `${voice}; everyday ${language === "ru" ? "Russian" : "Uzbek"}, as people talk, not as they read`;
}

const LOCATION_MAP: Record<string, string> = {
  MASHA: "Двор махалли (тапчан) и вечерний базар",
  MADINA: "Двор махалли (тапчан) и вечерний базар",
  P01: "Школьный двор / класс и доска объявлений",
  P02: "Технический кружок / школьная мастерская",
  P03: "Университетский коридор и стенд с афишами",
  P04: "Университетский клуб и вход во двор",
  P05: "Городское ателье пошива одежды",
  P06: "Школьная библиотека и читательский клуб",
  P07: "Небольшой магазин в махалле",
  P08: "Столярная мастерская и дверной проём",
  P09: "Двор махалли, тапчан и дом семьи",
  P10: "Улица махалли",
  P11: "Дворовая футбольная площадка",
  P12: "Двор махалли и деревянная скамья",
};

function loadCastSynchronously(): CharacterCard[] {
  const root = process.cwd();
  const indexPath = path.resolve(root, "cast/index.json");
  const indexRaw = JSON.parse(fsSync.readFileSync(indexPath, "utf8")) as RawCastIndex;

  return indexRaw.characters.map((entry) => {
    const cardPath = path.resolve(root, "cast", entry.card);
    const raw = JSON.parse(
      fsSync.readFileSync(cardPath, "utf8")
    ) as RawCharacterCardJson;

    const voiceName = VOICE_MAP[raw.id] ?? raw.sound.voice_name ?? "Puck";
    const voiceDirection = raw.sound.style_en ?? VOICE_STYLE_EN[raw.id] ?? "natural adult voice";
    const ageSuffix = raw.age_years ? ` (${raw.age_years} лет)` : "";
    return {
      id: raw.id,
      nameRu: raw.name.ru,
      nameUz: raw.name.uz,
      ageYears: raw.age_years,
      occupation: raw.occupation,
      kind: raw.kind,
      roleRu: `${raw.occupation}${ageSuffix}`,
      roleUz: raw.name.uz,
      topics: raw.casting.topics,
      preferredModes: raw.casting.preferred_modes,
      functions: raw.casting.functions,
      chooseWhen: raw.casting.choose_when,
      personality: raw.writer.motivation_and_blind_spot,
      constructiveAction: raw.writer.constructive_action,
      harmfulChoiceAndRepair: raw.writer.harmful_choice_and_repair,
      wardrobe: raw.animator.identity_and_wardrobe,
      appearanceEn: raw.animator.appearance_en,
      behaviorBeats: raw.animator.behavior_beats,
      visualLocation: LOCATION_MAP[raw.id] ?? "Современный Узбекистан",
      voiceName,
      speechStyleRu: voiceStyle(voiceDirection, "ru"),
      speechStyleUz: voiceStyle(voiceDirection, "uz"),
      sampleLineRu: raw.sound.lines.ordinary.ru,
      sampleLineUz: raw.sound.lines.ordinary.uz,
      speechDelivery: raw.sound.delivery,
      syncFoley: raw.sound.sync_foley,
      afterMistakeLineRu: raw.sound.lines.after_mistake?.ru,
      afterMistakeLineUz: raw.sound.lines.after_mistake?.uz,
      partnerId: raw.casting.partner?.id,
      partnerScene: raw.casting.partner?.scene,
      imageUrl: `/cast/${entry.reference}`,
      pack: entry.pack && {
        turnaround: `/cast/${entry.pack.turnaround}`,
        emotions: `/cast/${entry.pack.emotions}`,
      },
      diskFilename: path.basename(entry.reference),
    };
  });
}

export const STUDIO_CAST: CharacterCard[] = loadCastSynchronously();

export const STUDIO_STYLE_SHEETS: StyleSheetAsset[] = [
  {
    id: "courtyard",
    titleRu: "Двор махалли (тапчан)",
    descriptionRu:
      "Дневная сцена 9:16 с Машей и Мадиной на тапчане под виноградной лозой и глинобитным двором.",
    imageUrl: "/style/courtyard.png",
    diskPath: path.resolve(process.cwd(), "style/courtyard.png"),
  },
  {
    id: "bazaar",
    titleRu: "Вечерний базар",
    descriptionRu:
      "Вечерняя сцена 9:16 у прилавка с гранатами под тёплой лампой; подходит для историй с действием.",
    imageUrl: "/style/bazaar.png",
    diskPath: path.resolve(process.cwd(), "style/bazaar.png"),
  },
  {
    id: "leads",
    titleRu: "Ведущие канала (Маша и Мадина)",
    descriptionRu:
      "Эталонный лист ведущих: Маша (редактор русской версии) и Мадина (интервьюер узбекской версии).",
    imageUrl: "/style/leads.png",
    diskPath: path.resolve(process.cwd(), "style/leads.png"),
  },
  {
    id: "study",
    titleRu: "Учёба и кружки (P01–P04)",
    descriptionRu:
      "Школьники и студенты: Зилола, Бехруз, Нилуфар, Камол в современной икатной и повседневной одежде.",
    imageUrl: "/style/study.png",
    diskPath: path.resolve(process.cwd(), "style/study.png"),
  },
  {
    id: "work",
    titleRu: "Работа и махалля (P05–P08)",
    descriptionRu:
      "Швея Дилрабо, учитель Сардор, хозяйка магазина Муборак, столяр Рустам.",
    imageUrl: "/style/work.png",
    diskPath: path.resolve(process.cwd(), "style/work.png"),
  },
  {
    id: "family",
    titleRu: "Семья и соседи (P09–P12)",
    descriptionRu:
      "Бабушка Саодат, дедушка Анвар, школьница Малика и мальчик Азиз во дворе.",
    imageUrl: "/style/family.png",
    diskPath: path.resolve(process.cwd(), "style/family.png"),
  },
];

export const STUDIO_BACKDROP_ASSET = STUDIO_STYLE_SHEETS[0];

/**
 * Episode extras (passers-by, neighbours) registered by the orders that use
 * them. Their ids are unique per episode, so several orders can run at once.
 */
const EPISODE_EXTRAS = new Map<string, { card: CharacterCard; extra: EpisodeExtra }>();

/** Gemini TTS voices that sound female (the rest of the 30 sound male). */
export const FEMALE_VOICES = new Set([
  "Zephyr", "Kore", "Leda", "Aoede", "Callirrhoe", "Autonoe", "Despina", "Erinome", "Laomedeia", "Achernar", "Gacrux", "Pulcherrima", "Vindemiatrix", "Sulafat",
]);

/** Spare voices by gender and age, for a speaker who would otherwise sound like another one. */
const SPARE_VOICES: Record<"female" | "male", Record<"child" | "young" | "adult" | "elder", string[]>> = {
  female: { child: ["Leda", "Laomedeia", "Autonoe"], young: ["Aoede", "Despina", "Erinome", "Callirrhoe"], adult: ["Sulafat", "Achernar", "Pulcherrima"], elder: ["Gacrux", "Vindemiatrix", "Sulafat"] },
  male: { child: ["Sadachbia", "Achird", "Umbriel"], young: ["Zubenelgenubi", "Iapetus", "Enceladus"], adult: ["Orus", "Alnilam", "Algieba"], elder: ["Algenib", "Schedar", "Rasalgethi", "Sadaltager"] },
};

export function isFemaleCharacter(id: string): boolean {
  const extra = getEpisodeExtra(id);
  return extra ? extra.gender === "female" : FEMALE_VOICES.has(getCharacterById(id).voiceName);
}

/**
 * Voices of one episode in one language. The 16 heroes share five voices:
 * Malika (9), Zilola (16) and the host Masha all sounded like Zephyr;
 * Muborak, Saodat and the host Madina all like Kore. When two speakers of
 * an episode share a voice, the one with fewer lines gets a spare voice of
 * the same gender and age; hosts and the main speaker keep theirs.
 */
export function episodeVoiceMap(
  speakers: Array<{ id: string; lines: number; host?: boolean }>,
  /** Voices already given (a re-voiced shot keeps the voices of the episode). */
  fixed: Record<string, string> = {}
): Map<string, string> {
  // Hosts first, then heroes (their voice is known from other episodes; the
  // melon seller took Anvar's Charon), then by number of lines.
  const hero = (id: string) => Number(!getEpisodeExtra(id));
  const order = [...speakers].sort(
    (a, b) => Number(Boolean(b.host)) - Number(Boolean(a.host)) || hero(b.id) - hero(a.id) || b.lines - a.lines
  );
  const map = new Map<string, string>(Object.entries(fixed));
  const used = new Set<string>(map.values());
  for (const s of order) {
    if (map.has(s.id)) continue;
    const own = getCharacterById(s.id).voiceName;
    if (!used.has(own)) {
      map.set(s.id, own);
      used.add(own);
      continue;
    }
    const age = getCharacterById(s.id).ageYears ?? 35;
    const band = age < 13 ? "child" : age < 25 ? "young" : age < 55 ? "adult" : "elder";
    const pool = SPARE_VOICES[isFemaleCharacter(s.id) ? "female" : "male"];
    const spare = [...pool[band], ...Object.values(pool).flat()].find((v) => !used.has(v)) ?? own;
    map.set(s.id, spare);
    used.add(spare);
  }
  return map;
}

function extraVoiceStyle(e: Pick<EpisodeExtra, "gender" | "ageYears">): string {
  const age = e.ageYears;
  const female = e.gender === "female";
  const who = age !== undefined && age < 14 ? (female ? "girl" : "boy") : female ? "woman" : "man";
  return age ? `natural voice of a ${age}-year-old ${who}` : `natural ${who}'s voice`;
}

function extraVoice(e: Pick<EpisodeExtra, "gender" | "ageYears">): CharacterCard["voiceName"] {
  if (e.gender === "female") return e.ageYears >= 45 ? "Kore" : "Zephyr";
  return e.ageYears >= 45 ? "Charon" : e.ageYears < 18 ? "Puck" : "Fenrir";
}

export function extraToCard(e: EpisodeExtra): CharacterCard {
  return {
    id: e.id,
    nameRu: e.nameRu,
    nameUz: e.nameUz,
    ageYears: e.ageYears,
    occupation: e.roleRu,
    kind: "supporting",
    roleRu: e.roleRu,
    roleUz: e.roleRu,
    topics: [],
    preferredModes: [],
    functions: ["эпизодический персонаж"],
    chooseWhen: "",
    personality: "",
    constructiveAction: "",
    harmfulChoiceAndRepair: "",
    wardrobe: e.appearanceEn,
    behaviorBeats: "",
    visualLocation: "",
    voiceName: extraVoice(e),
    speechStyleRu: voiceStyle(extraVoiceStyle(e), "ru"),
    speechStyleUz: voiceStyle(extraVoiceStyle(e), "uz"),
    sampleLineRu: "",
    sampleLineUz: "",
    imageUrl: "",
    diskFilename: "",
  };
}

/** Makes an episode's extras known to every step (lookups, prompts, voices). */
export function registerEpisodeExtras(extras: EpisodeExtra[] | undefined): void {
  for (const e of extras ?? []) EPISODE_EXTRAS.set(e.id.toUpperCase(), { card: extraToCard(e), extra: e });
}

export function getEpisodeExtra(id: string): EpisodeExtra | undefined {
  return EPISODE_EXTRAS.get(id.trim().toUpperCase())?.extra;
}

export function isKnownCharacterId(id: string): boolean {
  const n = id.trim().toUpperCase();
  return STUDIO_CAST.some((c) => c.id.toUpperCase() === n) || EPISODE_EXTRAS.has(n);
}

export function getCharacterById(id: string): CharacterCard {
  const normalized = id.trim().toUpperCase();
  return (
    STUDIO_CAST.find((c) => c.id.toUpperCase() === normalized) ??
    EPISODE_EXTRAS.get(normalized)?.card ??
    STUDIO_CAST.find((c) => c.id === "MASHA") ??
    STUDIO_CAST[0]
  );
}

export function getCharacterImageDiskPath(id: string): string {
  const extra = getEpisodeExtra(id);
  if (extra) {
    if (!extra.portraitPath) throw new Error(`Портрет эпизодического персонажа ${extra.nameRu} ещё не нарисован.`);
    return extra.portraitPath;
  }
  const char = getCharacterById(id);
  if (currentLook() === "3d") {
    // The 3D twin of the approved portrait (look.ts). Never the 2D one in a
    // 3D order: one flat face among rendered ones pulls the frame back to 2D.
    const p3 = portrait3dPath(char.id);
    if (!fileReady(p3)) throw new Error(`3D-портрет героя ${char.nameRu} (${char.id}) ещё не сделан.`);
    return p3;
  }
  return path.resolve(process.cwd(), "cast/references", char.diskFilename);
}

/** The approved 2D portrait, whatever the order's look (source of the 3D twin). */
export function getCharacter2dPortraitPath(id: string): string {
  return path.resolve(process.cwd(), "cast/references", getCharacterById(id).diskFilename);
}

export function getStyleSheetAsset(id: SettingSheetId): StyleSheetAsset {
  return (
    STUDIO_STYLE_SHEETS.find((s) => s.id === id) ?? STUDIO_STYLE_SHEETS[0]
  );
}

export async function getAssetsVerificationStatus(): Promise<{
  verified: boolean;
  summary: { characters: number; portraits: number; styleSheets: number; mode: string } | null;
  error?: string;
}> {
  try {
    const summary = (await verifyAssets({
      root: process.cwd(),
      runtime: true,
    })) as {
      characters: number;
      portraits: number;
      styleSheets: number;
      mode: string;
    };
    return { verified: true, summary };
  } catch (err) {
    return {
      verified: false,
      summary: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Full editorial standard. The scriptwriter used to receive only the first
 * 2 400 characters (out of ~14 500), which cut off every section about story
 * construction ("До сценария", "Форма выпуска", "Сценарий и монтаж").
 * The whole file is ~5k tokens, so it is passed in full.
 */
export async function loadEditorialStandardFull(): Promise<string> {
  try {
    return await fs.readFile(
      path.resolve(process.cwd(), "editorial/standard.txt"),
      "utf8"
    );
  } catch {
    return "";
  }
}

/** @deprecated kept for callers that only need a short excerpt. */
export async function loadEditorialStandardSummary(): Promise<string> {
  return (await loadEditorialStandardFull()).slice(0, 6500);
}

/**
 * Everything the writers' room needs to know about a character: what they
 * want, how they fail and repair, how they move and sound. Before this the
 * writer saw only id, profession, topics and "choose when", so every hero
 * spoke in the same neutral voice.
 */
export function buildWriterDossier(card: CharacterCard): string {
  const pack = packFor(card.id);
  const lines = [
    `### ${card.id} · ${card.nameRu} / ${card.nameUz} — ${card.roleRu}`,
    card.chooseWhen && `Когда выбрать: ${card.chooseWhen}`,
    card.personality && `Что движет героем: ${card.personality}`,
    card.constructiveAction && `Как действует: ${card.constructiveAction}`,
    card.harmfulChoiceAndRepair && `Если возникает напряжение: ${card.harmfulChoiceAndRepair}`,
    card.speechDelivery && `Манера речи: ${card.speechDelivery}`,
    card.behaviorBeats && `Возможный жест: ${card.behaviorBeats}`,
    card.wardrobe && `Внешность: ${card.wardrobe}`,
    pack
      ? `Модельный лист: рост около ${pack.height_m.toFixed(2).replace(".", ",")} м; есть 4 ракурса (анфас, три четверти, профиль, спина) и 7 лиц (joy, sad, angry, surprised, afraid, calm, talking) — художник берёт их по словам shotPlan.`
      : "",
    card.syncFoley && `Синхронные шумы: ${card.syncFoley}`,
    card.partnerId && card.partnerScene && `Если в сцене есть ${card.partnerId}: ${card.partnerScene}`,
  ];
  return lines.filter(Boolean).join("\n");
}

/** Shared at casting time. Full acting notes are supplied for the selected cast. */
export function buildWriterCastCatalog(cards: CharacterCard[] = STUDIO_CAST): string {
  const roles = { lead: "ведущая", supporting: "постоянный герой", guest: "гость", background: "массовка" };
  const entries = cards.map((card) => [
    `### ${card.id} · ${card.nameRu} / ${card.nameUz} — ${roles[card.kind]}. ${card.roleRu}`,
    card.chooseWhen,
    card.personality,
    card.speechDelivery && `Речь: ${card.speechDelivery}`,
  ].filter(Boolean).join("\n"));
  return [`Персонажей в каталоге: ${cards.length}.`, ...entries].join("\n\n");
}
