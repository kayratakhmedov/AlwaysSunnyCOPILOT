import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
// @ts-expect-error ESM script without .d.ts
import { verifyAssets } from "../tools/check_assets.mjs";
import type { CharacterCard, SettingSheetId, StyleSheetAsset } from "./types.js";

interface RawCastIndex {
  version: string;
  characters: Array<{
    id: string;
    name: { ru: string; uz: string };
    kind: "lead" | "supporting";
    card: string;
    reference: string;
  }>;
}

interface RawCharacterCardJson {
  version: string;
  id: string;
  name: { ru: string; uz: string };
  age_years: number | null;
  occupation: string;
  kind: "lead" | "supporting";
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
    behavior_beats: string;
  };
  sound: {
    delivery: string;
    sync_foley: string;
    voice_profile: string;
    lines: {
      ordinary: { ru: string; uz: string };
      after_mistake: { ru: string; uz: string };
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
  P10: "Улица махалли и автобусная остановка",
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

    const voiceName = VOICE_MAP[raw.id] ?? "Puck";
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
      behaviorBeats: raw.animator.behavior_beats,
      visualLocation: LOCATION_MAP[raw.id] ?? "Современный Узбекистан",
      voiceName,
      speechStyleRu: `Russian: ${raw.sound.delivery}`,
      speechStyleUz: `Uzbek: ${raw.sound.delivery}`,
      sampleLineRu: raw.sound.lines.ordinary.ru,
      sampleLineUz: raw.sound.lines.ordinary.uz,
      imageUrl: `/cast/${entry.reference}`,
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

export function getCharacterById(id: string): CharacterCard {
  const normalized = id.trim().toUpperCase();
  return (
    STUDIO_CAST.find((c) => c.id.toUpperCase() === normalized) ??
    STUDIO_CAST.find((c) => c.id === "MASHA") ??
    STUDIO_CAST[0]
  );
}

export function getCharacterImageDiskPath(id: string): string {
  const char = getCharacterById(id);
  return path.resolve(process.cwd(), "cast/references", char.diskFilename);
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

export async function loadEditorialStandardSummary(): Promise<string> {
  try {
    const raw = await fs.readFile(
      path.resolve(process.cwd(), "editorial/standard.txt"),
      "utf8"
    );
    return raw.slice(0, 6500);
  } catch {
    return "";
  }
}
