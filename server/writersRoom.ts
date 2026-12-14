import { writersRoomFull } from "./studioMode.js";
import {
  STUDIO_CAST,
  buildWriterCastCatalog,
  buildWriterDossier,
  getCharacterById,
  isKnownCharacterId,
  loadEditorialStandardFull,
  getEpisodeExtra,
  registerEpisodeExtras,
} from "./cast.js";
import { ANCHOR_VOCABULARY } from "./previs.js";
import { loadDefectLessons } from "./defectJournal.js";
import {
  AUDIENCE_LABELS,
  EDITORIAL_MODE_LABELS,
  resolveSpeakersForScene,
} from "./editorialRules.js";
import { SETTING_SHEET_IDS, normalizeSettingSheet, normalizeSpeechType } from "./geminiPipeline.js";
import {
  ZERO_USAGE,
  addUsage,
  js,
  modelLabel,
  runThinkingJson,
  type ThinkingUsage,
} from "./llm.js";
import {
  AMBIENCE_VOCABULARY,
  SFX_VOCABULARY,
  normalizeAmbience,
  normalizeSfxCues,
  normalizeSfxTags,
} from "./soundDesign.js";
import { DEFAULT_TONE_GUIDE, LIVE_SPEECH_RULES, detectToneViolations, loadToneGuide } from "./tone.js";
export { LIVE_SPEECH_RULES };
import type {
  AudienceType,
  DurationMode,
  EditorialMode,
  EpisodeExtra,
  SceneItem,
  SceneMap,
  ScriptCritique,
  ShotPlan,
  StoryConcept,
  StoryPitch,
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
 * All four calls share one cached "studio bible" (full editorial standard,
 * the casting catalog, tone guide, craft and filmability rules), so the large
 * context is paid for once per episode.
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
  /**
   * Shortest and longest clip the video model makes. With a long range
   * (Pruna: 5–15 s) an episode is fewer, longer shots: fewer junctions, and
   * inside one clip the model itself keeps people and objects in place.
   */
  clipRange?: [number, number];
  /** Suffix that makes the ids of this episode's extras unique (the order id). */
  extrasNamespace?: string;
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
  sceneMap: SceneMap;
  sceneMaps: SceneMap[];
  extras: EpisodeExtra[];
  /** The critic approved and no automatic check is left after the rounds. */
  converged: boolean;
  inputTokens: number;
  outputTokens: number;
  usage: ThinkingUsage;
}

export type EpisodeFormatKind = "single" | "pilot" | "standard";

/** True when the video model makes clips longer than 5 s (shots follow their content). */
export function hasLongShots(brief: Pick<WritersRoomBrief, "clipRange">): boolean {
  return (brief.clipRange?.[1] ?? 5) >= 10;
}

