import { ThinkingLevel, Type } from "@google/genai";
import {
  STUDIO_CAST,
  buildWriterCastCatalog,
  buildWriterDossier,
  getCharacterById,
  loadEditorialStandardFull,
} from "./cast.js";
import {
  AUDIENCE_LABELS,
  EDITORIAL_MODE_LABELS,
  resolveSpeakersForScene,
} from "./editorialRules.js";
import {
  generateText,
  normalizeSettingSheet,
  normalizeSpeechType,
} from "./geminiPipeline.js";
import {
  AMBIENCE_VOCABULARY,
  SFX_VOCABULARY,
  normalizeAmbience,
  normalizeSfxTags,
} from "./soundDesign.js";
import { DEFAULT_TONE_GUIDE, detectToneViolations, loadToneGuide } from "./tone.js";
import type {
  AudienceType,
  DurationMode,
  EditorialMode,
  SceneItem,
  ScriptCritique,
  ShotPlan,
  StoryConcept,
} from "./types.js";
import { buildDefaultShotPlan } from "./visualStyle.js";

/**
 * Writers' room. Replaces a single LOW-thinking call that had to invent the
 * hook, cast, plot, RU and UZ dialogue and shot list at once from a truncated
 * standard and bare character names. Steps:
 *   1. three different story concepts for the core message, then a choice;
 *   2. the shot-by-shot script for the chosen concept, with full character
 *      dossiers and the whole editorial standard;
 *   3. an independent critic call with explicit scores;
 *   4. at most one revision with the critic's must-fix list.
 */

export interface WritersRoomBrief {
  topic: string;
  theses: string;
  coreMessage?: string;
  facts: string[];
  durationMode: DurationMode;
  audience: AudienceType;
  editorialMode: EditorialMode;
  viewerGoal?: string;
}

export interface ScriptGenerationResult {
  titleRu: string;
  titleUz: string;
  hookRu: string;
  hookUz: string;
  openingOptions: string[];
  selectedCharacterIds: string[];
  scenes: SceneItem[];
  storyConcepts: StoryConcept[];
  chosenConceptIndex: number;
  conceptChoiceReason: string;
  scriptCritique?: ScriptCritique;
  scriptModel: string;
  ambience: string;
  inputTokens: number;
  outputTokens: number;
}

export type EpisodeFormatKind = "single" | "pilot" | "standard";

export function resolveFormat(brief: Pick<WritersRoomBrief, "durationMode" | "topic" | "theses">): {
  kind: EpisodeFormatKind;
  description: string;
} {
  const isPilot = brief.durationMode === "pilot";
  const single =
    isPilot &&
    /один\s+(короткий\s+)?план|2[–-]4\s*сек|1\s*сцен/i.test(`${brief.topic} ${brief.theses}`);
  if (single) {
    return {
      kind: "single",
      description: "ровно 1 кадр длиной 3–5 секунд с одним заметным действием.",
    };
  }
  if (isPilot) {
    return {
      kind: "pilot",
      description:
        "ровно 3 кадра по 4–5 секунд (итого 12–15 с): один узнаваемый герой (второй персонаж допустим только как реакция), одна живая локация, три связанных физических действия: завязка → действие → результат или реакция. Не больше двух реплик на весь пилот; кадр без слов — норма.",
    };
  }
  return {
    kind: "standard",
    description:
      "8–11 кадров по 3–5 секунд (итого 40–55 с). Не больше одной реплики на кадр (до 12 слов по-русски). Минимум два кадра без слов: реакция, пауза, деталь.",
  };
}

/**
 * Hard format limits per episode kind. A live run on the lite fallback model
 * returned 4 shots (16 s) for a 40–60 s episode; the writer gets this back as
 * a must-fix note instead of the owner discovering it.
 */
export const FORMAT_LIMITS: Record<EpisodeFormatKind, { minShots: number; maxShots: number; minSec: number; maxSec: number }> = {
  single: { minShots: 1, maxShots: 1, minSec: 3, maxSec: 6 },
  pilot: { minShots: 3, maxShots: 3, minSec: 10, maxSec: 16 },
  standard: { minShots: 8, maxShots: 12, minSec: 36, maxSec: 60 },
};

export function checkScriptFormat(kind: EpisodeFormatKind, scenes: SceneItem[]): string[] {
  const lim = FORMAT_LIMITS[kind];
  const seconds = scenes.reduce((acc, s) => acc + (s.targetSeconds || 0), 0);
  const issues: string[] = [];
  if (scenes.length < lim.minShots || scenes.length > lim.maxShots) {
    issues.push(
      `Формат: сейчас ${scenes.length} кадр(ов), нужно ${lim.minShots === lim.maxShots ? lim.minShots : `${lim.minShots}–${lim.maxShots}`}. ${scenes.length < lim.minShots ? "Добавь кадры, которые развивают историю (реакция второго героя, деталь, последствие поступка), а не повторы." : "Объедини лишние кадры."}`
    );
  }
  if (seconds < lim.minSec || seconds > lim.maxSec) {
    issues.push(`Формат: суммарная длительность ${seconds} с, нужно ${lim.minSec}–${lim.maxSec} с (каждый кадр 3–5 с).`);
  }
  return issues;
}

