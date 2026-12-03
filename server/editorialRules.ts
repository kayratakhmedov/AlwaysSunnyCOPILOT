import type {
  AudienceType,
  EditorialMode,
  SceneItem,
  SettingSheetId,
  SpeechType,
} from "./types.js";

export const AUDIENCE_LABELS: Record<AudienceType, string> = {
  youth: "Старшеклассники и студенты",
  adults: "Работающие взрослые",
  elders: "Родители 55+",
};

export const EDITORIAL_MODE_LABELS: Record<EditorialMode, string> = {
  auto: "Подобрать по теме",
  educational: "Познавательно",
  emotional: "Эмоционально",
  humorous: "С юмором",
  intriguing: "С интригой",
  bold: "Дерзко",
  documentary: "Документально",
};

export function resolveSpeakersForScene(params: {
  characterId: string;
  speechType: SpeechType;
}): { speakerRuId: string; speakerUzId: string } {
  if (params.speechType === "narration") {
    return { speakerRuId: "MASHA", speakerUzId: "MADINA" };
  }
  return {
    speakerRuId: params.characterId,
    speakerUzId: params.characterId,
  };
}

export function inferSettingSheetForCast(
  characterIds: string[],
  topicHint = ""
): SettingSheetId {
  const hint = topicHint.toLowerCase();
  if (hint.includes("базар") || hint.includes("рынок") || hint.includes("бозор") || hint.includes("покуп")) {
    return "bazaar";
  }
  if (hint.includes("двор") || hint.includes("махалл") || hint.includes("сосед") || hint.includes("тапчан")) {
    return "courtyard";
  }
  const hasStudy = characterIds.some((id) => ["P01", "P02", "P03", "P04"].includes(id));
  if (hasStudy || hint.includes("школ") || hint.includes("унив") || hint.includes("стипенд") || hint.includes("учёб")) {
    return "study";
  }
  const hasWork = characterIds.some((id) => ["P05", "P06", "P07", "P08"].includes(id));
  if (hasWork || hint.includes("работ") || hint.includes("мастер") || hint.includes("ателье") || hint.includes("ремесл")) {
    return "work";
  }
  const hasFamily = characterIds.some((id) => ["P09", "P10", "P11", "P12"].includes(id));
  if (hasFamily || hint.includes("семь") || hint.includes("дет") || hint.includes("дом")) {
    return "family";
  }
  return "courtyard";
}

export interface EditDiffSummary {
  changedScenes: number[];
  visualChanged: boolean;
  ruAudioChangedScenes: number[];
  uzAudioChangedScenes: number[];
  ruSubtitleChanged: boolean;
  uzSubtitleChanged: boolean;
  ruVideoNeedsRender: boolean;
  uzVideoNeedsRender: boolean;
}

export function diffScenesForPartialEdit(
  prevScenes: SceneItem[],
  nextScenes: SceneItem[],
  prevTitleRu: string,
  nextTitleRu: string,
  prevTitleUz: string,
  nextTitleUz: string
): EditDiffSummary {
  const sameLength = prevScenes.length === nextScenes.length;
  let visualChanged = !sameLength;
  let ruSubtitleChanged = prevTitleRu.trim() !== nextTitleRu.trim();
  let uzSubtitleChanged = prevTitleUz.trim() !== nextTitleUz.trim();

  const changedScenes: number[] = [];
  const ruAudioChangedScenes: number[] = [];
  const uzAudioChangedScenes: number[] = [];

  for (let i = 0; i < nextScenes.length; i++) {
    const prev = prevScenes[i];
    const next = nextScenes[i];
    if (!prev) {
      visualChanged = true;
      ruSubtitleChanged = true;
      uzSubtitleChanged = true;
      changedScenes.push(i);
      ruAudioChangedScenes.push(i);
      uzAudioChangedScenes.push(i);
      continue;
    }

    const sceneVisualDiff =
      prev.characterId !== next.characterId ||
      prev.settingSheet !== next.settingSheet ||
      prev.action !== next.action ||
      prev.visualDirection !== next.visualDirection;

    const ruVoiceDiff =
      prev.ruNarration.trim() !== next.ruNarration.trim() ||
      (prev.replyRu ?? "").trim() !== (next.replyRu ?? "").trim() ||
      prev.speakerRuId !== next.speakerRuId;
    const uzVoiceDiff =
      prev.uzNarration.trim() !== next.uzNarration.trim() ||
      (prev.replyUz ?? "").trim() !== (next.replyUz ?? "").trim() ||
      prev.speakerUzId !== next.speakerUzId;

    const ruSubDiff =
      prev.ruSubtitle.trim() !== next.ruSubtitle.trim() ||
      prev.characterNameRu !== next.characterNameRu;
    const uzSubDiff =
      prev.uzSubtitle.trim() !== next.uzSubtitle.trim() ||
      prev.characterNameUz !== next.characterNameUz;

    if (sceneVisualDiff) visualChanged = true;
    if (ruVoiceDiff) {
      ruAudioChangedScenes.push(i);
      ruSubtitleChanged = true;
    }
    if (uzVoiceDiff) {
      uzAudioChangedScenes.push(i);
      uzSubtitleChanged = true;
    }
    if (ruSubDiff) ruSubtitleChanged = true;
    if (uzSubDiff) uzSubtitleChanged = true;

    if (sceneVisualDiff || ruVoiceDiff || uzVoiceDiff || ruSubDiff || uzSubDiff) {
      changedScenes.push(i);
    }
  }

  return {
    changedScenes,
    visualChanged,
    ruAudioChangedScenes,
    uzAudioChangedScenes,
    ruSubtitleChanged,
    uzSubtitleChanged,
    ruVideoNeedsRender: visualChanged || ruAudioChangedScenes.length > 0 || ruSubtitleChanged,
    uzVideoNeedsRender: visualChanged || uzAudioChangedScenes.length > 0 || uzSubtitleChanged,
  };
}

export function wrapSubtitleLines(text: string, maxCharsPerLine = 28): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxCharsPerLine) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.join("\n");
}