export function resolveFormat(brief: Pick<WritersRoomBrief, "durationMode" | "topic" | "theses" | "clipRange">): {
  kind: EpisodeFormatKind;
  description: string;
} {
  const isPilot = brief.durationMode === "pilot";
  if (hasLongShots(brief)) {
    const single =
      isPilot && /один\s+(короткий\s+)?план|2[–-]4\s*сек|1\s*сцен/i.test(`${brief.topic} ${brief.theses}`);
    if (single) return { kind: "single", description: "ровно 1 кадр длиной 5–10 секунд с одним заметным действием." };
    if (isPilot) {
      return {
        kind: "pilot",
        description:
          "2–3 кадра, итого 15–20 с. Длина каждого кадра — столько, сколько нужно его действию и реплике (5–12 с). Один узнаваемый герой (второй — реакция), одна живая локация, завязка → действие → результат или реакция, 2–3 реплики, которые двигают историю.",
      };
    }
    return {
      kind: "standard",
      description:
        "5–8 кадров, итого 40–60 с. Длина кадра — столько, сколько нужно его действию и реплике: обычно 6–10 с, не меньше 5 и не больше 12. Длинный кадр лучше двух коротких: внутри одного клипа модель сама удерживает людей и предметы, а каждая склейка — риск скачка. В кадре реплика героя (до 12 слов по-русски) и, если нужно, короткий ответ второго героя (до 6 слов); вместе — до 14 слов и в длину кадра. Реплика, которая двигает историю, хотя бы в каждом втором кадре; кадр без слов (реакция, пауза) допустим, но не больше двух немых кадров подряд.",
    };
  }
  const single =
    isPilot &&
    /один\s+(короткий\s+)?план|2[–-]4\s*сек|1\s*сцен/i.test(`${brief.topic} ${brief.theses}`);
  if (single) {
    return {
      kind: "single",
      description: "ровно 1 кадр длиной 5 секунд с одним заметным действием.",
    };
  }
  if (isPilot) {
    return {
      kind: "pilot",
      description:
        "ровно 3 кадра по 5 секунд (итого 15 с; 5 с — длина одного клипа видеомодели): один узнаваемый герой (второй персонаж допустим только как реакция), одна живая локация, три связанных физических действия: завязка → действие → результат или реакция. 2–3 короткие реплики, которые двигают историю; кадр без слов допустим, но не больше двух немых кадров подряд.",
    };
  }
  return {
    kind: "standard",
    description:
      "8–11 кадров по 5 секунд (итого 40–55 с; 5 с — длина одного клипа видеомодели). Не больше одной реплики на кадр (до 12 слов по-русски); реплика, которая двигает историю, хотя бы в каждом втором кадре; кадр без слов (реакция, пауза) допустим, но не больше двух подряд.",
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

/** Limits with long shots (video models of 5–15 s). */
export const LONG_SHOT_FORMAT_LIMITS: Record<EpisodeFormatKind, { minShots: number; maxShots: number; minSec: number; maxSec: number }> = {
  single: { minShots: 1, maxShots: 1, minSec: 5, maxSec: 10 },
  pilot: { minShots: 2, maxShots: 3, minSec: 14, maxSec: 22 },
  standard: { minShots: 5, maxShots: 8, minSec: 38, maxSec: 62 },
};

/** The longest a shot may be with this brief (the model's longest clip, but never above 12 s). */
export function maxShotSeconds(brief: Pick<WritersRoomBrief, "clipRange">): number {
  return hasLongShots(brief) ? Math.min(12, brief.clipRange?.[1] ?? 12) : 6;
}

/**
 * Dialogue carries the story: «Первая пиала» had four lines in 50 s («Сейчас.»,
 * «Остынет.») and nobody understood the idea. Lines of three words or more
 * count; long silent runs are flagged.
 */
export function checkDialogueDensity(kind: EpisodeFormatKind, scenes: SceneItem[]): string[] {
  const issues: string[] = [];
  const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
  const substantive =
    scenes.filter((s) => words(s.ruNarration || "") >= 3).length + scenes.filter((s) => words(s.replyRu || "") >= 3).length;
  const need = kind === "single" ? 1 : kind === "pilot" ? 2 : Math.ceil(scenes.length / 2);
  if (substantive < need) {
    issues.push(
      `Диалог: реплик, которые двигают историю (от трёх слов), ${substantive}, нужно не меньше ${need}. Зритель должен понять историю и по словам.`
    );
  }
  // «Папа и платье» (simulation): 15 s of words in 38 s, every line followed
  // by 4 s of nothing. Words should sound at least 40% of the time.
  const total = scenes.reduce((a, s) => a + (s.targetSeconds || 5), 0);
  const spoken = scenes.reduce((a, s) => a + (words(s.ruNarration || "") + words(s.replyRu || "")) / 2.6, 0);
  if (kind === "standard" && total > 0 && spoken / total < 0.4) {
    issues.push(
      `Диалог: слова звучат ${Math.round(spoken)} с из ${Math.round(total)} с (${Math.round((spoken / total) * 100)}%), нужно не меньше 40%. Добавь ответы в тех же кадрах (reply) или сократи кадры, где после реплики ничего не происходит.`
    );
  }
  let run = 0;
  for (let i = 0; i < scenes.length; i++) {
    run = scenes[i].ruNarration?.trim() ? 0 : run + 1;
    if (run === 3) {
      issues.push(`Диалог: кадры ${i - 1}–${i + 1} идут без слов; больше двух немых кадров подряд нельзя.`);
    }
  }
  return issues;
}

const UNFILMABLE: Array<{ en: RegExp; ru: RegExp; why: string }> = [
  { en: /\b(eat|eats|eating|bite|bites|biting|chew|chews|chewing)\b/i, ru: /((?<![а-яё])ест(?![а-яё])|кусает|откусыва|жу[её]т)/i, why: "еду и укусы модель рисует неестественно (кусок «пирожком»)" },
  { en: /\b(tears? (off|a|the)|tearing|rips?|ripping|ties|tying|laces?|knots?)\b/i, ru: /(рв[её]т\b|отрывает\s+(кусок|угол|край)|завязыва|шнурк)/i, why: "мелкую работу пальцами модель путает" },
  { en: /\b(writes|writing|scribbles?|types|typing)\b|text on|screen (shows|reads)|reads the (note|screen)/i, ru: /(пишет|печата|надпис|на экране)/i, why: "текст и мелкое письмо не читаются и искажаются" },
  { en: /\b(hand|arm|person|someone)\b[^.;]{0,40}\b(enters?|appears?|comes?)\b[^.;]{0,20}\b(frame|edge)\b/i, ru: /(входит в кадр|появляется в кадре|рука[^.]{0,30}из-за края)/i, why: "человек или рука, входящие из-за края, появляются из ниоткуда" },
  // «Щёлк», plan 3: the throw of a top failed every take in 2D and 3D alike.
  { en: /\b(throws?|throwing|threw|tosses|tossing|flicks? (it|the)|hurls?|flings?|catch(es|ing)?|kicks?|kicking|jumps?|jumping)\b/i, ru: /(броса|бросок|кида|швыря|подбрасыва|ловит|поймал|пинает|прыга)/i, why: "быстрый бросок, ловлю или прыжок видеомодель не показывает ни в одном стиле; снимай склейкой: замах в одном плане, в следующем предмет уже летит, катится или крутится" },
  { en: /\b(steam(?!\s*iron)|smoke)\b/i, ru: /((?<![а-яё])пар(?![а-яё])|(?<![а-яё])дым)/i, why: "пар и дым модель отрывает от источника и пускает облаками" },
];

/** Actions the current video models render badly (from the failures of past episodes). */
export function detectUnfilmableActions(scenes: SceneItem[]): string[] {
  const issues: string[] = [];
  scenes.forEach((s, i) => {
    const en = [s.shotPlan?.observableAction, ...(s.shotPlan?.motionBeats ?? []), s.shotPlan?.handsAndProps].join(" ");
    const ru = [s.action, s.stagingRu].join(" ");
    for (const rule of UNFILMABLE) {
      const m = en.match(rule.en) ?? ru.match(rule.ru);
      if (m) issues.push(`Кадр ${i + 1}: «${m[0].trim()}» — ${rule.why}; замени действием из списка надёжных.`);
    }
    if ((s.visibleIds ?? []).length > 4) {
      issues.push(`Кадр ${i + 1}: в кадре ${(s.visibleIds ?? []).length} человек — больше четырёх модель не удерживает.`);
    }
  });
  return Array.from(new Set(issues)).slice(0, 8);
}

/**
 * Cuts and timing: a change of place needs a bridge (cutReason
 * scene_change), and every line must fit into its shot with a breath and
 * the last second held.
 */
export function checkCutsAndTiming(scenes: SceneItem[]): string[] {
  const issues: string[] = [];
  const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
  scenes.forEach((s, i) => {
    const prev = scenes[i - 1];
    if (prev && prev.shotPlan?.locationId && s.shotPlan?.locationId && prev.shotPlan.locationId !== s.shotPlan.locationId && s.cutReason !== "scene_change") {
      issues.push(`Кадр ${i + 1}: смена места (${prev.shotPlan.locationId} → ${s.shotPlan.locationId}) без мостика — нужен cutReason "scene_change" и видимый переход (герои выходят в дверь в конце кадра ${i}, входят в начале кадра ${i + 1}).`);
    }
    const n = words(s.ruNarration || "") + words(s.replyRu || "");
    // Russian speech ~2.6 words per second, plus a breath and the held last
    // second (and a short pause before an answer), after the action that
    // comes before the line.
    const lead = n > 0 ? s.lineAtSec ?? 0 : 0;
    const need = n > 0 ? lead + n / 2.6 + 1.5 + (s.replyRu ? 0.4 : 0) : 0;
    if (need > (s.targetSeconds || 5) + 0.01) {
      issues.push(
        `Кадр ${i + 1}: ${s.replyRu ? "реплика с ответом" : "реплика"} из ${n} слов${lead ? ` с ${lead} с` : ""} не помещается в ${s.targetSeconds} с — удлини кадр до ${Math.ceil(need)} с${lead ? ", начни реплику раньше" : ""} или сократи.`
      );
    }
  });
  return issues;
}

/** Head noun of an English prop phrase: "a small white teapot on the tray" → "teapot". */
export function propHead(phrase: string): string {
  const first = phrase.toLowerCase().split(/[,;(]|\b(?:on|in|at|near|with|of|under|beside|next|by|from|to|inside|behind|between)\b/)[0];
  const word = (first.match(/[a-z]+/g) ?? []).pop() ?? "";
  // Plural to singular: "dishes" → "dish", "pialas" → "piala", "candies" → "candy", "glass" stays.
  if (/[^aeiou]ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(ss|sh|ch|x)es$/.test(word)) return word.slice(0, -2);
  if (/[^s]s$/.test(word)) return word.slice(0, -1);
  return word;
}

/**
 * Loose objects that a frame model draws as soon as a shot mentions them.
 * When the action names one that the place and the shot never declared
 * («the dress on an ironing board»), it appears from nowhere in that shot
 * and is gone in the next: one redraw or one paid clip.
 */
const LOOSE_OBJECTS = new Set([
  "cup", "piala", "teapot", "kettle", "samovar", "plate", "bowl", "dish", "saucer", "spoon", "fork", "knife", "ladle", "pot", "pan",
  "tray", "glass", "bottle", "jar", "jug", "bread", "flatbread", "non", "apple", "melon", "watermelon", "grape", "fruit", "cake", "sweet",
  "bag", "box", "basket", "parcel", "gift", "book", "notebook", "paper", "letter", "envelope", "document", "folder", "pen", "pencil",
  "phone", "smartphone", "laptop", "tablet", "remote", "iron", "board", "hanger", "umbrella", "key", "wallet", "money", "banknote",
  "coin", "ticket", "card", "flower", "bouquet", "vase", "toy", "ball", "doll", "broom", "bucket", "rag", "towel", "blanket", "pillow",
  "brush", "jar", "candle", "lamp", "clock", "mirror", "suitcase", "backpack", "guitar", "dutar", "doira", "newspaper", "magazine",
]);

/** Loose objects named in a shot's English action fields that neither the shot nor its place declared. */
export function undeclaredObjects(scene: SceneItem, map: SceneMap | undefined): string[] {
  const plan = scene.shotPlan;
  if (!plan) return [];
  const text = [plan.observableAction, ...(plan.motionBeats ?? []), plan.handsAndProps, plan.propStartState, plan.propEndState]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const declared = new Set(
    [...(plan.propsInFrame ?? []), ...(map?.keyProps ?? []), map?.roomLayout ?? "", plan.locationDescription ?? ""]
      .join(" ")
      .toLowerCase()
      .match(/[a-z]+/g)
      ?.map((w) => propHead(w)) ?? []
  );
  // Extras' own things (the seller's cart) are declared with them.
  for (const id of scene.visibleIds ?? []) {
    for (const w of (getEpisodeExtra(id)?.appearanceEn.toLowerCase().match(/[a-z]+/g) ?? [])) declared.add(propHead(w));
  }
  const found = new Map<string, string>();
  const words = text.match(/[a-z]+/g) ?? [];
  words.forEach((word, k) => {
    const head = propHead(word);
    if (!LOOSE_OBJECTS.has(head) || declared.has(head) || found.has(head)) return;
    // "ironing board", not "board": the word before it when it is not an article or a preposition.
    const before = words[k - 1] ?? "";
    const plain =
      before.length < 3 ||
      /^(the|on|in|of|with|his|her|their|its|and|to|from|at|by|into|onto|over|under|edge|side|holds?|takes?|puts?|picks?|lifts?|(hold|putt|tak|lift|rais|plac|pick|sett|show|us|open|clos|hand|giv|look)ing)$/.test(before);
    found.set(head, before && !plain ? `${before} ${word}` : word);
  });
  return [...found.values()];
}

/**
 * Every noun a prop phrase can be called by: "a stack of flatbread on the
 * counter" is a stack and flatbread (it was only "stack", so "flatbread" in
 * the shot was reported as foreign and the writer chased a phantom).
 */
export function propHeads(phrase: string): string[] {
  const heads = [propHead(phrase)];
  const after = phrase.toLowerCase().split(/\bof\b/)[1];
  if (after) heads.push(propHead(after));
  return heads.filter(Boolean);
}

/**
 * Props discipline: each place has at most five key props; a shot shows at
 * most four, all of them key props of its place; what the hands hold is on
 * the shot's list; the action names no object the place does not have.
 */
export function checkPropsDiscipline(scenes: SceneItem[], maps: SceneMap[]): string[] {
  const issues: string[] = [];
  for (const m of maps) {
    if (m.keyProps.length > 5) issues.push(`Реквизит: у места ${m.locationId ?? ""} ${m.keyProps.length} ключевых предметов — оставь 2–4, остальное убери.`);
  }
  // Props seen earlier in the episode: a hero may carry them to the next place
  // (the flatbread from the shop to the street) — in hand, not lying around.
  const seenBefore = new Set<string>();
  scenes.forEach((s, i) => {
    const list = s.shotPlan?.propsInFrame;
    if (!list) return;
    const map = maps.find((m) => m.locationId === s.shotPlan?.locationId) ?? maps[0];
    const keyHeads = new Set((map?.keyProps ?? []).flatMap(propHeads));
    // Furniture of the room (the counter, the bench) is part of the place, not a loose prop.
    const roomWords = new Set((`${map?.roomLayout ?? ""} ${s.shotPlan?.locationDescription ?? ""}`.toLowerCase().match(/[a-z]+/g) ?? []).map(propHead));
    const hands = (s.shotPlan?.handsAndProps ?? "").toLowerCase();
    const carried = (h: string) => seenBefore.has(h) && new RegExp(`\\b${h}(e?s)?\\b`).test(hands);
    if (list.length > 4) issues.push(`Кадр ${i + 1}: в кадре ${list.length} предметов — не больше четырёх.`);
    const foreign = list.filter(
      (p) => keyHeads.size > 0 && !propHeads(p).some((h) => keyHeads.has(h) || roomWords.has(h) || carried(h))
    );
    for (const p of [...list, ...(map?.keyProps ?? [])]) for (const h of propHeads(p)) seenBefore.add(h);
    if (foreign.length) issues.push(`Кадр ${i + 1}: «${foreign.join("», «")}» нет среди ключевых предметов места — добавь в keyProps или убери из кадра.`);
    const listed = new Set(list.map(propHead));
    const held = [...keyHeads].filter((h) => h && new RegExp(`\\b${h}(e?s)?\\b`, "i").test(s.shotPlan?.handsAndProps ?? "") && !listed.has(h));
    if (held.length) issues.push(`Кадр ${i + 1}: руки держат «${held.join("», «")}», но в propsInFrame этого нет — допиши.`);
    const stray = undeclaredObjects(s, map);
    if (stray.length) {
      issues.push(
        `Кадр ${i + 1}: в действии есть «${stray.join("», «")}», но этого нет ни в propsInFrame, ни в карте места — предмет появится из ниоткуда и пропадёт в следующем кадре. Добавь в keyProps места и в propsInFrame или убери из действия.`
      );
    }
  });
  return issues;
}

/**
 * Words against picture: «Вечером об этом знала вся махалля» was voiced
 * over a sunny shot. The time a line names must be the shot's time of day.
 */
export function checkTimeOfDayWords(scenes: SceneItem[]): string[] {
  const issues: string[] = [];
  const said: Array<[RegExp, RegExp, string]> = [
    // \b does not see Cyrillic letters: explicit look-arounds.
    [/(?<![а-яё])(вечер|стемнел|ноч[ьиюн]|закат)/i, /evening|night|dusk|sunset|twilight|lamp/i, "вечер/ночь"],
    [/(?<![а-яё])(утро|утром|утра|рассвет)(?![а-яё])/i, /morning|dawn|sunrise/i, "утро"],
  ];
  // The host's voice-over tells the picture; in a dialogue only a greeting
  // names the present time («Приходи вечером» said by day is fine).
  const greeting = /(добр(ый|ое) (вечер|утро)|спокойной ночи)[^.!?]*/gi;
  scenes.forEach((s, i) => {
    const dialogue = `${s.ruNarration ?? ""} ${s.replyRu ?? ""}`;
    const text = s.speechType === "narration" ? s.ruNarration ?? "" : (dialogue.match(greeting) ?? []).join(" ");
    const tod = `${s.shotPlan?.timeOfDay ?? ""} ${s.shotPlan?.lightingDirection ?? ""}`;
    if (!s.shotPlan || !text.trim()) return;
    for (const [words, light, name] of said) {
      if (words.test(text) && !light.test(tod)) {
        issues.push(
          `Кадр ${i + 1}: в реплике «${name}», а кадр снят как «${s.shotPlan.timeOfDay || "день"}» — зритель видит одно, слышит другое. Поставь timeOfDay и свет под реплику или убери время из текста.`
        );
        break;
      }
    }
  });
  return issues;
}

const CLAIM_STOP = new Set(["и", "в", "во", "на", "из", "с", "со", "к", "по", "за", "о", "об", "от", "до", "не", "что", "как", "это", "его", "её", "он", "она", "они", "а", "но", "же", "ли", "бы"]);
const claimWords = (t: string) =>
  t.toLowerCase().replace(/ё/g, "е").split(/[^a-zа-я0-9ʻ']+/i).filter((w) => w.length > 2 && !CLAIM_STOP.has(w)).map((w) => w.slice(0, 6));

/**
 * A line that says what the fact desk marked НЕ ПРОВЕРЕНО is a factual error
 * on screen: «Первый — из Узбекистана» went into a script although the desk
 * had flagged «первый чемпион мира из Узбекистана» (Kasimdzhanov held a FIDE
 * title in 2004). The quoted wording of each unverified line is compared with
 * every spoken line by word stems.
 */
export function checkUnverifiedClaims(scenes: SceneItem[], facts: string[] = []): string[] {
  const claims = facts
    .filter((f) => /^НЕ ПРОВЕРЕНО/i.test(f.trim()))
    .flatMap((f) => [...f.matchAll(/«([^»]{6,120})»/g)].map((m) => m[1]));
  const issues: string[] = [];
  for (const claim of claims) {
    const cw = new Set(claimWords(claim));
    if (cw.size < 2) continue;
    scenes.forEach((sc, i) => {
      for (const line of [sc.ruNarration, sc.replyRu]) {
        if (!line?.trim()) continue;
        const hit = claimWords(line).filter((w) => cw.has(w));
        if (new Set(hit).size >= Math.min(3, cw.size) && new Set(hit).size / cw.size >= 0.6) {
          issues.push(`Факты, кадр ${i + 1}: реплика «${line.slice(0, 80)}» утверждает то, что фактчек пометил НЕ ПРОВЕРЕНО («${claim}»). Убери утверждение или замени проверенным фактом.`);
        }
      }
    });
  }
  return issues;
}

/** Every deterministic check of a script: format, tone, dialogue, filmability, cuts, props, unverified claims. */
export function scriptIssues(kind: EpisodeFormatKind, scenes: SceneItem[], longShots = false, maps?: SceneMap[], facts?: string[]): string[] {
  return [
    ...checkUnverifiedClaims(scenes, facts),
    ...checkScriptFormat(kind, scenes, longShots),
    ...detectToneViolations(scenes),
    ...checkDialogueDensity(kind, scenes),
    ...detectUnfilmableActions(scenes),
    ...(longShots ? checkCutsAndTiming(scenes) : []),
    ...checkTimeOfDayWords(scenes),
    ...checkEnglishFields(scenes, maps),
    ...(maps ? checkPropsDiscipline(scenes, maps) : []),
  ];
}

/** shotPlan fields that go, word for word, into the artist's and the animator's prompts. */
const ENGLISH_PLAN_FIELDS = [
  "locationDescription",
  "timeOfDay",
  "lightingDirection",
  "patternScaleNote",
  "shotSize",
  "observableAction",
  "motionBeats",
  "expressionStart",
  "expressionEnd",
  "toolContact",
  "reactionNote",
  "handsAndProps",
  "propStartState",
  "propEndState",
  "propsInFrame",
  "cameraMotion",
  "envMotion",
] as const;

const CYRILLIC = /[\u0400-\u04ff]/;

/**
 * Russian in a field the image and video models read: the critic sends it
 * back to the writer, so the script itself is right (the paid step would
 * translate it anyway, but a translation is a second-hand instruction).
 */
export function checkEnglishFields(scenes: SceneItem[], maps?: SceneMap[]): string[] {
  const issues: string[] = [];
  scenes.forEach((s, i) => {
    const plan = (s.shotPlan ?? {}) as unknown as Record<string, unknown>;
    const bad = ENGLISH_PLAN_FIELDS.filter((k) => {
      const v = plan[k];
      return (Array.isArray(v) ? v : [v]).some((x) => typeof x === "string" && CYRILLIC.test(x));
    });
    if (bad.length) issues.push(`Кадр ${i + 1}: поля shotPlan ${bad.join(", ")} написаны по-русски. Перепиши их по-английски: их дословно читают художник и видеомодель.`);
  });
  (maps ?? []).forEach((m) => {
    const texts = [m.roomLayout, ...m.placements.map((p) => p.position), ...m.keyProps, ...(m.entrances ?? []).map((e) => e.how)];
    if (texts.some((t) => typeof t === "string" && CYRILLIC.test(t))) {
      issues.push(`Карта места ${m.locationId ?? "?"}: расстановка, комната, ключевые предметы и входы — по-английски (их читает художник).`);
    }
  });
  return issues;
}

export function checkScriptFormat(kind: EpisodeFormatKind, scenes: SceneItem[], longShots = false): string[] {
  const lim = (longShots ? LONG_SHOT_FORMAT_LIMITS : FORMAT_LIMITS)[kind];
  const seconds = scenes.reduce((acc, s) => acc + (s.targetSeconds || 0), 0);
  const issues: string[] = [];
  if (scenes.length < lim.minShots || scenes.length > lim.maxShots) {
    issues.push(
      `Формат: сейчас ${scenes.length} кадр(ов), нужно ${lim.minShots === lim.maxShots ? lim.minShots : `${lim.minShots}–${lim.maxShots}`}. ${scenes.length < lim.minShots ? "Добавь кадры, которые развивают историю (реакция второго героя, деталь, последствие поступка), а не повторы." : "Объедини лишние кадры."}`
    );
  }
  if (seconds < lim.minSec || seconds > lim.maxSec) {
    issues.push(
      `Формат: суммарная длительность ${seconds} с, нужно ${lim.minSec}–${lim.maxSec} с${longShots ? " (длина кадра — по его действию и реплике, 5–12 с)" : " (каждый кадр 5 с — длина клипа видеомодели)"}.`
    );
  }
  return issues;
}

export const CRAFT_RULES = `ПРАВИЛА РЕМЕСЛА (обязательны):
- Мысль выпуска не произносит вслух ни герой, ни ведущая. Зритель приходит к ней сам по поступку героя и его цене.
- У героя есть конкретное желание прямо сейчас, препятствие (внешнее или его собственное слепое пятно из карточки) и выбор, который ему чего-то стоит: неловкость, гордость, время, деньги, отношения.
- Поворот виден без звука (жест, реакция второго персонажа) и слышен в словах (реплика, которая называет ситуацию или выбор, но не мораль).
- Запрещено: финальная мораль; «вот видишь», «важно помнить», «давайте вместе»; герой-учитель, объясняющий урок; пересказ госпрограммы словами пресс-релиза; счастливый финал без цены; герой, который сразу всё делает правильно.
- Желательно: юмор, неловкость, спор, тревога, неоднозначность, герой ошибается и сам исправляет. Острая история допустима, если в ней нет унижения и шока ради шока.
- Реплики короткие, разговорные, в манере речи героя из его карточки; у каждого свой голос. Подтекст важнее текста.
- Если тема касается льготы, реформы или госрешения: точно что изменилось, для кого, на каких условиях — только из строк «ФАКТ». Строки «НЕ ПРОВЕРЕНО» нельзя подавать как факт.
- Узбекская реплика — не перевод, а то, как сказал бы это сам герой по-узбекски (см. «Живая речь»).`;

export const DIALOGUE_RULES = `ДИАЛОГ (обязателен — без него зритель не понял прошлый выпуск):
- История понятна двумя способами: если выключить звук — по действиям и лицам; если отвернуться от экрана — по репликам. Тонкий жест без слов (куда поставили пиалу, кто где сел) сам по себе смысл не несёт.
- Первая реплика в первые 3 секунды называет ситуацию: кто, что происходит, чего хотят.
- Каждая реплика двигает историю: просьба, отказ, спор, решение, реакция. Реплика-заполнитель вне контекста («Сейчас.», «Остынет.») не считается.
- Реплик, которые двигают историю (от трёх слов), — не меньше половины числа кадров; больше двух кадров подряд без слов нельзя.
- Разговор — обмен репликами: если второй герой в кадре, он может ответить в том же кадре (reply). Не трать кадр на одну короткую фразу и 4 секунды тишины; длинная пауза допустима только там, где идёт видимое действие или реакция, которую надо рассмотреть.
- В обычном выпуске слова звучат не меньше 40% времени; остальное — действие и реакции.
- Мысль выпуска по-прежнему не произносится вслух: герои говорят о деле, а не о морали.`;


/**
 * What the video model does reliably. The writers compose every phase of a
 * shot from this vocabulary; anything else they must justify. A finite list
 * of what works replaces an endless list of what does not.
 */
export const RELIABLE_ACTIONS = [
  "сидеть, сесть, встать",
  "сделать 1–4 шага, подойти к столу или двери, выйти в видимую дверь, войти через неё",
  "повернуть голову или корпус, посмотреть на человека или предмет, отвести взгляд",
  "кивнуть, покачать головой, пожать плечами, развести руками, жестикулировать при разговоре",
  "протянуть, передать, взять крупный предмет (чайник, пиала, поднос, книга, сумка, телефон)",
  "поставить крупный предмет на стол, отодвинуть или пододвинуть его",
  "налить чай из чайника в пиалу",
  "положить руку на плечо, обнять, пожать руку",
  "открыть или закрыть дверь, окно, крышку кастрюли",
  "выражение лица меняется на один шаг (удивление → улыбка, тревога → облегчение)",
];

export const GENERATOR_LIMITS = `ЧТО ВИДЕОМОДЕЛЬ ДЕЛАЕТ НАДЁЖНО — собирай каждую фазу кадра из этого словаря:
${RELIABLE_ACTIONS.map((a) => `- ${a}`).join("\n")}
Всё, чего нет в словаре, — только если без этого нельзя рассказать историю, и тогда крупно, медленно, одним движением; критик проверит такие места отдельно.
Известные провалы прошлых выпусков (не повторяй): еда и укусы, мелкая работа пальцами, письмо и надписи, рука или человек из-за края кадра, пар и дым как часть действия, мелкий предмет как ключ к смыслу, быстрые движения, больше четырёх людей в кадре.
Все, кто находится в сцене, остаются на своих местах; уйти или прийти можно только отдельной фазой через видимую дверь.

СВЕТ И ЦВЕТ: стиль студии — светлая, чистая, цветная картинка, как на утверждённых листах. По умолчанию — день, солнечный двор, светлая комната с окном. Вечер или ночь — только если это важно истории, и тогда кадр всё равно светлый: несколько тёплых ламп, освещённые лица, яркие ткани, синие вечерние тона в окне. Тёмных, мутных, «уютно-полутёмных» комнат нет. timeOfDay и lightingDirection пиши с этим расчётом.

ДИСЦИПЛИНА РЕКВИЗИТА (главная причина переделок в прошлых выпусках — лишние предметы на столе появлялись, исчезали и прыгали):
- У каждого места 2–4 ключевых предмета (keyProps на карте сцены) — единственные свободные предметы этого места. Мебель — не реквизит. Никакой «живой» мелочи: лишней посуды, еды, подносов, сумок, телефонов, бумаг.
- В каждом кадре propsInFrame — какие из этих предметов видны (не больше четырёх). Ничего другого в кадре нет, ни на столе, ни в руках.
- Предмет появляется в кадре только видимым действием (его приносят, достают) и исчезает только так же. Два одинаковых предмета (две пиалы) — только если это важно истории, и тогда каждый назван отдельно со своим местом.`;

export const FILMABILITY_RULES = `ПРАВИЛА ПОСТАНОВКИ (под возможности видеомодели):
- Один кадр = один сгенерированный клип; его длина — в формате выпуска. В кадре одно главное действие из словаря, разложенное на 2–5 фаз с таймингом по секундам этого кадра (motionBeats, по-английски, например "0-2s: she lifts the teapot", "2-5s: she pours tea into his piala", "5-7s: she sets the teapot down and looks at him"); последняя фаза — около секунды удержания итоговой позы.
- Монтаж: у каждой склейки есть причина (cutReason): "opening" — первый кадр; "continue_action" — движение продолжается с той же позы; "reaction" — ответ на реплику или действие; "reveal" — то, на что смотрит герой; "scene_change" — мост в другое место; "time_jump" — прошло время. Нет причины — не режь, продли кадр. Реплика отвечает на предыдущую реплику или видимое действие.
- Несколько мест в выпуске — только через мостик: в конце кадра герои выходят в видимую дверь, следующий кадр начинается с того, как они входят или выходят на новом месте (cutReason "scene_change"). Для каждого места своя карта сцены.
- Эпизодические люди (сосед, продавец, прохожий) — только если история без них не работает; сколько нужно, столько и опиши в extras (id "EX1", "EX2"…; внешность по-английски так, чтобы художник нарисовал одинаково в каждом кадре); в visibleIds, characterId и на карте сцены — по этим id. Безымянной «толпы» в кадре нет.
- Говорящий в кадре — нормально на общем и среднем плане: видеомодель открывает рот говорящего в момент реплики, остальные молчат. Крупный план говорящего рта — только если без него нельзя; реплику можно поставить и за кадр, на руки или на реакцию слушателя.
- Реквизит называй по-английски точно и с размером, как его нарисует художник: не "bowl", а "a small palm-sized white Uzbek tea bowl (piala)"; не "brush", а "a thin pointed paint brush". Руки героя заняты только тем, что нужно действию.
- Предмет и его изменение должны быть крупно видны: propStartState → propEndState. Если результат действия должен сохраниться (тот же рисунок, та же надпись), опиши его одинаково в соседних кадрах.
- Реакция второго персонажа — отдельный кадр или reactionNote (взгляд, пауза, жест до реплики).
- Стыки. Каждый кадр начинается ровно с той позы, выражения лица и состояния предмета, которыми закончился предыдущий: expressionStart = expressionEnd предыдущего, propStartState = propEndState предыдущего, руки там же. Если нужно сменить позу или место предмета (поставить пиалу на стол), это отдельная фаза внутри кадра, а не скачок между кадрами; либо смена крупности (перебивка на руки крупно). Одинаковый shotSize у соседних кадров означает непрерывное продолжение с последнего кадра предыдущего (без склейки): тогда герой не может оказаться в другом месте. Если между кадрами герой переместился или ты пишешь «перебивка», у кадра должен быть другой shotSize.
- Эмоция меняется не больше чем на один шаг за кадр и не мгновенно: перемена выражения занимает 1–2 секунды в середине кадра, последнюю секунду герой держит итоговое выражение и позу — это конечный кадр и начало следующего. expressionStart / expressionEnd — по-английски: сначала одно слово с листа эмоций героя (joy, sad, angry, surprised, afraid, calm, talking) и двоеточие, затем конкретно и рисуемо: брови, взгляд, рот, наклон головы (например "calm: brows slightly knitted, lips pressed, eyes fixed on the bowl rim"). По этому слову художник получает лицо героя с листа эмоций, поэтому выбирай ближайшее из семи.
- Ракурс героя. У каждого героя есть лист поворота: спереди, в три четверти, в профиль, со спины. Если в кадре герой повёрнут не лицом к камере, напиши это в observableAction или handsAndProps в том же предложении, где его имя: "in three-quarter view", "in profile", "from behind". Без этих слов художник рисует героя анфас.
- Причинность. Предмет меняется только там, где его касается инструмент, и только настолько, насколько рука успевает за кадр: не больше одного короткого мазка или штриха за кадр; готовый узор целиком за один кадр не появляется. toolContact — по-английски, где кончик инструмента касается предмета в последний момент кадра (например "the brush tip touches the outer wall of the piala at the end of the new blue stroke"); пустая строка, если инструмента нет. Долгий процесс показывай монтажом: касание крупно → результат в следующем кадре.
- Одно-два места на выпуск (второе — только через мостик, см. выше), повторяемый мир: только герои из карточек, профессии неизменны.
- Карта сцены обязательна для каждого места выпуска (sceneMaps): где мебель и дверь, где стоит камера, где сидит или стоит каждый герой, где ключевые предметы, кто входит или выходит и в каком кадре. Все кадры места рисуются из одного общего кадра по этой карте: герой не исчезает со своего места и не меняет размер. visibleIds — все герои карты, которые попадают в эту крупность с этого ракурса; в общем плане — все, кто сейчас в комнате.
- Звук: ambience — одно значение из списка [${AMBIENCE_VOCABULARY.join(", ")}], для любой сцены в помещении или на улице (без фона сцена звучит как вакуум). sfxCues — до 3 синхронных звуков на кадр из списка [${SFX_VOCABULARY.join(", ")}] с моментом atSec (секунда внутри кадра), когда видимое действие рождает звук (пиалу поставили на 2,5 с — ceramic_set_down в 2.5). Каждый кадр с физическим действием получает хотя бы один звук. Звуки голоса (смех, вздох) — только если герой их явно издаёт.`;

function briefBlock(brief: WritersRoomBrief): string {
  return [
    `Тема: ${brief.topic}`,
    brief.coreMessage
      ? `Мысль, ради которой делается выпуск (зритель должен прийти к ней сам): ${brief.coreMessage}`
      : "Мысль выпуска владелец не сформулировал: выведи её из темы одной фразой и держи её в concept.howViewerGetsMessage.",
    brief.theses ? `Детали и пожелания владельца: ${brief.theses}` : "",
    `Аудитория: ${AUDIENCE_LABELS[brief.audience]} — уточняет взрослого зрителя из раздела «Тон и аудитория»: ставки, места, слова и юмор — для неё`,
    `Подача: ${EDITORIAL_MODE_LABELS[brief.editorialMode]}${brief.editorialMode === "documentary" ? " — в рисованной студии это наблюдение: реальный процесс и точные проверяемые детали, нарисованные с героями из карточек; хроники, съёмок, записи экрана и стоковых кадров нет" : ""}`,
    brief.viewerGoal ? `Что зритель сможет сделать после просмотра: ${brief.viewerGoal}` : "",
    `Формат: ${resolveFormat(brief).description}`,
    `Факты и наблюдения:\n${brief.facts.map((f, i) => `${i + 1}. ${f}`).join("\n") || "—"}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * The editorial standard was written for a mixed channel: documentary
 * footage, screen recordings, stock video, on-screen lettering, comic
 * graphics, viewer tests, file paths. The writers' room of a 2D animated
 * studio received all of it as rules, next to rules that forbid lettering
 * and small props, and pitched screen-based "mini-investigations". The
 * writers get the parts that apply to drawn scenes; the owner's file stays
 * whole (other sections and unknown headings are kept).
 */
const STANDARD_SECTIONS_OFF = new Set([
  "Как задаётся выпуск",
  "Первые эскизы героинь и мест для диалога",
  "Пилот о чистом дворе «Ворота забери»",
  "Проверка перед выпуском и после него",
  "На чём основана редакция",
]);
/** Sections whose first paragraph applies; the rest is about footage, screens and lettering. */
const STANDARD_FIRST_PARAGRAPH_ONLY = new Set(["Что может заинтересовать до первой реплики", "Сценарий и монтаж"]);

export function editorialStandardForWriters(standard: string): string {
  if (!standard.trim()) return "";
  const lines = standard.split("\n");
  const out: string[] = [];
  let section = "";
  let paragraphs = 0;
  for (const line of lines) {
    const t = line.trim();
    if (t && t.length < 70 && !/[.:;!?»]$/.test(t) && !t.startsWith("•") && /^[А-ЯЁA-Z]/.test(t) && lines.indexOf(line) > 0) {
      section = t;
      paragraphs = 0;
      if (!STANDARD_SECTIONS_OFF.has(section)) out.push("", t);
      continue;
    }
    if (STANDARD_SECTIONS_OFF.has(section)) continue;
    if (!t) continue;
    // Screen-based formats and lettering examples cannot be drawn.
    if (/^• Мини-расследование/.test(t) || (section === "Что может заинтересовать до первой реплики" && t.startsWith("• «"))) continue;
    if (section === "Три аудитории и два языка" && /^Русский голос канала/.test(t)) continue;
    // A note about the app's form, not about the story.
    if (/^Дополнительное поле/.test(t)) continue;
    if (STANDARD_FIRST_PARAGRAPH_ONLY.has(section) && paragraphs >= 1) continue;
    paragraphs++;
    out.push(t);
  }
  return `РЕДАКЦИОННЫЙ СТАНДАРТ — части, которые относятся к рисованной студии
Студия делает только рисованные сцены с героями из карточек. Хроники, съёмок, записи экрана, стоковых кадров, надписей и графики на экране нет; где стандарт говорит «камера», «кадр» или «съёмка» — это рисованный план.
${out.join("\n").trim()}`;
}

/**
 * Stable context shared by every writers' room call of an episode. Sent as a
 * cached system block: byte-identical across calls, so only the first call
 * pays full price for it.
 */
export function buildStudioBible(
  standard: string,
  catalog: string,
  tone: string = DEFAULT_TONE_GUIDE,
  /** Latest distinct defects of past episodes (defect journal). */
  lessons: string[] = []
): string {
  return `СТУДИЙНАЯ БИБЛИЯ «В Узбекистане всё солнечно» — общая для всех шагов комнаты сценаристов: замысел, сценарий, критика, правки.

${tone}

${CRAFT_RULES}

${DIALOGUE_RULES}

${LIVE_SPEECH_RULES}

${GENERATOR_LIMITS}

${FILMABILITY_RULES}
${lessons.length ? `
ОПЫТ ПРОШЛЫХ ВЫПУСКОВ — что проверка уже забраковала на готовых кадрах и клипах; не пиши кадров, которые к этому ведут:
${lessons.map((l) => `- ${l}`).join("\n")}
` : ""}
СОСТАВ СТУДИИ ДЛЯ ВЫБОРА ГЕРОЕВ
Для персонажа из каталога используй его точный ID. Сначала определи, чего он хочет именно в этом выпуске. Черты и манера речи подсказывают, как он может действовать. Повод, место, реквизит и слова реплики задаёт текущая сцена. Привычный жест или ошибка уместны только там, где их объясняет ситуация. Гости появляются для короткого взаимодействия. Массовка обычно реагирует молча. Отдельная реплика должна менять действие.
${catalog}

${editorialStandardForWriters(standard)}`;
}

export function buildConceptPrompt(brief: WritersRoomBrief): string {
  return `Ты ведёшь комнату сценаристов студии «В Узбекистане всё солнечно». Задача этого шага — не сценарий, а замысел. Студийная библия (тон, правила ремесла, карточки героев, редакционный стандарт) — в системных инструкциях.

ЗАДАНИЕ
${briefBlock(brief)}

Придумай 3 РАЗНЫХ замысла (разные герои или разные ходы: сценка, загадка, которую герой разгадывает действием, наблюдение за делом героя). Для каждого:
- logline: одна фраза «герой хочет …, но …, и тогда …»;
- heroId (точный ID из карточек), partnerId (точный ID или пустая строка, если второй герой не нужен);
- want, obstacle, choice (что герою стоит этот выбор), visibleTurn (поворот, видимый без звука);
- howViewerGetsMessage: по какому действию зритель сам поймёт мысль;
- whyNotPreachy: почему это не школьный урок и не плоская шутка, а история, которую зритель из задания (см. «Аудитория») досмотрит и перешлёт;
- locationIdea: одна живая локация современного Узбекистана с 2–3 деталями фона.
Затем выбери лучший (chosenIndex 0–2) по критериям: мысль понятна без морали, тон современный и уважительный к зрителю, история цепляет в первые 2 секунды, герой ведёт себя по своей карточке, кадры реально снять видеомоделью. Объясни выбор в choiceReason.`;
}

export function buildScriptPrompt(
  brief: WritersRoomBrief,
  concept: StoryConcept,
  dossiers: string,
  critiqueNotes: string[] = []
): string {
  return `Напиши покадровый сценарий по утверждённому замыслу. Тон, правила ремесла и постановки, редакционный стандарт — в студийной библии (системные инструкции).

ЗАДАНИЕ
${briefBlock(brief)}

УТВЕРЖДЁННЫЙ ЗАМЫСЕЛ
${JSON.stringify(concept, null, 2)}

${critiqueNotes.length > 0 ? `ЗАМЕЧАНИЯ КРИТИКА — исправь все:\n${critiqueNotes.map((n) => `- ${n}`).join("\n")}\n` : ""}
ПОЛЯ КАЖДОГО КАДРА (scenes[]) — все поля обязательны; если поле не нужно, верни пустую строку или пустой список
- characterId — герой кадра; visibleIds — все, кто в кадре (минимум людей).
- speechType: "on_screen" (говорит в кадре), "off_screen" (говорит за кадром), "narration" (голос ведущей: RU — MASHA, UZ — MADINA; используй редко).
- Реплику кадра озвучивает голос героя characterId этого кадра (и при on_screen, и при off_screen). Если говорит другой герой, кадр должен быть его (characterId = говорящий), иначе зритель услышит не тот голос. Реплика — до 12 слов по-русски и укладывается в длину кадра вместе с действием до неё.
- ruNarration / uzNarration — реплика или пустая строка, если кадр без слов. ruSubtitle / uzSubtitle — то же для субтитров.
- lineAtSec — на какой секунде плана начинается реплика: 0 — сразу; 1–3, если сначала действие, к которому реплика относится (наливает чай → «Пей, остынет»; входит → «Я дома»). Действие до реплики — в motionBeats первым. Учитывай в длине плана.
- deliveryEn / replyDeliveryEn — как произносится реплика и ответ, по-английски, 2–5 слов, из эмоции момента (emotionBefore/After): "surprised, half-laughing", "tired but warm", "quick, teasing", "hurt, quiet". Это ремарка для голоса; без кавычек. Пусто, если реплики нет.
- replyCharacterId / replyRu / replyUz — ответ другого героя в этом же кадре (он есть в visibleIds), сразу после реплики: короткий, до 6 слов, звучит его голосом. Так разговор идёт без склейки на каждую фразу. Если ответа нет — пустые строки. Реплика и ответ вместе — до 14 слов и должны уложиться в кадр.
- action — что делает герой (по-русски), visualDirection — крупность и композиция, emotionBefore/emotionAfter — по-русски, одним-двумя словами.
- stagingRu — подробно по-русски для владельца студии, 3–5 предложений: крупность и что в кадре; кто где стоит; что держит каждая рука; как развивается действие по секундам; реакция; что в итоге изменилось в предмете. Это то же самое, что motionBeats и handsAndProps, только понятным человеку языком — они не должны расходиться.
- soundEvent — звук по-русски; sfxCues — [{tag, atSec}] из словаря, секунда совпадает с фазой действия в motionBeats.
- targetSeconds — длина кадра в секундах по формату выпуска: реплика (≈ 2,6 слова в секунду) + действие + около секунды удержания.
- cutReason — почему монтаж переходит к этому кадру: opening, continue_action, reaction, reveal, scene_change, time_jump (см. «Монтаж»).
- shotPlan.propsInFrame — какие ключевые предметы места видны в этом кадре (по-английски, теми же словами, что в keyProps; не больше четырёх; пустой список — ничего, кроме того, что держат руки).
- shotPlan — все текстовые поля, кроме locationId, пишутся по-английски: их дословно читают художник и видеомодель, русское слово там — испорченный кадр. Поля: locationId (одно значение на каждое место выпуска), locationDescription (англ., без людей), timeOfDay (англ.), lightingDirection (англ.), patternScaleNote (англ.), isNewLocation, shotSize (англ.), observableAction (англ.), motionBeats (2–5 фаз с таймингом по секундам этого кадра, последняя фаза — удержание итоговой позы около 1 с, англ.), expressionStart / expressionEnd (выражение лица в первый и последний момент, англ., см. «Стыки»), toolContact (англ., см. «Причинность»), reactionNote (англ., или пусто), handsAndProps (англ.: что держит каждая рука, где стоит предмет, что внутри него, где краска/инструмент — так, чтобы художник не мог понять иначе), propStartState, propEndState (англ.), cameraMotion (англ.), envMotion (англ.), recommendedWanMode ("wan_first_last" — только если в конце плана обязательны поза или состояние предмета: их продолжает следующий план или зритель должен увидеть итог; иначе "wan_fast" — модель двигается свободно, а следующий непрерывный план начнётся с настоящего последнего кадра).
Также: titleRu/titleUz, hookRu/hookUz (что зритель видит и слышит в первые 2 секунды), openingOptions (3 варианта первого кадра), ambience.
sceneMaps (по-английски) — по одной карте на каждое место выпуска: locationId (как в shotPlan), roomLayout — комната или улица, мебель, двери и откуда смотрит камера; placements — каждый герой этого места и его место в начале (например "Rustam sits on a floor cushion at the head of the low table, left, facing right") и anchor — точка болванки Blender, одна из: ${ANCHOR_VOCABULARY.join(", ")} (seat_main/seat_side — главное и второе сидячее место: тапчан, курпачи у стола, скамейка, парта; behind_counter — за прилавком, верстаком или учительским столом; counter_front — перед ним; door — у двери или ворот; by_table, by_tree, by_window, by_shelf, at_board — у этих предметов; left/center/right и back_/front_ — просто часть площадки). Разным героям — разные точки; keyProps — 2–4 предмета, важных для истории, и где они стоят: это ЕДИНСТВЕННЫЕ свободные предметы места (см. «Дисциплина реквизита»); entrances — кто входит или выходит, в каком кадре (номер с 1) и как (через какую дверь); ambience — фон этого места из того же списка, что ambience выпуска (кухня — home, школьный двор — courtyard или street).
extras — эпизодические люди, если история без них не работает (иначе пустой список): id ("EX1"…), nameRu, nameUz, gender ("female"/"male"), ageYears, roleRu (кто это), appearanceEn (лицо, волосы, телосложение, одежда — по-английски, конкретно).

КАРТОЧКИ ГЕРОЕВ ЭТОГО ВЫПУСКА (подробно)
${dossiers}`;
}

export function buildScriptDigest(scenes: SceneItem[]): string {
  return scenes
    .map(
      (s, i) =>
        `Кадр ${i + 1} (${s.targetSeconds} с) [${s.characterId}; в кадре: ${s.visibleIds.join(", ")}; ${s.speechType}; склейка: ${s.cutReason || "—"}; место: ${s.shotPlan?.locationId || "—"}; ${s.shotPlan?.shotSize || "—"}]
Действие: ${s.action}
Постановка: ${s.stagingRu ?? "—"}
Фазы: ${(s.shotPlan?.motionBeats ?? []).join(" | ") || "—"}
Реакция: ${s.shotPlan?.reactionNote || "—"}
Предмет: ${s.shotPlan?.propStartState ?? "—"} → ${s.shotPlan?.propEndState ?? "—"}
Реквизит в кадре: ${s.shotPlan?.propsInFrame ? s.shotPlan.propsInFrame.join("; ") || "ничего" : "—"}
Лицо: ${s.shotPlan?.expressionStart || "—"} → ${s.shotPlan?.expressionEnd || "—"}
Касание инструмента в конце: ${s.shotPlan?.toolContact || "—"}
RU: ${s.ruNarration || "— без слов —"}${s.replyRu ? `\nОтвет (${s.replyCharacterId}): ${s.replyRu}` : ""}
UZ: ${s.uzNarration || "— so‘zsiz —"}${s.replyUz ? `\nJavob (${s.replyCharacterId}): ${s.replyUz}` : ""}
Звук: ${s.soundEvent} ${s.sfxCues?.length ? `[${s.sfxCues.map((c) => `${c.tag}@${c.atSec}с`).join(", ")}]` : s.sfxTags?.length ? `[${s.sfxTags.join(", ")}]` : ""}`
    )
    .join("\n\n")
    .concat(`\n\nДИАЛОГ ПОДРЯД — как его услышит зритель, отвернувшись от экрана:\n${buildDialogueChain(scenes)}`);
}

/**
 * The lines in order with the silence between them: written shot by shot,
 * a script can read well and still sound like unrelated phrases with long
 * pauses. The critic reads it as a conversation.
 */
export function buildDialogueChain(scenes: SceneItem[]): string {
  let silence = 0;
  const out: string[] = [];
  scenes.forEach((s, i) => {
    const sec = s.targetSeconds || 5;
    const line = s.ruNarration?.trim();
    if (!line) {
      silence += sec;
      return;
    }
    if (silence > 0) out.push(`   … ${silence} с без слов …`);
    const who = s.speechType === "narration" ? "Ведущая" : getCharacterById(s.characterId).nameRu;
    out.push(`${i + 1}. ${who}${s.speechType === "off_screen" ? " (за кадром)" : ""}: «${line}»`);
    if (s.replyRu && s.replyCharacterId) out.push(`${i + 1}. ${getCharacterById(s.replyCharacterId).nameRu} (отвечает): «${s.replyRu}»`);
    // About 2.6 words a second; the rest of the shot is silence before the next line.
    const spoken = `${line} ${s.replyRu ?? ""}`.split(/\s+/).filter(Boolean).length / 2.6;
    silence = Math.max(0, Math.round(sec - spoken));
  });
  if (silence > 0) out.push(`   … ${silence} с без слов до конца …`);
  return out.join("\n") || "— реплик нет —";
}

/** Scene maps, extras and the chosen story, for the critic. */
function critiqueContext(ctx: CritiqueContext): string {
  const parts: string[] = [];
  if (ctx.pitch) {
    parts.push(`ВЫБРАННЫЙ ВЛАДЕЛЬЦЕМ СЮЖЕТ — сценарий должен рассказывать именно его\n${ctx.pitch.synopsisRu}\nКлючевые моменты: ${ctx.pitch.beatsRu.join(" | ")}`);
  }
  if (ctx.maps?.length) {
    parts.push(
      `КАРТЫ СЦЕН (по ним проверяй, кто где стоит, кто входит и какие предметы есть)\n${ctx.maps
        .map(
          (m) =>
            `[${m.locationId ?? "—"}] ${m.roomLayout}\nРасстановка: ${m.placements.map((p) => `${p.characterId} — ${p.position}`).join("; ") || "—"}\nКлючевые предметы: ${m.keyProps.join("; ") || "—"}\nВходы и выходы: ${(m.entrances ?? []).map((e) => `${e.characterId}, кадр ${e.shot}: ${e.how}`).join("; ") || "—"}`
        )
        .join("\n")}`
    );
  }
  if (ctx.extras?.length) {
    parts.push(`ЭПИЗОДИЧЕСКИЕ ЛЮДИ\n${ctx.extras.map((e) => `${e.id} ${e.nameRu}, ${e.roleRu}: ${e.appearanceEn}`).join("\n")}`);
  }
  return parts.length ? `\n${parts.join("\n\n")}\n` : "";
}

export interface CritiqueContext {
  maps?: SceneMap[];
  extras?: EpisodeExtra[];
  pitch?: StoryPitch;
}

export function buildCritiquePrompt(
  brief: WritersRoomBrief,
  concept: StoryConcept,
  digest: string,
  dossiers: string,
  ctx: CritiqueContext = {}
): string {
  return `Ты независимый критик-редактор. Сценарий писал другой автор; твоя задача — найти, где замысел потеряется по дороге на экран. Мерило — студийная библия в системных инструкциях: тон, правила ремесла и постановки, карточки героев, редакционный стандарт.

ЗАДАНИЕ
${briefBlock(brief)}

ЗАМЫСЕЛ
${concept.logline}
Как зритель поймёт мысль: ${concept.howViewerGetsMessage}
${critiqueContext(ctx)}
СЦЕНАРИЙ
${digest}

КАРТОЧКИ ГЕРОЕВ ЭТОГО ВЫПУСКА
${dossiers}

Проверь сценарий по двум осям — СОДЕРЖАНИЕ и ИСПОЛНИМОСТЬ — и пройди каждый кадр.

ИСПОЛНИМОСТЬ (каждый кадр отдельно): одно главное действие из словаря надёжных действий (или оправданное исключение — крупно, медленно, одним движением); предметы крупные и названы точно; кто в кадре и где — совпадает с картой сцены, никто не исчезает и не появляется без входа через дверь; есть причина склейки (cutReason) и она верна; реплика помещается в длину кадра; фазы motionBeats укладываются в секунды кадра; при смене места есть мостик; эпизодические люди описаны в extras и одинаковы во всех кадрах; реквизит: в кадре только предметы из propsInFrame, все они из keyProps места, не больше четырёх, нет лишней посуды, еды и мелочи, предмет появляется и исчезает только видимым действием.

Оцени по шкале 1–5:
- story: есть ли желание, препятствие, выбор с ценой и развязка; цепляет ли первые 2 секунды;
- messageWithoutMoral: поймёт ли зритель мысль, если убрать последнюю реплику; нет ли нотации;
- characterTruth: ведут ли себя герои по карточкам, не перепутаны ли профессии;
- dialogue: живые ли реплики (сказаны, а не написаны: без канцелярита, идеально полных фраз и чувств, названных вслух), у каждого ли свой голос (закрой имена — узнаётся ли говорящий), узбекский — разговорный, а не перевод русского и не газетный (-moqda, ushbu), верно ли siz/sen (см. «Живая речь»; если не уверен — скажи, что нужен носитель);
- filmability: можно ли каждый кадр сделать одним клипом той длины, что в формате выпуска, видно ли действие и предмет, нет ли крупного плана говорящего рта без нужды;
- facts: нет ли утверждений сверх строк «ФАКТ»;
- readability: поймёт ли зритель историю только по репликам и только по картинке; нет ли реплик-заполнителей; укладываются ли действия в список того, что видеомодель умеет; читается ли «ДИАЛОГ ПОДРЯД» как разговор, где каждая реплика отвечает на предыдущую или на видимое действие, без длинных пауз ни о чём; не слишком ли сложно (зритель не успеет понять за секунды кадра) и не слишком ли очевидно (всё ясно с первого кадра, нет поворота и вопроса «что будет дальше»);
- continuity: стыки — начинается ли каждый кадр с той позы, выражения и состояния предмета, которыми закончился предыдущий; меняется ли эмоция плавно (не больше шага за кадр, с удержанием в конце); появляется ли изменение на предмете только там, где его касается инструмент, и не больше одного мазка за кадр;
- tone: досмотрит ли и перешлёт ли это зритель из задания (см. «Аудитория»): взрослый ли это разговор (не детская подача из-за рисовки), нет ли лекции и оценки поступков вслух, лозунгов и пафоса вместо конкретики, сюсюканья, плоского юмора (кривляния, каламбуры ради каламбуров), канцелярита; звучат ли реплики как живые люди сейчас;
- feasibility: итог оси ИСПОЛНИМОСТЬ — можно ли каждый кадр сделать видеомоделью ровно так, как написано.
shotIssues — каждая найденная проблема отдельно: shot (номер кадра с 1), axis ("content" или "feasibility"), problem (что не так и как исправить, одной фразой). mustFix — самые важные правки с номером кадра (не больше 8); если сценарий готов к съёмке, mustFix пустой. verdict = "revise", если любая оценка ≤ 3, есть проблема исполнимости или mustFix не пустой, иначе "approve".`;
}

const SHOT_PLAN_SCHEMA = js.obj({
  locationId: js.str,
  locationDescription: js.str,
  timeOfDay: js.str,
  lightingDirection: js.str,
  patternScaleNote: js.str,
  isNewLocation: js.bool,
  shotSize: js.oneOf(["wide", "medium", "medium_closeup", "closeup"]),
  observableAction: js.str,
  motionBeats: js.arr(js.str),
  reactionNote: js.str,
  handsAndProps: js.str,
  propStartState: js.str,
  propEndState: js.str,
  expressionStart: js.str,
  expressionEnd: js.str,
  toolContact: js.str,
  propsInFrame: js.arr(js.str),
  cameraMotion: js.str,
  envMotion: js.str,
  recommendedWanMode: js.oneOf(["wan_fast", "wan_first_last"]),
});

export const CUT_REASONS = ["opening", "continue_action", "reaction", "reveal", "scene_change", "time_jump"] as const;

const SCENE_MAP_SCHEMA = js.obj({
  locationId: js.str,
  roomLayout: js.str,
  placements: js.arr(js.obj({ characterId: js.str, position: js.str, anchor: js.str })),
  keyProps: js.arr(js.str),
  entrances: js.arr(js.obj({ characterId: js.str, shot: js.int, how: js.str })),
  ambience: js.oneOf(AMBIENCE_VOCABULARY),
});

const EXTRA_SCHEMA = js.obj({
  id: js.str,
  nameRu: js.str,
  nameUz: js.str,
  gender: js.oneOf(["female", "male"]),
  ageYears: js.int,
  roleRu: js.str,
  appearanceEn: js.str,
});

export const SCRIPT_SCHEMA = js.obj({
  sceneMaps: js.arr(SCENE_MAP_SCHEMA),
  extras: js.arr(EXTRA_SCHEMA),
  titleRu: js.str,
  titleUz: js.str,
  hookRu: js.str,
  hookUz: js.str,
  openingOptions: js.arr(js.str),
  ambience: js.oneOf(AMBIENCE_VOCABULARY),
  scenes: js.arr(
    js.obj({
      characterId: js.str,
      visibleIds: js.arr(js.str),
      speechType: js.oneOf(["on_screen", "off_screen", "narration"]),
      settingSheet: js.oneOf(SETTING_SHEET_IDS),
      sceneTitleRu: js.str,
      sceneTitleUz: js.str,
      visualDirection: js.str,
      action: js.str,
      emotionBefore: js.str,
      emotionAfter: js.str,
      soundEvent: js.str,
      stagingRu: js.str,
      cutReason: js.oneOf(CUT_REASONS),
      sfxCues: js.arr(js.obj({ tag: js.oneOf(SFX_VOCABULARY), atSec: js.num })),
      ruNarration: js.str,
      uzNarration: js.str,
      ruSubtitle: js.str,
      uzSubtitle: js.str,
      replyCharacterId: js.str,
      replyRu: js.str,
      replyUz: js.str,
      deliveryEn: js.str,
      replyDeliveryEn: js.str,
      lineAtSec: js.num,
      targetSeconds: js.num,
      shotPlan: SHOT_PLAN_SCHEMA,
    })
  ),
});

const CRITIQUE_SCHEMA = js.obj({
  verdict: js.oneOf(["approve", "revise"]),
  scores: js.obj({
    story: js.int,
    messageWithoutMoral: js.int,
    characterTruth: js.int,
    dialogue: js.int,
    filmability: js.int,
    facts: js.int,
    tone: js.int,
    continuity: js.int,
    readability: js.int,
    feasibility: js.int,
  }),
  shotIssues: js.arr(js.obj({ shot: js.int, axis: js.oneOf(["content", "feasibility"]), problem: js.str })),
  mustFix: js.arr(js.str),
});

const CONCEPTS_SCHEMA = js.obj({
  concepts: js.arr(
    js.obj({
      logline: js.str,
      heroId: js.str,
      partnerId: js.str,
      want: js.str,
      obstacle: js.str,
      choice: js.str,
      visibleTurn: js.str,
      howViewerGetsMessage: js.str,
      whyNotPreachy: js.str,
      locationIdea: js.str,
    })
  ),
  chosenIndex: js.int,
  choiceReason: js.str,
});

/**
 * Every writers' room call runs at the same effort, or the cached bible would
 * be invalidated. The studio sets it for all roles in llm.ts (high); this
 * value is kept for the record only.
 */
const WRITERS_EFFORT = "high" as const;
const SCRIPT_SYSTEM =
  "Ты сценарист и режиссёр-постановщик рисованной анимации. Рассказываешь через действие, мимику, паузы и реакцию второго персонажа. Строго используешь только героев из карточек.";
const CRITIC_SYSTEM =
  "Ты строгий script doctor. Хвалить не нужно, нужно найти слабые места и дать конкретные правки.";

function toCritique(c: Partial<ScriptCritique>, revised: boolean, rounds = 1): ScriptCritique {
  const scores = {
    story: c.scores?.story ?? 3,
    messageWithoutMoral: c.scores?.messageWithoutMoral ?? 3,
    characterTruth: c.scores?.characterTruth ?? 3,
    dialogue: c.scores?.dialogue ?? 3,
    filmability: c.scores?.filmability ?? 3,
    facts: c.scores?.facts ?? 3,
    tone: c.scores?.tone ?? 3,
    continuity: c.scores?.continuity ?? 3,
    readability: c.scores?.readability ?? 3,
    feasibility: c.scores?.feasibility ?? 3,
  };
  const anyLow = Object.values(scores).some((v) => v <= 3);
  const shotIssues = (c.shotIssues ?? [])
    .map((x) => ({
      shot: Math.round(Number(x?.shot)) || 0,
      axis: (x?.axis === "feasibility" ? "feasibility" : "content") as "content" | "feasibility",
      problem: String(x?.problem ?? "").trim(),
    }))
    .filter((x) => x.problem)
    .slice(0, 16);
  const feasibilityProblem = shotIssues.some((x) => x.axis === "feasibility");
  // The writer gets the critic's must-fix list plus every shot-level problem it did not cover.
  const mustFix = Array.from(
    new Set([
      ...(c.mustFix ?? []).slice(0, 8),
      ...shotIssues.map((x) => `Кадр ${x.shot} (${x.axis === "feasibility" ? "исполнимость" : "содержание"}): ${x.problem}`),
    ])
  ).slice(0, 12);
  return {
    verdict:
      c.verdict === "approve" && !anyLow && !feasibilityProblem && !(c.mustFix ?? []).some((x) => String(x ?? "").trim())
        ? "approve"
        : "revise",
    scores,
    shotIssues,
    mustFix,
    revised,
    rounds,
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
  sfxCues?: Array<{ tag?: string; atSec?: number }>;
  ruNarration?: string;
  uzNarration?: string;
  ruSubtitle?: string;
  uzSubtitle?: string;
  replyCharacterId?: string;
  replyRu?: string;
  replyUz?: string;
  deliveryEn?: string;
  replyDeliveryEn?: string;
  lineAtSec?: number;
  targetSeconds?: number;
  cutReason?: string;
  shotPlan?: Partial<ShotPlan>;
}

/**
 * The framing the owner reads and approves in stagingRu wins over the
 * technical field: a live script said «общий план», «крупный план рук»,
 * «сверхкрупно» in the staging but put medium_closeup into every shotPlan,
 * which would have merged three planned close-ups into one continuous shot.
 */
export function shotSizeFromStaging(stagingRu: string | undefined): ShotPlan["shotSize"] | undefined {
  const head = (stagingRu ?? "").split(/[.:]/)[0].toLowerCase();
  if (!head) return undefined;
  if (/средне-?\s*крупн|средний крупн|по грудь/.test(head)) return "medium_closeup";
  if (/сверхкрупн|крупный план|крупно/.test(head)) return "closeup";
  if (/общий план|общий двойной|общий вид/.test(head)) return "wide";
  if (/средний (двойной )?план|средний общий|по пояс/.test(head)) return "medium";
  return undefined;
}

/**
 * The emotional state and the face carry over from shot to shot of the same
 * hero: a shot starts exactly as the previous one ended. Without this the
 * image model invented a new expression for every keyframe and the edit
 * jumped from worried to smiling between shots.
 */
export function linkShotContinuity(scenes: SceneItem[]): SceneItem[] {
  for (let i = 1; i < scenes.length; i++) {
    const prev = scenes[i - 1];
    const cur = scenes[i];
    if (prev.characterId !== cur.characterId) continue;
    cur.emotionBefore = prev.emotionAfter;
    if (cur.shotPlan && prev.shotPlan?.expressionEnd) {
      cur.shotPlan = { ...cur.shotPlan, expressionStart: prev.shotPlan.expressionEnd };
    }
  }
  return scenes;
}

/** Converts raw model scenes into SceneItem. Silent shots keep empty lines. */
export function normalizeScenes(rawScenes: RawScene[], topic: string, opts: { maxSeconds?: number } = {}): SceneItem[] {
  return linkShotContinuity(normalizeScenesRaw(rawScenes, topic, opts.maxSeconds ?? 6));
}

/** When the line starts in a shot: half seconds, at least 2 s of the shot left for it, at most 4 s of lead. */
export function lineAtFor(raw: unknown, targetSeconds: number): { lineAtSec?: number } {
  const v = Math.round(Number(raw) * 2) / 2;
  if (!Number.isFinite(v) || v <= 0) return {};
  const at = Math.min(v, 4, Math.max(0, targetSeconds - 2));
  return at > 0 ? { lineAtSec: at } : {};
}

/** A short English stage direction for the voice, or "" (no quotes, no colons, at most 8 words). */
export function cleanDelivery(raw: unknown): string {
  const text = String(raw ?? "")
    .replace(/["«»:;\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || /[а-яё]/i.test(text)) return "";
  return text.split(" ").slice(0, 8).join(" ");
}


function normalizeScenesRaw(rawScenes: RawScene[], topic: string, maxSeconds: number): SceneItem[] {
  return rawScenes.map((s, idx) => {
    const hero = getCharacterById(s.characterId);
    const speechType = normalizeSpeechType(s.speechType);
    const { speakerRuId, speakerUzId } = resolveSpeakersForScene({
      characterId: hero.id,
      speechType,
    });
    // Only people the episode knows (14 heroes and its extras): an unknown id
    // used to become Masha and put a stranger into the frame.
    const visibleIds = Array.from(
      new Set([
        hero.id,
        ...(s.visibleIds ?? []).filter((id) => isKnownCharacterId(String(id))).map((id) => getCharacterById(id).id),
      ])
    );
    const settingSheet = normalizeSettingSheet(s.settingSheet, [hero.id, ...visibleIds], topic);
    const ruNarration = (s.ruNarration ?? "").trim();
    const uzNarration = (s.uzNarration ?? "").trim();
    // An answer in the same shot: someone else who is in the frame, after a
    // spoken line, in both languages (otherwise the versions would differ).
    const replyId = isKnownCharacterId(String(s.replyCharacterId ?? "")) ? getCharacterById(String(s.replyCharacterId)).id : "";
    const replyRu = (s.replyRu ?? "").trim();
    const replyUz = (s.replyUz ?? "").trim();
    const hasReply =
      Boolean(replyId && replyRu && replyUz && ruNarration && uzNarration) &&
      replyId !== hero.id &&
      visibleIds.includes(replyId) &&
      speechType !== "narration";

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
      sfxTags: normalizeSfxTags(s.sfxTags ?? (s.sfxCues ?? []).map((c) => c?.tag)),
      ruNarration,
      uzNarration,
      ruSubtitle: (s.ruSubtitle ?? ruNarration).trim(),
      uzSubtitle: (s.uzSubtitle ?? uzNarration).trim(),
      ...(hasReply ? { replyCharacterId: replyId, replyRu, replyUz } : {}),
      // The voice model reads the delivery as a stage direction (English, short).
      ...(ruNarration && cleanDelivery(s.deliveryEn) ? { deliveryEn: cleanDelivery(s.deliveryEn) } : {}),
      ...(hasReply && cleanDelivery(s.replyDeliveryEn) ? { replyDeliveryEn: cleanDelivery(s.replyDeliveryEn) } : {}),
      ...(ruNarration ? lineAtFor(s.lineAtSec, Math.max(2, Math.min(maxSeconds, Math.round(s.targetSeconds || 5)))) : {}),
      // One shot is one generated clip: ~5 s, or up to 12 s with long-clip models.
      targetSeconds: Math.max(2, Math.min(maxSeconds, Math.round(s.targetSeconds || 5))),
      cutReason: idx === 0
        ? "opening"
        : (CUT_REASONS as readonly string[]).includes(String(s.cutReason ?? "").trim())
          ? String(s.cutReason).trim()
          : "reaction",
    };

    const fallbackPlan = buildDefaultShotPlan(baseScene, topic);
    const rawPlan = s.shotPlan;
    const shotSize =
      shotSizeFromStaging(s.stagingRu) ??
      (rawPlan?.shotSize === "wide" ||
      rawPlan?.shotSize === "medium" ||
      rawPlan?.shotSize === "medium_closeup" ||
      rawPlan?.shotSize === "closeup"
        ? rawPlan.shotSize
        : fallbackPlan.shotSize);
    // Up to five phases (the prompt asks for 2–5): the last one is the held pose.
    const motionBeats = (rawPlan?.motionBeats ?? [])
      .map((b) => String(b).trim())
      .filter(Boolean)
      .slice(0, 5);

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
      expressionStart: rawPlan?.expressionStart?.trim() || undefined,
      expressionEnd: rawPlan?.expressionEnd?.trim() || undefined,
      toolContact: rawPlan?.toolContact?.trim() || undefined,
      propsInFrame: Array.isArray(rawPlan?.propsInFrame)
        ? Array.from(new Set(rawPlan!.propsInFrame.map((p) => String(p).trim()).filter(Boolean))).slice(0, 6)
        : undefined,
      cameraMotion: rawPlan?.cameraMotion?.trim() || fallbackPlan.cameraMotion,
      envMotion: rawPlan?.envMotion?.trim() || fallbackPlan.envMotion,
      recommendedWanMode:
        rawPlan?.recommendedWanMode === "wan_first_last" || rawPlan?.recommendedWanMode === "wan_fast"
          ? rawPlan.recommendedWanMode
          : fallbackPlan.recommendedWanMode,
    };
    baseScene.sfxCues = normalizeSfxCues(s.sfxCues, s.sfxTags, baseScene.shotPlan.motionBeats ?? []);
    baseScene.sfxTags = Array.from(new Set(baseScene.sfxCues.map((c) => c.tag)));
    return baseScene;
  });
}

/**
 * Cleans the writer's scene map: valid cast ids only, one place per person,
 * and everybody who appears in any shot gets a place.
 */
/** Id of a hero or an extra of the episode by id or name; undefined for anybody else. */
function knownIdOf(raw: unknown): string | undefined {
  const key = String(raw ?? "").trim().toUpperCase();
  if (!key) return undefined;
  if (isKnownCharacterId(key)) return getCharacterById(key).id;
  // Exact name only: the generic lookup falls back to Masha, which would put
  // a person who is not in the scene into the master frame.
  return STUDIO_CAST.find((c) => c.nameRu.toUpperCase() === key || c.nameUz.toUpperCase() === key)?.id;
}

export function normalizeSceneMap(raw: unknown, scenes: SceneItem[]): SceneMap {
  const r = (raw ?? {}) as { roomLayout?: unknown; placements?: unknown; keyProps?: unknown; locationId?: unknown; entrances?: unknown; ambience?: unknown };
  const placements: SceneMap["placements"] = [];
  const seen = new Set<string>();
  for (const p of Array.isArray(r.placements) ? (r.placements as Array<{ characterId?: unknown; position?: unknown }>) : []) {
    const id = knownIdOf(p?.characterId);
    const position = String(p?.position ?? "").trim();
    if (!id || seen.has(id) || !position) continue;
    seen.add(id);
    const anchor = String((p as { anchor?: unknown })?.anchor ?? "").trim().toLowerCase();
    placements.push({ characterId: id, position, ...((ANCHOR_VOCABULARY as readonly string[]).includes(anchor) ? { anchor } : {}) });
  }
  for (const s of scenes) {
    for (const id of [s.characterId, ...(s.visibleIds ?? [])]) {
      if (!seen.has(id)) {
        seen.add(id);
        placements.push({ characterId: id, position: "near the main furniture of the room, in its natural place" });
      }
    }
  }
  const entrances = (Array.isArray(r.entrances) ? (r.entrances as Array<{ characterId?: unknown; shot?: unknown; how?: unknown }>) : [])
    .map((e) => ({ characterId: knownIdOf(e?.characterId) ?? "", shot: Math.round(Number(e?.shot)) || 0, how: String(e?.how ?? "").trim() }))
    .filter((e) => e.characterId && e.shot > 0);
  const locationId = String(r.locationId ?? "").trim() || scenes[0]?.shotPlan?.locationId || undefined;
  return {
    ...(locationId ? { locationId } : {}),
    roomLayout: String(r.roomLayout ?? "").trim(),
    placements,
    keyProps: (Array.isArray(r.keyProps) ? r.keyProps : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 6),
    ...(entrances.length ? { entrances } : {}),
    // Each place sounds like itself: the kitchen loop no longer ran under the school yard.
    ...(String(r.ambience ?? "").trim() ? { ambience: normalizeAmbience(r.ambience) } : {}),
  };
}

/**
 * One map per place of the episode, in order of appearance: the writer's
 * map for that locationId (or the n-th map when ids do not match), cleaned,
 * with everybody seen there placed.
 */
export function normalizeSceneMaps(raw: unknown, scenes: SceneItem[]): SceneMap[] {
  const maps = Array.isArray(raw) ? (raw as Array<{ locationId?: unknown }>) : raw ? [raw as { locationId?: unknown }] : [];
  const locations = Array.from(new Set(scenes.map((s) => s.shotPlan?.locationId).filter((x): x is string => Boolean(x))));
  if (locations.length === 0) return [normalizeSceneMap(maps[0], scenes)];
  return locations.map((loc, k) => {
    const own = maps.find((m) => String(m?.locationId ?? "").trim() === loc) ?? maps[k];
    const here = scenes.filter((s) => s.shotPlan?.locationId === loc);
    return { ...normalizeSceneMap(own, here), locationId: loc };
  });
}

/**
 * The writer's extras with ids made unique for this episode ("EX1" →
 * "EX1_MX4YBF"), registered so every later step knows them. Returns the id
 * map to rename them in the scenes and maps.
 */
export function normalizeExtras(raw: unknown, namespace: string): { extras: EpisodeExtra[]; idMap: Map<string, string> } {
  const extras: EpisodeExtra[] = [];
  const idMap = new Map<string, string>();
  const ns = namespace.replace(/[^A-Za-z0-9]/g, "").slice(-6).toUpperCase() || "EP";
  for (const e of Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : []) {
    const rawId = String(e?.id ?? "").trim().toUpperCase();
    const appearanceEn = String(e?.appearanceEn ?? "").trim();
    if (!rawId || !appearanceEn || idMap.has(rawId) || STUDIO_CAST.some((c) => c.id.toUpperCase() === rawId)) continue;
    const id = `${rawId.replace(/[^A-Z0-9]/g, "").slice(0, 6) || `EX${extras.length + 1}`}_${ns}`;
    idMap.set(rawId, id);
    extras.push({
      id,
      nameRu: String(e?.nameRu ?? "").trim() || `Прохожий ${extras.length + 1}`,
      nameUz: String(e?.nameUz ?? "").trim() || `O‘tkinchi ${extras.length + 1}`,
      gender: e?.gender === "female" ? "female" : "male",
      ageYears: Math.max(5, Math.min(90, Math.round(Number(e?.ageYears) || 40))),
      roleRu: String(e?.roleRu ?? "").trim() || "эпизодический персонаж",
      appearanceEn: appearanceEn.slice(0, 400),
    });
    if (extras.length >= 8) break;
  }
  registerEpisodeExtras(extras);
  return { extras, idMap };
}

/** Renames the writer's extra ids ("EX1") to the episode's ids in scenes and maps. */
export function renameExtraIds<T>(value: T, idMap: Map<string, string>): T {
  if (idMap.size === 0) return value;
  const walk = (v: unknown, key = ""): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x, k)]));
    }
    if (typeof v === "string" && /^(characterId|visibleIds|heroId|partnerId)$/.test(key)) {
      return idMap.get(v.trim().toUpperCase()) ?? v;
    }
    return v;
  };
  return walk(value) as T;
}

function dossiersFor(ids: string[]): string {
  const unique = Array.from(new Set(ids.map((id) => getCharacterById(id).id)));
  return unique.map((id) => buildWriterDossier(getCharacterById(id))).join("\n\n");
}

/* ---------- Story pitches: the owner chooses a story, not a script ----------
 * The first stage the owner sees. The writers propose several full stories,
 * told in plain words; an independent critic scores each one and the weak
 * ones are rewritten once before the owner sees them. After the choice,
 * the script, its critique and its revisions run without the owner. */

const PITCH_OBJ = js.obj({
  titleRu: js.str,
  logline: js.str,
  synopsisRu: js.str,
  beatsRu: js.arr(js.str),
  heroesRu: js.str,
  placesRu: js.str,
  feelingRu: js.str,
  whyFreshRu: js.str,
  heroId: js.str,
  partnerId: js.str,
  want: js.str,
  obstacle: js.str,
  choice: js.str,
  visibleTurn: js.str,
  howViewerGetsMessage: js.str,
  whyNotPreachy: js.str,
  locationIdea: js.str,
});

const PITCHES_SCHEMA = js.obj({ pitches: js.arr(PITCH_OBJ) });

const PITCH_REVIEW_SCHEMA = js.obj({
  reviews: js.arr(
    js.obj({
      index: js.int,
      scores: js.obj({
        story: js.int,
        emotion: js.int,
        freshness: js.int,
        message: js.int,
        feasibility: js.int,
        format: js.int,
        culture: js.int,
      }),
      strengthsRu: js.str,
      risksRu: js.str,
      mustFix: js.arr(js.str),
    })
  ),
});

export const PITCH_SCORE_RU: Record<string, string> = {
  story: "история",
  emotion: "эмоция",
  freshness: "свежесть",
  message: "мысль без морали",
  feasibility: "можно снять",
  format: "полный выпуск",
  culture: "правда жизни",
};

const PITCH_COUNT = 4;
const PITCHES_SHOWN = 3;

export function buildPitchPrompt(brief: WritersRoomBrief, opts: { ownerNote?: string; previousTitles?: string[] } = {}): string {
  return `Ты ведёшь комнату сценаристов студии «В Узбекистане всё солнечно». Задача этого шага — предложить владельцу ${PITCH_COUNT} РАЗНЫХ сюжета на выбор. Студийная библия (тон, ремесло, постановка, реквизит, карточки героев, стандарт) — в системных инструкциях.

ЗАДАНИЕ
${briefBlock(brief)}
${opts.ownerNote ? `\nПОЖЕЛАНИЕ ВЛАДЕЛЬЦА К НОВЫМ СЮЖЕТАМ: ${opts.ownerNote}\n` : ""}${opts.previousTitles?.length ? `\nЭти сюжеты владелец уже видел и не выбрал — не повторяй их и их ходы: ${opts.previousTitles.join("; ")}\n` : ""}
Каждый сюжет — полноценный выпуск этого формата (не одна сценка и не один момент): завязка → развитие → поворот → развязка, с ценой выбора героя. Цепляюще, небанально, без морали, правдиво для сегодняшнего Узбекистана, в выбранной подаче. Сюжеты должны отличаться ходом, героями или жанром (сценка, спор, расследование, неловкая ситуация, тёплая история).
Учитывай материалы и факты владельца: используй их как основу, но рассказывай историю, а не пересказывай документ.
Каждый сюжет должно быть реально снять нашей видеомоделью: 1–2 места, до четырёх людей в кадре, действия из словаря, мало реквизита.

Поля каждого сюжета:
- titleRu — короткое название;
- logline — одна фраза «герой хочет …, но …, и тогда …»;
- synopsisRu — пересказ по-человечески, 5–8 предложений, как другу: что происходит от первой секунды до последней и чем заканчивается;
- beatsRu — 4–7 ключевых моментов по порядку, каждый — что зритель видит и слышит (с главной репликой);
- heroesRu — кто герои (по именам из карточек) и почему именно они; эпизодические люди, если нужны;
- placesRu — где происходит и как выглядит место;
- feelingRu — что зритель почувствует и поймёт в конце;
- whyFreshRu — почему это не банально и почему зритель из задания досмотрит и перешлёт;
- heroId, partnerId (точные ID или пустая строка), want, obstacle, choice, visibleTurn, howViewerGetsMessage, whyNotPreachy, locationIdea — как в замысле.`;
}

export function buildPitchReviewPrompt(brief: WritersRoomBrief, pitches: StoryPitch[]): string {
  return `Ты независимый редактор-критик. Сюжеты предлагал другой автор; оцени каждый честно — владельцу покажут только сильные. Мерило — студийная библия в системных инструкциях.

ЗАДАНИЕ
${briefBlock(brief)}

СЮЖЕТЫ
${pitches.map((p, i) => `#${i} «${p.titleRu}»\n${p.logline}\n${p.synopsisRu}\nМоменты: ${p.beatsRu.join(" | ")}\nГерои: ${p.heroesRu}\nМесто: ${p.placesRu}`).join("\n\n")}

Для каждого сюжета (index — номер с #) оценки 1–5:
- story — желание, препятствие, выбор с ценой, поворот, развязка;
- emotion — зацепит ли, будет ли смешно, тревожно, трогательно; захочется ли переслать;
- freshness — не первая идея, не банальность, не школьная сценка;
- message — мысль понятна без морали;
- feasibility — можно ли снять нашей моделью: 1–2 места, до четырёх людей в кадре, простые крупные действия, мало реквизита;
- format — это полноценный выпуск нужной длины, а не одна сценка;
- culture — правдиво и уважительно для сегодняшнего Узбекистана, герои ведут себя по карточкам.
strengthsRu — сильная сторона одной фразой; risksRu — главный риск одной фразой; mustFix — конкретные правки (пусто, если сюжет сильный).`;
}

function toPitch(raw: Partial<StoryPitch>): StoryPitch {
  const s = (v: unknown) => String(v ?? "").trim();
  const heroId = getCharacterById(s(raw.heroId) || "P07").id;
  return {
    titleRu: s(raw.titleRu) || s(raw.logline).slice(0, 60),
    logline: s(raw.logline),
    synopsisRu: s(raw.synopsisRu),
    beatsRu: (Array.isArray(raw.beatsRu) ? raw.beatsRu : []).map(s).filter(Boolean).slice(0, 8),
    heroesRu: s(raw.heroesRu),
    placesRu: s(raw.placesRu),
    feelingRu: s(raw.feelingRu),
    whyFreshRu: s(raw.whyFreshRu),
    heroId,
    partnerId: s(raw.partnerId) && isKnownCharacterId(s(raw.partnerId)) ? getCharacterById(s(raw.partnerId)).id : undefined,
    want: s(raw.want),
    obstacle: s(raw.obstacle),
    choice: s(raw.choice),
    visibleTurn: s(raw.visibleTurn),
    howViewerGetsMessage: s(raw.howViewerGetsMessage),
    whyNotPreachy: s(raw.whyNotPreachy),
    locationIdea: s(raw.locationIdea),
  };
}

type RawReview = { index?: number; scores?: Record<string, number>; strengthsRu?: string; risksRu?: string; mustFix?: string[] };

function toReview(r: RawReview | undefined, revised: boolean): NonNullable<StoryPitch["review"]> {
  const scores = Object.fromEntries(
    Object.keys(PITCH_SCORE_RU).map((k) => [k, Math.max(1, Math.min(5, Math.round(Number(r?.scores?.[k]) || 3)))])
  );
  const mustFix = (r?.mustFix ?? []).map((m) => String(m).trim()).filter(Boolean).slice(0, 6);
  return {
    scores,
    strengthsRu: String(r?.strengthsRu ?? "").trim(),
    risksRu: String(r?.risksRu ?? "").trim(),
    mustFix,
    passed: Object.values(scores).every((v) => v >= 4) && mustFix.length === 0,
    revised,
  };
}

const PITCH_SYSTEM =
  "Ты главный сценарист короткой анимации уровня лучших взрослых мультсериалов. Пишешь цепляющие, логичные, небанальные истории без морализаторства и рассказываешь их живым человеческим языком.";

/**
 * Several full stories for the owner to choose from. The critic scores each;
 * the weak ones are rewritten once and scored again; the strongest are shown.
 */
export async function generatePitches(
  brief: WritersRoomBrief,
  opts: { ownerNote?: string; previousTitles?: string[] } = {}
): Promise<{ pitches: StoryPitch[]; usage: ThinkingUsage; model: string }> {
  const standard = await loadEditorialStandardFull();
  const tone = (await loadToneGuide()).text;
  const bible = buildStudioBible(standard, buildWriterCastCatalog(STUDIO_CAST), tone, loadDefectLessons());
  let usage: ThinkingUsage = ZERO_USAGE;

  const write = async (prompt: string) => {
    const res = await runThinkingJson<{ pitches?: Array<Partial<StoryPitch>> }>({
      role: "pitches",
      sharedContext: bible,
      system: PITCH_SYSTEM,
      prompt,
      schema: PITCHES_SCHEMA,
      effort: WRITERS_EFFORT,
      maxTokens: 32000,
    });
    usage = addUsage(usage, res.usage);
    return { pitches: (res.data.pitches ?? []).map(toPitch).filter((p) => p.synopsisRu), model: modelLabel(res) };
  };
  const review = async (list: StoryPitch[]) => {
    const res = await runThinkingJson<{ reviews?: RawReview[] }>({
      role: "pitch_review",
      sharedContext: bible,
      system: CRITIC_SYSTEM,
      prompt: buildPitchReviewPrompt(brief, list),
      schema: PITCH_REVIEW_SCHEMA,
      effort: WRITERS_EFFORT,
      maxTokens: 16000,
    });
    usage = addUsage(usage, res.usage);
    return res.data.reviews ?? [];
  };

  const first = await write(buildPitchPrompt(brief, opts));
  let pitches = first.pitches.slice(0, PITCH_COUNT);
  if (pitches.length === 0) throw new Error("Комната сценаристов не вернула ни одного сюжета.");
  const reviews = await review(pitches);
  pitches = pitches.map((p, i) => ({ ...p, review: toReview(reviews.find((r) => r.index === i) ?? reviews[i], false) }));

  // The weak ones are rewritten once with the critic's notes, then scored again.
  const weak = pitches.map((p, i) => ({ p, i })).filter(({ p }) => !p.review?.passed);
  if (weak.length > 0) {
    const fix = await write(
      `${buildPitchPrompt(brief, opts)}\n\nПЕРЕПИШИ ТОЛЬКО ЭТИ ${weak.length} СЮЖЕТА по замечаниям критика (верни ровно ${weak.length}, в том же порядке; можно заменить сюжет новым, если его не спасти):\n${weak
        .map(({ p }, k) => `${k + 1}. «${p.titleRu}»: ${p.logline}\nЗамечания: ${[...(p.review?.mustFix ?? []), p.review?.risksRu].filter(Boolean).join("; ")}`)
        .join("\n")}`
    );
    const rewritten = fix.pitches.slice(0, weak.length);
    if (rewritten.length > 0) {
      const rr = await review(rewritten);
      rewritten.forEach((p, k) => {
        const old = pitches[weak[k].i];
        const next = { ...p, review: toReview(rr.find((r) => r.index === k) ?? rr[k], true) };
        // Keep the better of the two versions.
        const mean = (x: StoryPitch) => Object.values(x.review?.scores ?? {}).reduce((a, b) => a + b, 0);
        pitches[weak[k].i] = mean(next) >= mean(old) ? next : old;
      });
    }
  }

  const mean = (x: StoryPitch) => Object.values(x.review?.scores ?? {}).reduce((a, b) => a + b, 0) / 7;
  const ranked = [...pitches].sort((a, b) => Number(b.review?.passed) - Number(a.review?.passed) || mean(b) - mean(a));
  return { pitches: ranked.slice(0, PITCHES_SHOWN), usage, model: first.model };
}

export async function generateScriptAndCast(
  brief: WritersRoomBrief,
  /** The story the owner chose among pitches, and their words with the choice. */
  chosen: { pitch?: StoryPitch; ownerNote?: string } = {}
): Promise<ScriptGenerationResult> {
  const standard = await loadEditorialStandardFull();
  const tone = (await loadToneGuide()).text;
  const bible = buildStudioBible(standard, buildWriterCastCatalog(STUDIO_CAST), tone, loadDefectLessons());
  let usage: ThinkingUsage = ZERO_USAGE;
  const longShots = hasLongShots(brief);
  const maxSeconds = maxShotSeconds(brief);
  // Props are checked against the maps of the script being checked (set below).
  let mapsRaw: unknown;
  const issuesOf = (sc: SceneItem[]) => scriptIssues(resolveFormat(brief).kind, sc, longShots, normalizeSceneMaps(mapsRaw, sc), brief.facts);

  // 1. Concepts — or the story the owner chose among pitches.
  // One writer pass by default (owner, 2026-12-14): no separate concept call; STUDIO_WRITERS_ROOM=full brings it back.
  const conceptParsed: { concepts?: StoryConcept[]; chosenIndex?: number; choiceReason?: string } = chosen.pitch
    ? { concepts: [chosen.pitch], chosenIndex: 0, choiceReason: "Сюжет выбран владельцем из предложенных." }
    : !writersRoomFull()
    ? { concepts: [{ logline: brief.topic, heroId: "MADINA", want: brief.coreMessage ?? "", obstacle: "", choice: "", visibleTurn: "",
        howViewerGetsMessage: brief.coreMessage ?? "", whyNotPreachy: "", locationIdea: "" }], chosenIndex: 0, choiceReason: "Один проход сценариста: замысел — тема заказа." }
    : await (async () => {
        const conceptRes = await runThinkingJson<{
          concepts?: StoryConcept[];
          chosenIndex?: number;
          choiceReason?: string;
        }>({
          role: "concepts",
          sharedContext: bible,
          system:
            "Ты главный сценарист короткой анимации уровня лучших взрослых мультсериалов. Пишешь цепляющие, логичные, небанальные истории без морализаторства.",
          prompt: buildConceptPrompt(brief),
          schema: CONCEPTS_SCHEMA,
          effort: WRITERS_EFFORT,
          maxTokens: 16000,
        });
        usage = addUsage(usage, conceptRes.usage);
        return conceptRes.data;
      })();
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
  // Only the people of this story: the section is titled "cards of this
  // episode's heroes". The hosts' cards (and their voices for narration) are
  // in the casting catalog of the bible; repeating them here told the writer and
  // the critic that Masha and Madina were in an episode they were not in.
  const castIds = [concept.heroId, concept.partnerId].filter(
    (x): x is string => Boolean(x)
  );
  const dossiers = dossiersFor(castIds);

  type ParsedScript = {
    sceneMaps?: unknown;
    extras?: unknown;
    titleRu?: string;
    titleUz?: string;
    hookRu?: string;
    hookUz?: string;
    openingOptions?: string[];
    ambience?: string;
    scenes?: RawScene[];
  };

  // 2. Script. A revision gets the script the critic read and edits it in
  // place: without it the writer wrote a new script from the notes, the notes
  // ("shot 3: …") no longer matched, and every round brought new problems.
  const writeScript = async (notes: string[], current?: ParsedScript) => {
    const res = await runThinkingJson<ParsedScript>({
      role: notes.length > 0 ? "script_revision" : "script",
      sharedContext: bible,
      system: SCRIPT_SYSTEM,
      prompt: `${current ? "ПРАВКА СЦЕНАРИЯ ПО ЗАМЕЧАНИЯМ КРИТИКА. Ниже задание, поля и текущий сценарий: исправь в нём то, что затрагивают замечания, остальное верни без изменений. Новый сценарий с нуля не пиши.\n\n" : ""}${buildScriptPrompt(brief, concept, dossiers, notes)}${
        current
          ? `\n\nТЕКУЩИЙ СЦЕНАРИЙ (JSON) — именно его прочитал критик. Исправь в нём то, что затрагивают замечания, и всё, что от этого зависит (субтитры, stagingRu, shotPlan, карты сцен); остальное верни без изменений.\n${JSON.stringify(current)}`
          : ""
      }${
        chosen.ownerNote ? `\n\nПОЖЕЛАНИЕ ВЛАДЕЛЬЦА К ВЫБРАННОМУ СЮЖЕТУ (обязательно учти): ${chosen.ownerNote}` : ""
      }${
        chosen.pitch
          ? `\n\nПЕРЕСКАЗ ВЫБРАННОГО СЮЖЕТА — держись его ходов и ключевых моментов:\n${chosen.pitch.synopsisRu}\nКлючевые моменты: ${chosen.pitch.beatsRu.join(" | ")}`
          : ""
      }`,
      schema: SCRIPT_SCHEMA,
      effort: WRITERS_EFFORT,
      maxTokens: 64000,
    });
    usage = addUsage(usage, res.usage);
    return res;
  };

  // Extras get episode-unique ids before the scenes are read.
  let extras: EpisodeExtra[] = [];
  const readScript = (p: ParsedScript) => {
    const ex = normalizeExtras(p.extras, brief.extrasNamespace ?? "EP");
    const renamed = renameExtraIds({ scenes: p.scenes ?? [], sceneMaps: p.sceneMaps }, ex.idMap);
    return { extras: ex.extras, scenes: normalizeScenes(renamed.scenes, brief.topic, { maxSeconds }), sceneMaps: renamed.sceneMaps };
  };

  let scriptRes = await writeScript([]);
  let parsed = scriptRes.data;
  let read = readScript(parsed);
  let scenes = read.scenes;
  extras = read.extras;
  mapsRaw = read.sceneMaps;
  if (scenes.length === 0) {
    throw new Error("Сценарист не вернул ни одного кадра.");
  }

  // 3. Writer and critic work together: the critic checks content and
  // feasibility shot by shot; the writer revises; at most two rounds.
  let critique: ScriptCritique | undefined;
  // Writer and critic finish the script together; the owner sees it only if
  // it does not converge (approve + no automatic check left) in three rounds.
  // Critic rounds only with STUDIO_WRITERS_ROOM=full (owner, 2026-12-14: one pass).
  const MAX_ROUNDS = writersRoomFull() ? 3 : 0;
  try {
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const critRes = await runThinkingJson<Partial<ScriptCritique>>({
        role: "critique",
        sharedContext: bible,
        system: CRITIC_SYSTEM,
        prompt: buildCritiquePrompt(brief, concept, buildScriptDigest(scenes), dossiers, {
          maps: normalizeSceneMaps(mapsRaw, scenes),
          extras,
          pitch: chosen.pitch,
        }),
        schema: CRITIQUE_SCHEMA,
        effort: WRITERS_EFFORT,
        maxTokens: 16000,
      });
      usage = addUsage(usage, critRes.usage);
      const wasRevised = critique?.revised ?? false;
      critique = toCritique(critRes.data, wasRevised, round);
      const formatIssues = issuesOf(scenes);
      if (formatIssues.length > 0) {
        critique.verdict = "revise";
        critique.mustFix = Array.from(new Set([...formatIssues, ...critique.mustFix])).slice(0, 12);
      }
      if (critique.verdict !== "revise" || critique.mustFix.length === 0 || round === MAX_ROUNDS) break;
      const revisedRes = await writeScript(critique.mustFix, parsed);
      const revisedRead = readScript(revisedRes.data);
      if (revisedRead.scenes.length === 0) break;
      scriptRes = revisedRes;
      parsed = revisedRes.data;
      scenes = revisedRead.scenes;
      extras = revisedRead.extras;
      read = revisedRead;
      mapsRaw = revisedRead.sceneMaps;
      critique.revised = true;
      // Applied; the next round reports only what remains.
      critique.mustFix = [];
    }
  } catch {
    // Critic is advisory: a quota error here must not lose the written script.
  }
  // Whatever happened above, a remaining format or tone problem is shown to the owner.
  const remaining = issuesOf(scenes);
  if (remaining.length > 0) {
    critique = critique ?? {
      verdict: "revise",
      scores: { story: 3, messageWithoutMoral: 3, characterTruth: 3, dialogue: 3, filmability: 3, facts: 3, tone: 3, continuity: 3, readability: 3 },
      mustFix: [],
      revised: false,
      checkedAt: new Date().toISOString(),
    };
    critique.verdict = "revise";
    critique.mustFix = Array.from(new Set([...remaining, ...critique.mustFix])).slice(0, 12);
  }
  const sceneMaps = normalizeSceneMaps(read.sceneMaps, scenes);
  const converged = Boolean(critique && critique.verdict === "approve" && remaining.length === 0);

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
    scriptModel: modelLabel(scriptRes),
    ambience: normalizeAmbience(parsed.ambience),
    sceneMap: sceneMaps[0],
    sceneMaps,
    extras,
    converged,
    inputTokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
    outputTokens: usage.outputTokens,
    usage,
  };
}


export interface OwnerRevisionResult {
  scenes: SceneItem[];
  titleRu: string;
  titleUz: string;
  hookRu: string;
  hookUz: string;
  ambience: string;
  sceneMap: SceneMap;
  sceneMaps: SceneMap[];
  extras: EpisodeExtra[];
  scriptModel: string;
  scriptCritique?: ScriptCritique;
  inputTokens: number;
  outputTokens: number;
  usage: ThinkingUsage;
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
  sceneMap?: SceneMap;
  sceneMaps?: SceneMap[];
  extras?: EpisodeExtra[];
  instruction: string;
}): Promise<OwnerRevisionResult> {
  registerEpisodeExtras(params.extras);
  const longShots = hasLongShots(params.brief);
  const maxSeconds = maxShotSeconds(params.brief);
  const standard = await loadEditorialStandardFull();
  const tone = (await loadToneGuide()).text;
  const castIds = Array.from(
    new Set([
      params.concept.heroId,
      params.concept.partnerId,
      ...params.currentScenes.flatMap((s) => [s.characterId, ...s.visibleIds]),
    ].filter((x): x is string => Boolean(x)))
  );
  const dossiers = dossiersFor(castIds);
  const bible = buildStudioBible(standard, buildWriterCastCatalog(STUDIO_CAST), tone, loadDefectLessons());
  // Extras keep their episode ids in the JSON the writer edits; new ones get ids below.
  const current = {
    titleRu: params.titleRu,
    titleUz: params.titleUz,
    hookRu: params.hookRu,
    hookUz: params.hookUz,
    ambience: params.ambience ?? "none",
    sceneMaps: params.sceneMaps ?? [params.sceneMap ?? normalizeSceneMap(undefined, params.currentScenes)],
    extras: params.extras ?? [],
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
      sfxCues: s.sfxCues,
      ruNarration: s.ruNarration,
      uzNarration: s.uzNarration,
      ruSubtitle: s.ruSubtitle,
      uzSubtitle: s.uzSubtitle,
      replyCharacterId: s.replyCharacterId ?? "",
      replyRu: s.replyRu ?? "",
      replyUz: s.replyUz ?? "",
      deliveryEn: s.deliveryEn ?? "",
      replyDeliveryEn: s.replyDeliveryEn ?? "",
      lineAtSec: s.lineAtSec ?? 0,
      targetSeconds: s.targetSeconds,
      cutReason: s.cutReason ?? "",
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
- Все поля обязательны; если поле не нужно, верни пустую строку или пустой список.
- Сохрани формат выпуска и правила ремесла из студийной библии. Если правка им противоречит (например, просит вставить мораль), выполни её максимально бережно и тонко.

ЗАДАНИЕ
${briefBlock(params.brief)}

ЗАМЫСЕЛ
${JSON.stringify(params.concept, null, 2)}

ТЕКУЩИЙ СЦЕНАРИЙ (JSON)
${JSON.stringify(current, null, 2)}

КАРТОЧКИ ГЕРОЕВ ЭТОГО ВЫПУСКА (подробно)
${dossiers}`;

  let usage: ThinkingUsage = ZERO_USAGE;
  type Parsed = {
    sceneMaps?: unknown;
    extras?: unknown;
    titleRu?: string;
    titleUz?: string;
    hookRu?: string;
    hookUz?: string;
    ambience?: string;
    scenes?: RawScene[];
  };
  const callWriter = async (extraNotes: string[]) => {
    const r = await runThinkingJson<Parsed>({
      role: "owner_revision",
      sharedContext: bible,
      system:
        "Ты сценарист и режиссёр-постановщик рисованной анимации. Вносишь правки владельца точно и бережно, не ломая остальное.",
      prompt:
        extraNotes.length > 0
          ? `${prompt}\n\nПРЕДЫДУЩИЙ ВАРИАНТ НЕ ПРОШЁЛ ПРОВЕРКУ ФОРМАТА — исправь:\n${extraNotes.map((n) => `- ${n}`).join("\n")}`
          : prompt,
      schema: SCRIPT_SCHEMA,
      effort: WRITERS_EFFORT,
      maxTokens: 64000,
    });
    usage = addUsage(usage, r.usage);
    return r;
  };
  let mapsRaw: unknown = params.sceneMaps ?? (params.sceneMap ? [params.sceneMap] : undefined);
  const issuesOf = (sc: SceneItem[]) => scriptIssues(resolveFormat(params.brief).kind, sc, longShots, normalizeSceneMaps(mapsRaw, sc), params.brief.facts);
  // Extras already in the episode keep their ids; new ones get episode ids.
  const readParsed = (p: Parsed) => {
    const kept = (Array.isArray(p.extras) ? (p.extras as EpisodeExtra[]) : []).filter((e) => params.extras?.some((x) => x.id === e?.id));
    const fresh = normalizeExtras(
      (Array.isArray(p.extras) ? (p.extras as Array<{ id?: string }>) : []).filter((e) => !params.extras?.some((x) => x.id === e?.id)),
      params.brief.extrasNamespace ?? "EP"
    );
    const keptFull = (params.extras ?? []).filter((x) => kept.some((k) => k.id === x.id));
    registerEpisodeExtras(keptFull);
    const renamed = renameExtraIds({ scenes: p.scenes ?? [], sceneMaps: p.sceneMaps }, fresh.idMap);
    return {
      extras: [...keptFull, ...fresh.extras],
      scenes: normalizeScenes(renamed.scenes, params.brief.topic, { maxSeconds }),
      sceneMaps: renamed.sceneMaps,
    };
  };
  let res = await callWriter([]);
  let parsed = res.data;
  let read = readParsed(parsed);
  let scenes = read.scenes;
  if (scenes.length === 0) {
    throw new Error("Сценарист не вернул сценарий после правки.");
  }
  mapsRaw = read.sceneMaps ?? mapsRaw;
  // One automatic pass if the format is broken (too few shots or seconds).
  const firstIssues = issuesOf(scenes);
  if (firstIssues.length > 0) {
    try {
      const second = await callWriter(firstIssues);
      const r2 = readParsed(second.data);
      const secondIssues = issuesOf(r2.scenes);
      if (r2.scenes.length > 0 && secondIssues.length < firstIssues.length) {
        res = second;
        parsed = second.data;
        read = r2;
        scenes = r2.scenes;
        mapsRaw = r2.sceneMaps ?? mapsRaw;
      }
    } catch {
      // keep the first version; the format issue is reported below
    }
  }

  let critique: ScriptCritique | undefined;
  try {
    const critRes = await runThinkingJson<Partial<ScriptCritique>>({
      role: "critique",
      sharedContext: bible,
      system: CRITIC_SYSTEM,
      prompt: buildCritiquePrompt(params.brief, params.concept, buildScriptDigest(scenes), dossiers, {
        maps: normalizeSceneMaps(mapsRaw, scenes),
        extras: read.extras,
      }),
      schema: CRITIQUE_SCHEMA,
      effort: WRITERS_EFFORT,
      maxTokens: 16000,
    });
    usage = addUsage(usage, critRes.usage);
    critique = toCritique(critRes.data, false);
  } catch {
    critique = undefined;
  }
  const formatIssues = issuesOf(scenes);
  if (formatIssues.length > 0 && critique) {
    critique.verdict = "revise";
    critique.mustFix = Array.from(new Set([...formatIssues, ...critique.mustFix])).slice(0, 12);
  }
  const sceneMaps = normalizeSceneMaps(read.sceneMaps ?? params.sceneMaps ?? (params.sceneMap ? [params.sceneMap] : undefined), scenes);

  return {
    scenes,
    titleRu: parsed.titleRu || params.titleRu,
    titleUz: parsed.titleUz || params.titleUz,
    hookRu: parsed.hookRu || params.hookRu,
    hookUz: parsed.hookUz || params.hookUz,
    ambience: normalizeAmbience(parsed.ambience ?? params.ambience),
    sceneMap: sceneMaps[0],
    sceneMaps,
    extras: read.extras,
    scriptModel: modelLabel(res),
    scriptCritique: critique,
    inputTokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
    outputTokens: usage.outputTokens,
    usage,
  };
}