export const CRAFT_RULES = `ПРАВИЛА РЕМЕСЛА (обязательны):
- Мысль выпуска не произносит вслух ни герой, ни ведущая. Зритель приходит к ней сам по поступку героя и его цене.
- У героя есть конкретное желание прямо сейчас, препятствие (внешнее или его собственное слепое пятно из карточки) и выбор, который ему чего-то стоит: неловкость, гордость, время, деньги, отношения.
- Поворот виден без звука: предмет, жест, реакция второго персонажа.
- Запрещено: финальная мораль; «вот видишь», «важно помнить», «давайте вместе»; герой-учитель, объясняющий урок; пересказ госпрограммы словами пресс-релиза; счастливый финал без цены; герой, который сразу всё делает правильно.
- Желательно: юмор, неловкость, спор, тревога, неоднозначность, герой ошибается и сам исправляет. Острая история допустима, если в ней нет унижения и шока ради шока.
- Реплики короткие, разговорные, в манере речи героя из его карточки; у каждого свой голос. Подтекст важнее текста.
- Если тема касается льготы, реформы или госрешения: точно что изменилось, для кого, на каких условиях — только из строк «ФАКТ». Строки «НЕ ПРОВЕРЕНО» нельзя подавать как факт.
- Узбекская реплика — не перевод, а то, как сказал бы это сам герой по-узбекски: современная разговорная латиница.`;

export const FILMABILITY_RULES = `ПРАВИЛА ПОСТАНОВКИ (под возможности видеомодели):
- Один кадр = один сгенерированный клип не длиннее 5 секунд. В кадре одно физическое действие, разложенное на 2–4 фазы с таймингом (motionBeats, по-английски, например "0-1s: she re-grips the brush", "1-3s: the brush tip touches the rim and draws one blue arc", "3-5s: she turns the bowl toward him").
- Видеомодель плохо синхронизирует губы: ставь реплики за кадр, со спины, на руки, на реакцию слушателя. Крупный план говорящего лица — только если без него нельзя.
- Реквизит называй по-английски точно и с размером, как его нарисует художник: не "bowl", а "a small palm-sized white Uzbek tea bowl (piala)"; не "brush", а "a thin pointed paint brush". Руки героя заняты только тем, что нужно действию.
- Предмет и его изменение должны быть крупно видны: propStartState → propEndState. Если результат действия должен сохраниться (тот же рисунок, та же надпись), опиши его одинаково в соседних кадрах.
- Реакция второго персонажа — отдельный кадр или reactionNote (взгляд, пауза, жест до реплики).
- Одна локация на пилот, повторяемый мир: только герои из карточек, профессии неизменны.
- Звук: ambience — одно значение из списка [${AMBIENCE_VOCABULARY.join(", ")}]; sfxTags — до 3 синхронных шумов на кадр из списка [${SFX_VOCABULARY.join(", ")}], только если звук рождается видимым действием.`;

function briefBlock(brief: WritersRoomBrief): string {
  return [
    `Тема: ${brief.topic}`,
    brief.coreMessage
      ? `Мысль, ради которой делается выпуск (зритель должен прийти к ней сам): ${brief.coreMessage}`
      : "Мысль выпуска владелец не сформулировал: выведи её из темы одной фразой и держи её в concept.howViewerGetsMessage.",
    brief.theses ? `Детали и пожелания владельца: ${brief.theses}` : "",
    `Аудитория: ${AUDIENCE_LABELS[brief.audience]}`,
    `Подача: ${EDITORIAL_MODE_LABELS[brief.editorialMode]}`,
    brief.viewerGoal ? `Что зритель сможет сделать после просмотра: ${brief.viewerGoal}` : "",
    `Формат: ${resolveFormat(brief).description}`,
    `Факты и наблюдения:\n${brief.facts.map((f, i) => `${i + 1}. ${f}`).join("\n") || "—"}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildConceptPrompt(
  brief: WritersRoomBrief,
  standard: string,
  catalog: string,
  tone: string = DEFAULT_TONE_GUIDE
): string {
  return `Ты ведёшь комнату сценаристов студии «В Узбекистане всё солнечно». Задача этого шага — не сценарий, а замысел.

ЗАДАНИЕ
${briefBlock(brief)}

${tone}

${CRAFT_RULES}

Придумай 3 РАЗНЫХ замысла (разные герои или разные ходы: сценка, мини-расследование, наблюдение). Для каждого:
- logline: одна фраза «герой хочет …, но …, и тогда …»;
- heroId (точный ID из карточек), partnerId (если нужен);
- want, obstacle, choice (что герою стоит этот выбор), visibleTurn (поворот, видимый без звука);
- howViewerGetsMessage: по какому действию зритель сам поймёт мысль;
- whyNotPreachy: почему это не школьный урок и не плоская шутка, а история, которую 20-летний досмотрит и перешлёт;
- locationIdea: одна живая локация современного Узбекистана с 2–3 деталями фона.
Затем выбери лучший (chosenIndex 0–2) по критериям: мысль понятна без морали, тон современный и уважительный к зрителю, история цепляет в первые 2 секунды, герой ведёт себя по своей карточке, кадры реально снять видеомоделью. Объясни выбор в choiceReason.

КАРТОЧКИ ГЕРОЕВ
${catalog}

РЕДАКЦИОННЫЙ СТАНДАРТ (полностью)
${standard}`;
}

export function buildScriptPrompt(
  brief: WritersRoomBrief,
  concept: StoryConcept,
  standard: string,
  dossiers: string,
  critiqueNotes: string[] = [],
  tone: string = DEFAULT_TONE_GUIDE
): string {
  return `Напиши покадровый сценарий по утверждённому замыслу.

ЗАДАНИЕ
${briefBlock(brief)}

УТВЕРЖДЁННЫЙ ЗАМЫСЕЛ
${JSON.stringify(concept, null, 2)}

${critiqueNotes.length > 0 ? `ЗАМЕЧАНИЯ КРИТИКА — исправь все:\n${critiqueNotes.map((n) => `- ${n}`).join("\n")}\n` : ""}
${tone}

${CRAFT_RULES}

${FILMABILITY_RULES}

ПОЛЯ КАЖДОГО КАДРА (scenes[])
- characterId — герой кадра; visibleIds — все, кто в кадре (минимум людей).
- speechType: "on_screen" (говорит в кадре), "off_screen" (говорит за кадром), "narration" (голос ведущей: RU — MASHA, UZ — MADINA; используй редко).
- ruNarration / uzNarration — реплика или пустая строка, если кадр без слов. ruSubtitle / uzSubtitle — то же для субтитров.
- action — что делает герой (по-русски), visualDirection — крупность и композиция, emotionBefore/emotionAfter — по-русски, одним-двумя словами.
- stagingRu — подробно по-русски для владельца студии, 3–5 предложений: крупность и что в кадре; кто где стоит; что держит каждая рука; как развивается действие по секундам; реакция; что в итоге изменилось в предмете. Это то же самое, что motionBeats и handsAndProps, только понятным человеку языком — они не должны расходиться.
- soundEvent — звук по-русски; sfxTags — из словаря.
- targetSeconds — 3–5.
- shotPlan: locationId (один на выпуск), locationDescription (англ., без людей), timeOfDay, lightingDirection, patternScaleNote, isNewLocation, shotSize, observableAction (англ.), motionBeats (2–4 фазы с таймингом, англ.), reactionNote (англ., или пусто), handsAndProps (англ.: что держит каждая рука, где стоит предмет, что внутри него, где краска/инструмент — так, чтобы художник не мог понять иначе), propStartState, propEndState (англ.), cameraMotion, envMotion, recommendedWanMode ("wan_first_last", если предмет заметно меняется, иначе "wan_fast").
Также: titleRu/titleUz, hookRu/hookUz (что зритель видит и слышит в первые 2 секунды), openingOptions (3 варианта первого кадра), ambience.

КАРТОЧКИ ГЕРОЕВ ЭТОГО ВЫПУСКА
${dossiers}

РЕДАКЦИОННЫЙ СТАНДАРТ (полностью)
${standard}`;
}

export function buildScriptDigest(scenes: SceneItem[]): string {
  return scenes
    .map(
      (s, i) =>
        `Кадр ${i + 1} (${s.targetSeconds} с) [${s.characterId}; в кадре: ${s.visibleIds.join(", ")}; ${s.speechType}]
Действие: ${s.action}
Постановка: ${s.stagingRu ?? "—"}
Фазы: ${(s.shotPlan?.motionBeats ?? []).join(" | ") || "—"}
Реакция: ${s.shotPlan?.reactionNote || "—"}
Предмет: ${s.shotPlan?.propStartState ?? "—"} → ${s.shotPlan?.propEndState ?? "—"}
RU: ${s.ruNarration || "— без слов —"}
UZ: ${s.uzNarration || "— so‘zsiz —"}
Звук: ${s.soundEvent} ${s.sfxTags?.length ? `[${s.sfxTags.join(", ")}]` : ""}`
    )
    .join("\n\n");
}

export function buildCritiquePrompt(
  brief: WritersRoomBrief,
  concept: StoryConcept,
  digest: string,
  dossiers: string,
  tone: string = DEFAULT_TONE_GUIDE
): string {
  return `Ты независимый критик-редактор. Сценарий писал другой автор; твоя задача — найти, где замысел потеряется по дороге на экран.

ЗАДАНИЕ
${briefBlock(brief)}

ЗАМЫСЕЛ
${concept.logline}
Как зритель поймёт мысль: ${concept.howViewerGetsMessage}

СЦЕНАРИЙ
${digest}

КАРТОЧКИ ГЕРОЕВ
${dossiers}

${tone}

${CRAFT_RULES}

${FILMABILITY_RULES}

Оцени по шкале 1–5:
- story: есть ли желание, препятствие, выбор с ценой и развязка; цепляет ли первые 2 секунды;
- messageWithoutMoral: поймёт ли зритель мысль, если убрать последнюю реплику; нет ли нотации;
- characterTruth: ведут ли себя герои по карточкам, не перепутаны ли профессии;
- dialogue: живые ли реплики, у каждого ли свой голос, естествен ли узбекский (если не уверен — скажи, что нужен носитель);
- filmability: можно ли каждый кадр сделать клипом ≤5 с, видно ли действие и предмет, нет ли синхрона губ на крупном плане;
- facts: нет ли утверждений сверх строк «ФАКТ»;
- tone: досмотрит ли и перешлёт ли это 20-летний: нет ли лекции и оценки поступков вслух, сюсюканья, плоского юмора (кривляния, каламбуры ради каламбуров), канцелярита; звучат ли реплики как живые люди сейчас.
mustFix — конкретные правки с номером кадра (не больше 6). verdict = "revise", если любая оценка ≤ 3, иначе "approve".`;
}

const SHOT_PLAN_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    locationId: { type: Type.STRING },
    locationDescription: { type: Type.STRING },
    timeOfDay: { type: Type.STRING },
    lightingDirection: { type: Type.STRING },
    patternScaleNote: { type: Type.STRING },
    isNewLocation: { type: Type.BOOLEAN },
    shotSize: { type: Type.STRING },
    observableAction: { type: Type.STRING },
    motionBeats: { type: Type.ARRAY, items: { type: Type.STRING } },
    reactionNote: { type: Type.STRING },
    handsAndProps: { type: Type.STRING },
    propStartState: { type: Type.STRING },
    propEndState: { type: Type.STRING },
    cameraMotion: { type: Type.STRING },
    envMotion: { type: Type.STRING },
    recommendedWanMode: { type: Type.STRING },
  },
  required: ["observableAction", "motionBeats", "handsAndProps", "propStartState", "propEndState", "shotSize"],
};

const SCRIPT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    titleRu: { type: Type.STRING },
    titleUz: { type: Type.STRING },
    hookRu: { type: Type.STRING },
    hookUz: { type: Type.STRING },
    openingOptions: { type: Type.ARRAY, items: { type: Type.STRING } },
    ambience: { type: Type.STRING },
    scenes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          characterId: { type: Type.STRING },
          visibleIds: { type: Type.ARRAY, items: { type: Type.STRING } },
          speechType: { type: Type.STRING },
          settingSheet: { type: Type.STRING },
          sceneTitleRu: { type: Type.STRING },
          sceneTitleUz: { type: Type.STRING },
          visualDirection: { type: Type.STRING },
          action: { type: Type.STRING },
          emotionBefore: { type: Type.STRING },
          emotionAfter: { type: Type.STRING },
          soundEvent: { type: Type.STRING },
          stagingRu: { type: Type.STRING },
          sfxTags: { type: Type.ARRAY, items: { type: Type.STRING } },
          ruNarration: { type: Type.STRING },
          uzNarration: { type: Type.STRING },
          ruSubtitle: { type: Type.STRING },
          uzSubtitle: { type: Type.STRING },
          targetSeconds: { type: Type.NUMBER },
          shotPlan: SHOT_PLAN_SCHEMA,
        },
        required: [
          "characterId",
          "visibleIds",
          "speechType",
          "action",
          "visualDirection",
          "stagingRu",
          "soundEvent",
          "ruNarration",
          "uzNarration",
          "targetSeconds",
          "shotPlan",
        ],
      },
    },
  },
  required: ["titleRu", "titleUz", "hookRu", "hookUz", "scenes", "ambience"],
};

const CRITIQUE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    verdict: { type: Type.STRING },
    scores: {
      type: Type.OBJECT,
      properties: {
        story: { type: Type.INTEGER },
        messageWithoutMoral: { type: Type.INTEGER },
        characterTruth: { type: Type.INTEGER },
        dialogue: { type: Type.INTEGER },
        filmability: { type: Type.INTEGER },
        facts: { type: Type.INTEGER },
        tone: { type: Type.INTEGER },
      },
      required: ["story", "messageWithoutMoral", "characterTruth", "dialogue", "filmability", "facts", "tone"],
    },
    mustFix: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["verdict", "scores", "mustFix"],
};

function toCritique(c: Partial<ScriptCritique>, revised: boolean): ScriptCritique {
  const scores = {
    story: c.scores?.story ?? 3,
    messageWithoutMoral: c.scores?.messageWithoutMoral ?? 3,
    characterTruth: c.scores?.characterTruth ?? 3,
    dialogue: c.scores?.dialogue ?? 3,
    filmability: c.scores?.filmability ?? 3,
    facts: c.scores?.facts ?? 3,
    tone: c.scores?.tone ?? 3,
  };
  const anyLow = Object.values(scores).some((v) => v <= 3);
  return {
    verdict: c.verdict === "approve" && !anyLow ? "approve" : "revise",
    scores,
    mustFix: (c.mustFix ?? []).slice(0, 6),
    revised,
    checkedAt: new Date().toISOString(),
  };
}

interface RawScene {
  characterId: string;
  visibleIds?: string[];
  speechType?: string;
  settingSheet?: string;
  sceneTitleRu?: string;
  sceneTitleUz?: string;
  visualDirection?: string;
  action?: string;
  emotionBefore?: string;
  emotionAfter?: string;
  soundEvent?: string;
  stagingRu?: string;
  sfxTags?: string[];
  ruNarration?: string;
  uzNarration?: string;
  ruSubtitle?: string;
  uzSubtitle?: string;
  targetSeconds?: number;
  shotPlan?: Partial<ShotPlan>;
}

/** Converts raw model scenes into SceneItem. Silent shots keep empty lines. */
export function normalizeScenes(rawScenes: RawScene[], topic: string): SceneItem[] {
  return rawScenes.map((s, idx) => {
    const hero = getCharacterById(s.characterId);
    const speechType = normalizeSpeechType(s.speechType);
    const { speakerRuId, speakerUzId } = resolveSpeakersForScene({
      characterId: hero.id,
      speechType,
    });
    const visibleIds = Array.from(
      new Set(
        (s.visibleIds && s.visibleIds.length > 0 ? s.visibleIds : [hero.id]).map(
          (id) => getCharacterById(id).id
        )
      )
    );
    const settingSheet = normalizeSettingSheet(s.settingSheet, [hero.id, ...visibleIds], topic);
    const ruNarration = (s.ruNarration ?? "").trim();
    const uzNarration = (s.uzNarration ?? "").trim();

    const baseScene: SceneItem = {
      index: idx,
      characterId: hero.id,
      characterNameRu: hero.nameRu,
      characterNameUz: hero.nameUz,
      visibleIds,
      speakerRuId,
      speakerUzId,
      speechType,
      settingSheet,
      sceneTitleRu: s.sceneTitleRu?.trim() || `Кадр ${idx + 1}`,
      sceneTitleUz: s.sceneTitleUz?.trim() || `Kadr ${idx + 1}`,
      visualDirection: s.visualDirection ?? "",
      action: s.action || s.visualDirection || "",
      emotionBefore: s.emotionBefore || "интерес",
      emotionAfter: s.emotionAfter || "ясность",
      soundEvent: s.soundEvent || "тишина",
      stagingRu: s.stagingRu?.trim() || undefined,
      sfxTags: normalizeSfxTags(s.sfxTags),
      ruNarration,
      uzNarration,
      ruSubtitle: (s.ruSubtitle ?? ruNarration).trim(),
      uzSubtitle: (s.uzSubtitle ?? uzNarration).trim(),
      // One shot is one generated clip of at most ~5 s.
      targetSeconds: Math.max(2, Math.min(6, Math.round(s.targetSeconds || 4))),
    };

    const fallbackPlan = buildDefaultShotPlan(baseScene, topic);
    const rawPlan = s.shotPlan;
    const shotSize =
      rawPlan?.shotSize === "wide" ||
      rawPlan?.shotSize === "medium" ||
      rawPlan?.shotSize === "medium_closeup" ||
      rawPlan?.shotSize === "closeup"
        ? rawPlan.shotSize
        : fallbackPlan.shotSize;
    const motionBeats = (rawPlan?.motionBeats ?? [])
      .map((b) => String(b).trim())
      .filter(Boolean)
      .slice(0, 4);

    baseScene.shotPlan = {
      participants: visibleIds,
      locationId: rawPlan?.locationId?.trim() || fallbackPlan.locationId,
      locationDescription: rawPlan?.locationDescription?.trim() || fallbackPlan.locationDescription,
      timeOfDay: rawPlan?.timeOfDay?.trim() || fallbackPlan.timeOfDay,
      lightingDirection: rawPlan?.lightingDirection?.trim() || fallbackPlan.lightingDirection,
      patternScaleNote: rawPlan?.patternScaleNote?.trim() || fallbackPlan.patternScaleNote,
      isNewLocation:
        typeof rawPlan?.isNewLocation === "boolean" ? rawPlan.isNewLocation : fallbackPlan.isNewLocation,
      shotSize,
      observableAction: rawPlan?.observableAction?.trim() || fallbackPlan.observableAction,
      motionBeats: motionBeats.length > 0 ? motionBeats : undefined,
      reactionNote: rawPlan?.reactionNote?.trim() || undefined,
      handsAndProps: rawPlan?.handsAndProps?.trim() || undefined,
      propStartState: rawPlan?.propStartState?.trim() || fallbackPlan.propStartState,
      propEndState: rawPlan?.propEndState?.trim() || fallbackPlan.propEndState,
      cameraMotion: rawPlan?.cameraMotion?.trim() || fallbackPlan.cameraMotion,
      envMotion: rawPlan?.envMotion?.trim() || fallbackPlan.envMotion,
      recommendedWanMode:
        rawPlan?.recommendedWanMode === "wan_first_last" || rawPlan?.recommendedWanMode === "wan_fast"
          ? rawPlan.recommendedWanMode
          : fallbackPlan.recommendedWanMode,
    };
    return baseScene;
  });
}

function dossiersFor(ids: string[]): string {
  const unique = Array.from(new Set(ids.map((id) => getCharacterById(id).id)));
  return unique.map((id) => buildWriterDossier(getCharacterById(id))).join("\n\n");
}

function parseJson<T>(text: string | undefined): T {
  return JSON.parse((text ?? "{}").trim()) as T;
}

export async function generateScriptAndCast(
  brief: WritersRoomBrief
): Promise<ScriptGenerationResult> {
  const standard = await loadEditorialStandardFull();
  const tone = (await loadToneGuide()).text;
  const catalog = buildWriterCastCatalog(STUDIO_CAST);
  let inputTokens = 0;
  let outputTokens = 0;
  const track = (usage?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  }) => {
    inputTokens += usage?.promptTokenCount ?? 0;
    // Thinking tokens are billed at the output rate.
    outputTokens += (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
  };
  const deep = { thinkingLevel: ThinkingLevel.HIGH, timeoutMs: 150000, fallbackTimeoutMs: 60000 };

  // 1. Concepts
  const conceptRes = await generateText(
    {
      contents: buildConceptPrompt(brief, standard, catalog, tone),
      config: {
        systemInstruction:
          "Ты главный сценарист короткой анимации уровня лучших взрослых мультсериалов. Пишешь цепляющие, логичные, небанальные истории без морализаторства.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            concepts: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  logline: { type: Type.STRING },
                  heroId: { type: Type.STRING },
                  partnerId: { type: Type.STRING },
                  want: { type: Type.STRING },
                  obstacle: { type: Type.STRING },
                  choice: { type: Type.STRING },
                  visibleTurn: { type: Type.STRING },
                  howViewerGetsMessage: { type: Type.STRING },
                  whyNotPreachy: { type: Type.STRING },
                  locationIdea: { type: Type.STRING },
                },
                required: [
                  "logline",
                  "heroId",
                  "want",
                  "obstacle",
                  "choice",
                  "visibleTurn",
                  "howViewerGetsMessage",
                  "whyNotPreachy",
                  "locationIdea",
                ],
              },
            },
            chosenIndex: { type: Type.INTEGER },
            choiceReason: { type: Type.STRING },
          },
          required: ["concepts", "chosenIndex", "choiceReason"],
        },
      },
    },
    "concepts",
    deep
  );
  track(conceptRes.response.usageMetadata);
  const conceptParsed = parseJson<{
    concepts?: StoryConcept[];
    chosenIndex?: number;
    choiceReason?: string;
  }>(conceptRes.response.text);
  const concepts = (conceptParsed.concepts ?? []).slice(0, 3).map((c) => ({
    ...c,
    heroId: getCharacterById(c.heroId).id,
    partnerId: c.partnerId ? getCharacterById(c.partnerId).id : undefined,
  }));
  if (concepts.length === 0) {
    throw new Error("Комната сценаристов не вернула ни одного замысла.");
  }
  const chosenIndex = Math.min(
    concepts.length - 1,
    Math.max(0, conceptParsed.chosenIndex ?? 0)
  );
  const concept = concepts[chosenIndex];
  const castIds = [concept.heroId, concept.partnerId, "MASHA", "MADINA"].filter(
    (x): x is string => Boolean(x)
  );
  const dossiers = dossiersFor(castIds);

  // 2. Script
  const writeScript = async (notes: string[]) => {
    const res = await generateText(
      {
        contents: buildScriptPrompt(brief, concept, standard, dossiers, notes, tone),
        config: {
          systemInstruction:
            "Ты сценарист и режиссёр-постановщик рисованной анимации. Рассказываешь через действие, мимику, паузы и реакцию второго персонажа. Строго используешь только героев из карточек.",
          responseMimeType: "application/json",
          responseSchema: SCRIPT_SCHEMA,
        },
      },
      notes.length > 0 ? "script_revision" : "script",
      deep
    );
    track(res.response.usageMetadata);
    return res;
  };

  let scriptRes = await writeScript([]);
  let parsed = parseJson<{
    titleRu?: string;
    titleUz?: string;
    hookRu?: string;
    hookUz?: string;
    openingOptions?: string[];
    ambience?: string;
    scenes?: RawScene[];
  }>(scriptRes.response.text);
  let scenes = normalizeScenes(parsed.scenes ?? [], brief.topic);
  if (scenes.length === 0) {
    throw new Error("Сценарист не вернул ни одного кадра.");
  }

  // 3. Critic (+ at most one revision)
  let critique: ScriptCritique | undefined;
  try {
    const critRes = await generateText(
      {
        contents: buildCritiquePrompt(brief, concept, buildScriptDigest(scenes), dossiers, tone),
        config: {
          systemInstruction:
            "Ты строгий script doctor. Хвалить не нужно, нужно найти слабые места и дать конкретные правки.",
          responseMimeType: "application/json",
          responseSchema: CRITIQUE_SCHEMA,
        },
      },
      "critique",
      { thinkingLevel: ThinkingLevel.HIGH, timeoutMs: 120000, fallbackTimeoutMs: 60000 }
    );
    track(critRes.response.usageMetadata);
    critique = toCritique(parseJson<Partial<ScriptCritique>>(critRes.response.text), false);
    const formatIssues = [
      ...checkScriptFormat(resolveFormat(brief).kind, scenes),
      ...detectToneViolations(scenes),
    ];
    if (formatIssues.length > 0) {
      critique.verdict = "revise";
      critique.mustFix = [...formatIssues, ...critique.mustFix].slice(0, 8);
    }
    if (critique.verdict === "revise" && critique.mustFix.length > 0) {
      const revisedRes = await writeScript(critique.mustFix);
      const revisedParsed = parseJson<typeof parsed>(revisedRes.response.text);
      const revisedScenes = normalizeScenes(revisedParsed.scenes ?? [], brief.topic);
      if (revisedScenes.length > 0) {
        scriptRes = revisedRes;
        parsed = revisedParsed;
        scenes = revisedScenes;
        critique.revised = true;
        // The notes were applied; only problems that remain are shown below.
        critique.mustFix = [];
      }
    }
  } catch {
    // Critic is advisory: a quota error here must not lose the written script.
    critique = undefined;
  }
  // Whatever happened above, a remaining format or tone problem is shown to the owner.
  const remaining = [...checkScriptFormat(resolveFormat(brief).kind, scenes), ...detectToneViolations(scenes)];
  if (remaining.length > 0) {
    critique = critique ?? {
      verdict: "revise",
      scores: { story: 3, messageWithoutMoral: 3, characterTruth: 3, dialogue: 3, filmability: 3, facts: 3, tone: 3 },
      mustFix: [],
      revised: false,
      checkedAt: new Date().toISOString(),
    };
    critique.verdict = "revise";
    critique.mustFix = Array.from(new Set([...remaining, ...critique.mustFix])).slice(0, 8);
  }

  const usedIds = Array.from(new Set(scenes.flatMap((s) => [s.characterId, ...s.visibleIds])));
  const firstLine = scenes.find((s) => s.ruNarration)?.ruNarration;
  const firstLineUz = scenes.find((s) => s.uzNarration)?.uzNarration;

  return {
    titleRu: parsed.titleRu || brief.topic,
    titleUz: parsed.titleUz || brief.topic,
    hookRu: parsed.hookRu || firstLine || brief.topic,
    hookUz: parsed.hookUz || firstLineUz || brief.topic,
    openingOptions: (parsed.openingOptions ?? []).slice(0, 3),
    selectedCharacterIds: usedIds.length > 0 ? usedIds : ["MASHA", "MADINA"],
    scenes,
    storyConcepts: concepts,
    chosenConceptIndex: chosenIndex,
    conceptChoiceReason: conceptParsed.choiceReason ?? "",
    scriptCritique: critique,
    scriptModel: scriptRes.usedFallback ? `${scriptRes.model} (резервная модель)` : scriptRes.model,
    ambience: normalizeAmbience(parsed.ambience),
    inputTokens,
    outputTokens,
  };
}


export interface OwnerRevisionResult {
  scenes: SceneItem[];
  titleRu: string;
  titleUz: string;
  hookRu: string;
  hookUz: string;
  ambience: string;
  scriptModel: string;
  scriptCritique?: ScriptCritique;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Owner asks for changes in plain words before anything is paid for. The
 * writer gets the current script and the instruction, changes only what the
 * instruction touches, and keeps the Russian staging and the English
 * technical fields in sync. The critic re-scores the result for information.
 */
export async function reviseScriptForOwner(params: {
  brief: WritersRoomBrief;
  concept: StoryConcept;
  currentScenes: SceneItem[];
  titleRu: string;
  titleUz: string;
  hookRu: string;
  hookUz: string;
  ambience?: string;
  instruction: string;
}): Promise<OwnerRevisionResult> {
  const standard = await loadEditorialStandardFull();
  const tone = (await loadToneGuide()).text;
  const castIds = Array.from(
    new Set([
      params.concept.heroId,
      params.concept.partnerId,
      ...params.currentScenes.flatMap((s) => [s.characterId, ...s.visibleIds]),
      "MASHA",
      "MADINA",
    ].filter((x): x is string => Boolean(x)))
  );
  const dossiers = dossiersFor(castIds);
  const current = {
    titleRu: params.titleRu,
    titleUz: params.titleUz,
    hookRu: params.hookRu,
    hookUz: params.hookUz,
    ambience: params.ambience ?? "none",
    scenes: params.currentScenes.map((s) => ({
      characterId: s.characterId,
      visibleIds: s.visibleIds,
      speechType: s.speechType,
      settingSheet: s.settingSheet,
      sceneTitleRu: s.sceneTitleRu,
      sceneTitleUz: s.sceneTitleUz,
      visualDirection: s.visualDirection,
      action: s.action,
      stagingRu: s.stagingRu,
      emotionBefore: s.emotionBefore,
      emotionAfter: s.emotionAfter,
      soundEvent: s.soundEvent,
      sfxTags: s.sfxTags,
      ruNarration: s.ruNarration,
      uzNarration: s.uzNarration,
      ruSubtitle: s.ruSubtitle,
      uzSubtitle: s.uzSubtitle,
      targetSeconds: s.targetSeconds,
      shotPlan: s.shotPlan,
    })),
  };
  const prompt = `Владелец студии прочитал сценарий и просит правку. Видео ещё не создавалось.

ПРАВКА ВЛАДЕЛЬЦА
«${params.instruction}»

Правила:
- Измени только то, что затрагивает правка; всё остальное верни без изменений.
- Если меняется действие, синхронно обнови stagingRu (по-русски) и технические поля shotPlan (по-английски): motionBeats, handsAndProps, observableAction, propStartState/propEndState.
- Если меняется реплика, обнови и субтитры на том же языке; узбекская реплика — естественная разговорная, не дословный перевод.
- Сохрани формат выпуска и правила ремесла ниже. Если правка им противоречит (например, просит вставить мораль), выполни её максимально бережно и тонко.

ЗАДАНИЕ
${briefBlock(params.brief)}

ЗАМЫСЕЛ
${JSON.stringify(params.concept, null, 2)}

ТЕКУЩИЙ СЦЕНАРИЙ (JSON)
${JSON.stringify(current, null, 2)}

${tone}

${CRAFT_RULES}

${FILMABILITY_RULES}

КАРТОЧКИ ГЕРОЕВ
${dossiers}

РЕДАКЦИОННЫЙ СТАНДАРТ (полностью)
${standard}`;

  let inputTokens = 0;
  let outputTokens = 0;
  const callWriter = (extraNotes: string[]) => generateText(
    {
      contents:
        extraNotes.length > 0
          ? `${prompt}\n\nПРЕДЫДУЩИЙ ВАРИАНТ НЕ ПРОШЁЛ ПРОВЕРКУ ФОРМАТА — исправь:\n${extraNotes.map((n) => `- ${n}`).join("\n")}`
          : prompt,
      config: {
        systemInstruction:
          "Ты сценарист и режиссёр-постановщик рисованной анимации. Вносишь правки владельца точно и бережно, не ломая остальное.",
        responseMimeType: "application/json",
        responseSchema: SCRIPT_SCHEMA,
      },
    },
    "owner_revision",
    { thinkingLevel: ThinkingLevel.HIGH, timeoutMs: 150000, fallbackTimeoutMs: 60000 }
  );
  type Parsed = {
    titleRu?: string;
    titleUz?: string;
    hookRu?: string;
    hookUz?: string;
    ambience?: string;
    scenes?: RawScene[];
  };
  let res = await callWriter([]);
  inputTokens += res.response.usageMetadata?.promptTokenCount ?? 0;
  outputTokens += (res.response.usageMetadata?.candidatesTokenCount ?? 0) + (res.response.usageMetadata?.thoughtsTokenCount ?? 0);
  let parsed = parseJson<Parsed>(res.response.text);
  let scenes = normalizeScenes(parsed.scenes ?? [], params.brief.topic);
  if (scenes.length === 0) {
    throw new Error("Сценарист не вернул сценарий после правки.");
  }
  // One automatic pass if the format is broken (too few shots or seconds).
  const firstIssues = [
    ...checkScriptFormat(resolveFormat(params.brief).kind, scenes),
    ...detectToneViolations(scenes),
  ];
  if (firstIssues.length > 0) {
    try {
      const second = await callWriter(firstIssues);
      inputTokens += second.response.usageMetadata?.promptTokenCount ?? 0;
      outputTokens += (second.response.usageMetadata?.candidatesTokenCount ?? 0) + (second.response.usageMetadata?.thoughtsTokenCount ?? 0);
      const p2 = parseJson<Parsed>(second.response.text);
      const s2 = normalizeScenes(p2.scenes ?? [], params.brief.topic);
      const secondIssues = [...checkScriptFormat(resolveFormat(params.brief).kind, s2), ...detectToneViolations(s2)];
      if (s2.length > 0 && secondIssues.length < firstIssues.length) {
        res = second;
        parsed = p2;
        scenes = s2;
      }
    } catch {
      // keep the first version; the format issue is reported below
    }
  }

  let critique: ScriptCritique | undefined;
  try {
    const critRes = await generateText(
      {
        contents: buildCritiquePrompt(params.brief, params.concept, buildScriptDigest(scenes), dossiers, tone),
        config: {
          systemInstruction: "Ты строгий script doctor. Хвалить не нужно, нужно найти слабые места и дать конкретные правки.",
          responseMimeType: "application/json",
          responseSchema: CRITIQUE_SCHEMA,
        },
      },
      "critique",
      { thinkingLevel: ThinkingLevel.HIGH, timeoutMs: 120000, fallbackTimeoutMs: 60000 }
    );
    inputTokens += critRes.response.usageMetadata?.promptTokenCount ?? 0;
    outputTokens += (critRes.response.usageMetadata?.candidatesTokenCount ?? 0) + (critRes.response.usageMetadata?.thoughtsTokenCount ?? 0);
    critique = toCritique(parseJson<Partial<ScriptCritique>>(critRes.response.text), false);
  } catch {
    critique = undefined;
  }
  const formatIssues = [...checkScriptFormat(resolveFormat(params.brief).kind, scenes), ...detectToneViolations(scenes)];
  if (formatIssues.length > 0 && critique) {
    critique.verdict = "revise";
    critique.mustFix = [...formatIssues, ...critique.mustFix].slice(0, 8);
  }

  return {
    scenes,
    titleRu: parsed.titleRu || params.titleRu,
    titleUz: parsed.titleUz || params.titleUz,
    hookRu: parsed.hookRu || params.hookRu,
    hookUz: parsed.hookUz || params.hookUz,
    ambience: normalizeAmbience(parsed.ambience ?? params.ambience),
    scriptModel: res.usedFallback ? `${res.model} (резервная модель)` : res.model,
    scriptCritique: critique,
    inputTokens,
    outputTokens,
  };
}
