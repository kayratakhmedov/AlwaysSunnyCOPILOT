import { factCheckOn } from "./factMode.js";
import { editRhythmIssues } from "./editRhythm.js";
import { avoidForWriter, hookWarmupIssues, repetitionIssues, type EpisodeLines } from "./scriptQa.js";
import { js, modelLabel, runThinkingJson } from "./llm.js";
import { brand } from "./brand.js";
import { isFemaleCharacter, STUDIO_CAST } from "./cast.js";
import { packFor, PACK_EMOTIONS, type PackEmotion } from "./castPack.js";
import { faceLockViolations, textInArtViolations } from "./faceLock.js";
import { AMBIENCE_VOCABULARY, missingLibraryTagsSync, SFX_VOCABULARY, type AmbienceTag } from "./soundDesign.js";
import { captionChunks, lineWords, proportionalWords } from "./wordTiming.js";
import { captionSafeIssues, safeFocusBox } from "./safeZone.js";
import { wrapSubtitleLines } from "./editorialRules.js";
import { detectToneViolations, LIVE_SPEECH_RULES, MOCKERY_PATTERNS, sensitiveTopicHits, STEREOTYPE_MISSION } from "./tone.js";
import type { CharacterCard, SceneItem, VideoOrder } from "./types.js";

const cuts = ["hold", "wide_detail", "detail_wide", "reaction", "motion"] as const;
type Cut = typeof cuts[number];

/**
 * The six parts of an explainer (owner's brief «План Б»), in this order:
 * hook (Character 1 says the stereotype, Character 2 breaks it with a
 * question), stake, fact anchor, household math, conclusion (shell vs
 * substance), discussion fork (an open question, optionally looping to the
 * first frame). Universal: no topic is hard-coded anywhere.
 */
/** The hook (stereotype + counter-question) is heard within the first 5 s (owner's brief). */
export const HOOK_MAX_SPOKEN_SEC = 5;
export const BEATS = ["hook", "stake", "fact", "math", "conclusion", "fork"] as const;
export type Beat = typeof BEATS[number];
const BEAT_RU: Record<Beat, string> = {
  hook: "хук", stake: "ставка", fact: "факт-якорь", math: "бытовая математика", conclusion: "вывод: сохранить или пересчитать", fork: "развилка",
};

/** Episode length (owner, 2026-12-12): the story decides, within 45–115 s. */
export const EPISODE_MIN_SEC = 45;
export const EPISODE_MAX_SEC = 115;
/** One view on screen: 2–3 s, as in the references (median plan 1.5–2.2 s, no still longer than 3 s). */
function isPair(cut: Cut) { return cut === "wide_detail" || cut === "detail_wide" || cut === "reaction"; }
/** A wide view and a close view of one subject: the close one is a macro illustration of its own. */
export function isDetailPair(cut: string) { return cut === "wide_detail" || cut === "detail_wide"; }
const SINGLE_VIEW = [2, 3] as const;
const PAIR_VIEWS = [4, 6] as const;
/** Syllables a second of the studio's Azure voices at a normal pace (RU ≈ 5.5, UZ ≈ 5). */
export const SYLLABLES_PER_SEC = 5.2;
const SYLLABLE = /[аеёиоуыэюяaeiou]/giu;
/** Expected seconds of speech for a line (before voicing; the edit then follows the real recording). */
export function spokenSecondsEstimate(text?: string): number {
  const digits = ((text ?? "").match(/\d/g) ?? []).length * 1.5;
  return ((text ?? "").match(SYLLABLE) ?? []).length / SYLLABLES_PER_SEC + digits / SYLLABLES_PER_SEC;
}
/** Expected episode length: the longer language of each line, 0.13 s between lines, the dramatic pause. */
export function episodeSecondsEstimate(scenes: SceneItem[]): number {
  return scenes.reduce((t, s, i) => t + Math.max(spokenSecondsEstimate(s.ruNarration), spokenSecondsEstimate(s.uzNarration))
    + (i ? (s.editorialPanel?.pauseBefore ? DRAMATIC_PAUSE_SEC : 0.13) : 0), 0);
}

/** Pause before the twist (owner's brief): one per episode. */
export const DRAMATIC_PAUSE_SEC = 2.2;

export interface EditorialPanel {
  cut: Cut;
  focusX: number;
  focusY: number;
  emotion: PackEmotion;
  fact: number;
  figure?: string;
  /** Last panel only: returns to the first illustration and ends on its opening frame, so the short replays seamlessly. Costs no new art. */
  loop?: boolean;
  /** Which part of the six the panel belongs to. Older boards have none. */
  beat?: Beat;
  /** 1 — the character who voices the stereotype, 2 — the one who breaks it. */
  speaker?: 1 | 2;
  /** A held silence of DRAMATIC_PAUSE_SEC before this panel's line (the twist). At most one per episode. */
  pauseBefore?: boolean;
  /**
   * Pair cuts only: the close view is its own macro illustration (shallow
   * depth of field, blurred backdrop), not a crop of the wide one — a crop
   * enlarges a detail the model drew small. Older boards have none and crop.
   */
  detailEn?: string;
  /**
   * A meaningful label on a document, sign or screen in the picture (RU / UZ,
   * up to SIGN_MAX_CHARS). The image model draws the surface blank; the edit
   * lays the label over it in the brand font, so no model ever spells it.
   */
  signRu?: string;
  signUz?: string;
  /** Composition of the picture: the opening alternates the three (reference: 8 set-ups before the explanation). */
  framing?: Framing;
  /** The place's room sound under this panel (sound/library/ambience_<tag>.wav). */
  ambience?: AmbienceTag;
}

export const FRAMINGS = ["close", "wide", "over_shoulder"] as const;
export type Framing = (typeof FRAMINGS)[number];
/** What each framing asks of the image model. */
export const FRAMING_EN: Record<Framing, string> = {
  close: "Composition: a close view of the subject filling most of the frame.",
  wide: "Composition: a wide view of the whole scene, the subject readable in it.",
  over_shoulder: "Composition: over-the-shoulder view, a softly blurred shoulder and back of a generic person in the near foreground (no face), the subject sharp beyond it.",
};

/** Length the owner chose for the episode (order.lengthMode); none means the writer picks within the format's bounds. */
export const LENGTH_MODES = { short: [45, 65], deep: [85, 115] } as const;
export type LengthMode = keyof typeof LENGTH_MODES;
export function episodeRange(mode?: LengthMode): [number, number] {
  return mode && LENGTH_MODES[mode] ? [...LENGTH_MODES[mode]] as [number, number] : [EPISODE_MIN_SEC, EPISODE_MAX_SEC];
}

interface Board {
  titleRu: string;
  titleUz: string;
  /** The whole story in two sentences: what is at stake, and how it ends. */
  conflictRu: string;
  payoffRu: string;
  /** Cast ids from the studio pool (cast/cards): who voices the stereotype, who breaks it. */
  stereotypeId?: string;
  counterId?: string;
  /** The object of the dispute in English (smartphone, wedding invitation, rent contract): in the first picture. */
  subjectEn?: string;
  /** 3–5 titles as a life situation or a pain («Когда…», «Ловушка…»), RU and UZ. */
  titlesRu?: string[];
  titlesUz?: string[];
  panels: Array<Omit<EditorialPanel, "speaker"> & {
    ru: string; uz: string; imageEn: string; stagingRu: string;
    seconds: number; sfx: string; speaker?: number;
  }>;
}

const schema = js.obj({
  titleRu: js.str, titleUz: js.str, conflictRu: js.str, payoffRu: js.str,
  stereotypeId: js.str, counterId: js.str,
  subjectEn: js.str, titlesRu: js.arr(js.str), titlesUz: js.arr(js.str),
  panels: js.arr(js.obj({
    beat: js.oneOf(BEATS), speaker: js.int,
    ru: js.str, uz: js.str, imageEn: js.str, stagingRu: js.str, seconds: js.int,
    cut: js.oneOf(cuts), focusX: js.num, focusY: js.num, emotion: js.oneOf(PACK_EMOTIONS),
    fact: js.int, sfx: js.str, figure: js.str, loop: js.bool, pauseBefore: js.bool, detailEn: js.str, signRu: js.str, signUz: js.str,
    framing: js.oneOf(FRAMINGS), ambience: js.oneOf(AMBIENCE_VOCABULARY),
  })),
});

/**
 * Who may argue on screen: the supporting heroes of the pool that have an
 * approved model sheet (their heads appear in reactions and on the cover).
 * Read from cast/cards at start: replacing a hero is a data change.
 */
export function duoRoster(cast: CharacterCard[] = STUDIO_CAST, duoIds?: readonly string[]): CharacterCard[] {
  // The owner's pair wins over the pool (a host such as MADINA may argue too); each needs a card and a sheet.
  if (duoIds?.length) return duoIds.map((id) => cast.find((c) => c.id === id)).filter((c): c is CharacterCard => !!c && !!packFor(c.id));
  return cast.filter((c) => c.kind === "supporting" && packFor(c.id));
}

/** The owner's pair is usable: two different heroes, each with a card and a sheet. Empty when fine. */
export function duoPairIssues(duoIds: readonly string[] | undefined, cast: CharacterCard[] = STUDIO_CAST): string[] {
  if (!duoIds) return [];
  if (duoIds.length !== 2 || duoIds[0] === duoIds[1]) return ["Пара героев — два разных id."];
  const missing = duoIds.filter((id) => !duoRoster(cast, [id]).length);
  return missing.length ? [`Нет карточки или листа эмоций: ${missing.join(", ")}.`] : [];
}

function castName(id: string): { ru: string; uz: string } {
  const c = STUDIO_CAST.find((x) => x.id === id);
  return c ? { ru: c.nameRu, uz: c.nameUz } : { ru: id, uz: id };
}

export function toEditorialScenes(board: Board): SceneItem[] {
  if (!Array.isArray(board.panels) || !board.panels.length) throw Error("Сценарист вернул пустую раскадровку.");
  const first = board.panels[0];
  const last = board.panels.length - 1;
  // A board without a duo (older orders, tests) keeps the channel narrator.
  const duo = board.stereotypeId && board.counterId ? [board.stereotypeId.trim(), board.counterId.trim()] as const : undefined;
  return board.panels.map((raw, index) => {
    // A loop is the last panel coming back to the first picture: same art, same opening frame.
    // Not after a macro pair: the episode opens on its close-up, which the wide art cannot land on.
    const loop = index === last && index > 0 && raw.loop === true && first.cut !== "reaction" && first.cut !== "motion" && !(isDetailPair(first.cut) && first.detailEn?.trim());
    const p = loop ? { ...raw, cut: "hold" as Cut, imageEn: first.imageEn, focusX: first.focusX, focusY: first.focusY, figure: first.figure, fact: first.fact, signRu: first.signRu, signUz: first.signUz } : raw;
    const speaker = raw.speaker === 1 || raw.speaker === 2 ? raw.speaker : undefined;
    const id = duo && speaker ? duo[speaker - 1] : "MASHA";
    const name = duo ? castName(id) : { ru: "Маша", uz: "Masha" };
    return {
      index, characterId: id, characterNameRu: name.ru, characterNameUz: name.uz,
      visibleIds: p.cut === "reaction" ? [id] : index === 0 && duo ? [...duo] : [],
      speakerRuId: id, speakerUzId: duo ? id : "MADINA",
      speechType: duo ? "off_screen" : "narration", settingSheet: "study",
      sceneTitleRu: p.stagingRu, sceneTitleUz: p.uz, stagingRu: p.stagingRu,
      visualDirection: p.imageEn, action: p.stagingRu, emotionBefore: "", emotionAfter: p.emotion,
      soundEvent: p.sfx, sfxTags: SFX_VOCABULARY.some(t => t === p.sfx) ? [p.sfx] : [],
      ruNarration: p.ru, ruSubtitle: p.ru, uzNarration: p.uz, uzSubtitle: p.uz, targetSeconds: p.seconds,
      editorialPanel: {
        cut: p.cut, focusX: p.focusX, focusY: p.focusY, emotion: p.emotion, fact: p.fact, figure: p.figure?.trim() || undefined,
        ...(loop ? { loop: true } : {}),
        ...(raw.beat && BEATS.includes(raw.beat) ? { beat: raw.beat } : {}),
        ...(speaker ? { speaker } : {}),
        ...(raw.pauseBefore ? { pauseBefore: true } : {}),
        ...(isDetailPair(p.cut) && raw.detailEn?.trim() ? { detailEn: raw.detailEn.trim() } : {}),
        ...(p.signRu?.trim() && p.signUz?.trim() ? { signRu: p.signRu.trim(), signUz: p.signUz.trim() } : {}),
        ...(FRAMINGS.includes(raw.framing as Framing) ? { framing: raw.framing } : {}),
        ...(AMBIENCE_VOCABULARY.includes(raw.ambience as AmbienceTag) ? { ambience: raw.ambience } : {}),
      },
    } as SceneItem;
  });
}

/** Panels that need their own art (a loop reuses the first illustration). */
export function paidIllustrations(scenes: SceneItem[]): number {
  return scenes.filter((s) => !s.editorialPanel?.loop).length + scenes.filter((s) => s.editorialPanel?.detailEn && !s.editorialPanel.loop).length;
}

/**
 * Calls to action the owner does not want (RU and UZ): subscribe, like, bell,
 * share, "our channel". A question for the comments is the format's ending
 * and is allowed.
 */
const CALL_TO_ACTION = /подпиш|подписыва|став(ьте|ь) лайк|лайкни|лайк(ом|и)?(?![а-яё])|поделись|поделитесь|перешл(и|ите)|жми(те)? на|колокольч|наш(ем|ег)о? канал|obuna|layk|ulash(ing|ingiz)|kanalimiz|kanalga|qo[ʻ'‘`]ng[ʻ'‘`]iroqcha/iu;

type Brief = Pick<VideoOrder, "topic" | "theses" | "coreMessage" | "verifiedFacts" | "durationMode" | "audience" | "editorialMode" | "viewerGoal" | "allowMotionInsert" | "lengthMode" | "duoIds">;

function topicWords(s: string): string[] {
  return (s.toLowerCase().match(/[а-яёa-z]{4,}/gu) ?? [])
    .filter(w => !/^(сдел|сним|ролик|корот|видео|сюжет|расск|покаж|выпус|объяс|почему|котор|этот|этого|такой|стереотип|разбер|миф)/.test(w))
    .map(w => w.slice(0, Math.max(4, w.length - 2)));
}


/** Spoken words (a dash or other punctuation is not a word). */
const words = (t?: string) => lineWords(t).length;

/** Executed for generated boards, owner revisions and approval, before purchasing artwork. */
/** Two heroes of one sex need at least this age gap to sound like two people (HD voices ignore SSML pace and pitch). */
export const DUO_MIN_AGE_GAP = 15;

/**
 * The argument must sound like two people. Azure HD voices take no SSML
 * pace or pitch, so only the voice itself tells the heroes apart: two of one
 * sex and close in age sound like one person talking to himself (second QA audit).
 */
export function duoVoiceIssues(scenes: SceneItem[]): string[] {
  const id = (n: 1 | 2) => scenes.find((s) => s.editorialPanel?.speaker === n)?.speakerRuId;
  const a = id(1), b = id(2);
  if (!a || !b) return [];
  const ca = STUDIO_CAST.find((c) => c.id === a), cb = STUDIO_CAST.find((c) => c.id === b);
  if (a === b) return ["Оба героя — один и тот же человек: спор ведут двое разных."];
  if (ca?.ageYears == null || cb?.ageYears == null) return [];
  if (isFemaleCharacter(a) === isFemaleCharacter(b) && Math.abs(ca.ageYears - cb.ageYears) < DUO_MIN_AGE_GAP)
    return [`Голоса героев ${a} и ${b} похожи (один пол, разница ${Math.abs(ca.ageYears - cb.ageYears)} лет): спор прозвучит как монолог. Возьмите героев разного пола или с разницей в возрасте от ${DUO_MIN_AGE_GAP} лет.`];
  return [];
}

/** Longest stretch one hero may speak without the other cutting in (reference: interruptions every 7–12 s). */
export const MAX_RUN_SEC = 12;
/** Opening ping-pong: this many changes of speaker within the first OPENING_SEC. */
export const OPENING_SEC = 20;
export const OPENING_TURNS = 3;
/** Closing aphorism: hero 2's last conclusion line, this many words at most. */
export const APHORISM_MAX_WORDS = 14;
/** Unique illustrations per second of episode: owner's floor 15 per 90 s, cost ceiling one per 2.5 s. */
export const IMAGES_MIN_PER_SEC = 15 / 90;
/** Budget guard only (not a script defect): the most illustrations an order may pay for. */
export const IMAGES_MAX_PER_SEC = 1 / 2.5;
/** In the explaining parts a new picture comes at least every this many seconds (a pair = two pictures). */
export const PICTURE_MAX_SEC = 4;
const EXPLAINING_BEATS: Beat[] = ["stake", "fact", "math", "conclusion"];
/** A label laid over the art stays a short stamp. */
export const SIGN_MAX_CHARS = 28;

/** The budget guard of an order's illustrations: one per 2.5 s, or STUDIO_MAX_ILLUSTRATIONS. */
export function illustrationCap(scenes: SceneItem[], env: NodeJS.ProcessEnv = process.env): number {
  const set = Number(env.STUDIO_MAX_ILLUSTRATIONS);
  if (Number.isFinite(set) && set > 0) return Math.floor(set);
  const total = scenes.reduce((n, s) => n + s.targetSeconds, 0);
  return Math.max(1, Math.floor(total * IMAGES_MAX_PER_SEC));
}

/**
 * A dialogue, not a lecture (second QA audit, reference @koshvkurse): neither
 * hero holds the floor longer than MAX_RUN_SEC; the first 20 s are a quick
 * ping-pong; at least one change of speaker every 15 s; hero 2 closes the
 * argument with a short aphorism (the last conclusion line).
 */
export function pingPongIssues(scenes: SceneItem[]): string[] {
  const panels = scenes.map((s) => ({ who: s.editorialPanel?.speaker, sec: s.targetSeconds, beat: s.editorialPanel?.beat, ru: s.ruNarration }));
  if (panels.length < 4 || panels.some((p) => p.who !== 1 && p.who !== 2)) return [];
  const out: string[] = [];
  const total = panels.reduce((n, p) => n + p.sec, 0);
  let run = 0, runStart = 0, t = 0, turns = 0, opening = 0;
  panels.forEach((p, i) => {
    if (i && p.who !== panels[i - 1].who) {
      turns++;
      if (t < OPENING_SEC) opening++;
      run = 0; runStart = t;
    }
    run += p.sec;
    if (run > MAX_RUN_SEC && !out.some((m) => m.startsWith("Лекция")))
      out.push(`Лекция: герой ${p.who} говорит ${run} с подряд (с ${runStart}-й секунды) — собеседник должен вклиниться, переспросить или возразить не реже чем раз в ${MAX_RUN_SEC} с.`);
    t += p.sec;
  });
  if (opening < OPENING_TURNS) out.push(`Первые ${OPENING_SEC} с — быстрый пинг-понг: нужно не меньше ${OPENING_TURNS} смен говорящего, сейчас ${opening}.`);
  const need = Math.max(4, Math.ceil(total / 15));
  if (turns < need) out.push(`Смен говорящего ${turns} на ${total} с: нужно не меньше ${need} — спор, а не доклад.`);
  const conclusion = panels.filter((p) => p.beat === "conclusion");
  const last = conclusion[conclusion.length - 1];
  if (conclusion.length && (last.who !== 2 || words(last.ru) > APHORISM_MAX_WORDS))
    out.push(`Вывод закрывает герой 2 короткой афористичной репликой (до ${APHORISM_MAX_WORDS} слов): последняя реплика части conclusion — его.`);
  return out;
}

/** Unique illustrations of the episode against its length (owner's floor, cost ceiling); a close-up of a small object is a macro of its own. */
export function imageDensityIssues(scenes: SceneItem[]): string[] {
  const total = scenes.reduce((n, s) => n + s.targetSeconds, 0);
  if (!total || !scenes.some((s) => s.editorialPanel?.beat)) return [];
  const out: string[] = [];
  const images = paidIllustrations(scenes);
  const lo = Math.ceil(total * IMAGES_MIN_PER_SEC);
  // The lower bound is hard; the upper one is the budget guard (illustrationCap), not a script defect.
  if (images < lo) out.push(`Иллюстраций ${images} на ${total} с: нужно не меньше ${lo} (15 на 90 с) — новый образ каждые 2,5–3,5 с в объяснении.`);
  scenes.forEach((s, i) => {
    const p = s.editorialPanel;
    // A reaction pair changes the picture with the head; a macro pair with its second drawing.
    const pictures = p && (p.cut === "reaction" || (isDetailPair(p.cut) && p.detailEn)) ? 2 : 1;
    if (p?.beat && EXPLAINING_BEATS.includes(p.beat) && s.targetSeconds / pictures > PICTURE_MAX_SEC)
      out.push(`План ${i + 1}: в объяснении картинка держится ${(s.targetSeconds / pictures).toFixed(1)} с — новая сцена нужна не реже чем каждые ${PICTURE_MAX_SEC} с.`);
    if (p && isDetailPair(p.cut) && !p.detailEn)
      out.push(`План ${i + 1}: крупный план предмета — отдельной макро-иллюстрацией (detailEn), а не вырезкой из общего плана.`);
    if (p?.detailEn) {
      const faces = faceLockViolations(p.detailEn);
      if (faces.length) out.push(`План ${i + 1}: макро-кадр не рисует героев и лица (${faces.join(", ")}).`);
    }
  });
  return out;
}

/**
 * The first 20 s (reference: 8 set-ups before the explanation) and the bridge
 * into the facts. Only boards that carry framings (older ones have none).
 * - the opening alternates three compositions: close, wide, over-the-shoulder;
 * - the first part of the facts opens on a macro of one object (the coin
 *   before the stadium): a detail_wide pair with its own macro.
 */
export function openingIssues(scenes: SceneItem[]): string[] {
  if (!scenes.some((s) => s.editorialPanel?.framing)) return [];
  const out: string[] = [];
  let t = 0;
  const opening: SceneItem[] = [];
  for (const s of scenes) { if (t >= OPENING_SEC) break; opening.push(s); t += s.targetSeconds; }
  const framed = opening.filter((s) => s.editorialPanel?.cut !== "reaction");
  framed.forEach((s, i) => {
    if (i && s.editorialPanel?.framing && s.editorialPanel.framing === framed[i - 1].editorialPanel?.framing)
      out.push(`План ${s.index + 1}: в первые ${OPENING_SEC} с ракурс повторяется (${s.editorialPanel.framing}) — чередуйте крупный, общий и через плечо.`);
  });
  const used = new Set(framed.map((s) => s.editorialPanel?.framing).filter(Boolean));
  if (framed.length >= 3 && used.size < 3) out.push(`В первые ${OPENING_SEC} с нужны все три композиции: close, wide, over_shoulder (сейчас: ${[...used].join(", ")}).`);
  if (scenes[0]?.editorialPanel?.cut === "reaction") out.push("План 1: ролик открывается предметом спора, а не головой героя.");
  const bridge = scenes.find((s) => s.editorialPanel?.beat === "fact");
  if (bridge && !(bridge.editorialPanel?.cut === "detail_wide" && bridge.editorialPanel.detailEn))
    out.push(`План ${bridge.index + 1}: в факты входят через предмет-мост — cut=detail_wide с макро-кадром предмета (detailEn), потом общий план факта.`);
  return out;
}

/** The first picture shows the object of the dispute (the cover at 0:00). */
export function subjectIssues(subjectEn: string | undefined, scenes: SceneItem[]): string[] {
  if (subjectEn === undefined || !scenes.length) return [];
  const words = subjectEn.toLowerCase().match(/[a-z]{4,}/g) ?? [];
  if (!words.length) return ["Назовите предмет спора (subjectEn): телефон, договор, деньги, приглашение — он виден с 0-й секунды."];
  const first = (scenes[0].visualDirection ?? "").toLowerCase();
  return words.some((w) => first.includes(w.slice(0, Math.max(4, w.length - 1)))) ? []
    : [`План 1: предмет спора («${subjectEn}») должен быть в первой иллюстрации — это обложка на 0:00.`];
}

/** Titles as a life situation or a pain, never an encyclopedia heading. */
const ENCYCLOPEDIC = /^(о|об|про|обзор|анализ|история|роль|влияние|особенности|рынок|тема)\s/iu;
const SITUATION = /^(когда|ловушка)/iu;
export function titleIssues(titlesRu: string[] | undefined, titlesUz: string[] | undefined): string[] {
  if (titlesRu === undefined) return [];
  const out: string[] = [];
  const ru = titlesRu.map((t) => t.trim()).filter(Boolean), uz = (titlesUz ?? []).map((t) => t.trim()).filter(Boolean);
  if (ru.length < 3 || ru.length > 5) out.push(`Заголовков нужно 3–5, сейчас ${ru.length}.`);
  if (uz.length !== ru.length) out.push("Узбекских заголовков столько же, сколько русских.");
  if (ru.filter((t) => SITUATION.test(t)).length < 2) out.push("Хотя бы два заголовка — жизненная ситуация или боль: «Когда…» или «Ловушка…».");
  for (const t of ru) {
    if (ENCYCLOPEDIC.test(t)) out.push(`Заголовок «${t}» звучит как статья, а не как ситуация зрителя.`);
    if ([...t].length > 70) out.push(`Заголовок «${t}» длиннее 70 знаков.`);
  }
  for (const t of uz) if ([...t].length > 80) out.push(`Sarlavha «${t}» длиннее 80 знаков.`);
  return out;
}

/** Fact-desk caveats spoken by a hero: the line reads like a footnote (live pilot 2026-12-13). */
const HEDGE = /(по\s+(одной|некоторым|другим)\s+(публикаци|данным|оценк)|сми\s+писали|как\s+пишут|не\s+регулятор|источники\s+расходятся|по\s+неподтвержд|bitta\s+maqolada|ommaviy\s+axborot|oavlar\s+yozgan|manbalar\s+turlicha)/iu;
export function hedgeIssues(scenes: SceneItem[]): string[] {
  return scenes.flatMap((s, i) => [s.ruNarration, s.uzNarration].some((t) => HEDGE.test(t ?? ""))
    ? [`План ${i + 1}: в реплике оговорка фактчека («по одной публикации», «СМИ писали») — герой говорит только подтверждённое и без сносок.`] : []);
}

/** Reactions an episode needs: the heroes' faces live only in their emotion sheets, so without reactions the viewer sees them only as small badges. */
export const REACTION_MIN = 3;

/**
 * Pilot 2026-12-13: the writer used no reaction at all; Madina and Rustam,
 * drawn with care in seven emotions, appeared only as badges. Every speaking
 * hero gets at least one reaction, the episode at least REACTION_MIN.
 */
export function reactionIssues(scenes: SceneItem[]): string[] {
  const out: string[] = [];
  const reacting = scenes.filter((s) => s.editorialPanel?.cut === "reaction");
  const need = Math.min(REACTION_MIN, Math.max(2, Math.ceil(scenes.length / 3)));
  if (reacting.length < need)
    out.push(`Героев почти не видно: реакций ${reacting.length}, нужно не меньше ${need} (cut=reaction — голова говорящего из листа эмоций на ударной реплике: вопрос в лоб, панчлайн, развилка; новых рисунков не требует).`);
  const speakers = [...new Set(scenes.map((s) => s.speakerRuId).filter(Boolean))] as string[];
  const shown = new Set(reacting.map((s) => s.speakerRuId));
  for (const id of speakers) if (!shown.has(id)) out.push(`У героя ${id} нет ни одной реакции: зритель не видит его лица.`);
  return out;
}

export function editorialIssues(brief: Brief, scenes: SceneItem[], recent: EpisodeLines[] = []): string[] {
  const issues: string[] = [...hookWarmupIssues(scenes), ...openingIssues(scenes), ...hedgeIssues(scenes), ...repetitionIssues(scenes, recent), ...duoVoiceIssues(scenes), ...pingPongIssues(scenes), ...imageDensityIssues(scenes)];
  const total = scenes.reduce((n,s) => n + s.targetSeconds, 0);
  const [minSec, maxSec] = episodeRange(brief.lengthMode);
  if (!(total >= minSec && total <= maxSec))
    issues.push(`Выпуск длится ${total} с: нужно от ${minSec} до ${maxSec} с${brief.lengthMode ? ` (режим «${brief.lengthMode === "deep" ? "глубокий" : "короткий"}»)` : " — длину выбирает история"}.`);
  const opening = scenes.slice(0,2).map(s => s.ruNarration).join(" ").toLowerCase();
  const anchors = topicWords(brief.topic);
  if (anchors.length && !anchors.some(w => opening.includes(w))) issues.push("В первых двух репликах зритель должен услышать предмет заказа.");
  const hasFacts = brief.verifiedFacts.some(f => /^ФАКТ\s*:/iu.test(f));
  const sensitive = sensitiveTopicHits([brief.topic, brief.theses ?? "", brief.coreMessage ?? ""].join(" "));
  const checkedFacts = brief.verifiedFacts.filter(f => /^ФАКТ\s*:/iu.test(f)).length;
  const factDesk = factCheckOn();
  if (factDesk && sensitive.length && checkedFacts < 2)
    issues.push(`Тема чувствительная (${sensitive.slice(0, 3).join(", ")}): нужно не меньше двух проверенных строк ФАКТ с источниками, сейчас ${checkedFacts}. Сценарий не идёт в работу до фактчека.`);
  if (factDesk && !scenes.some(s => (s.editorialPanel?.fact ?? 0) > 0))
    issues.push(hasFacts ? "Опорный факт не прозвучал: поставьте в выпуск строку ФАКТ с датой или числом." : "Для факта-якоря нужен подтверждённый факт с датой или числом. Проверьте исходные тезисы и источники.");
  if (scenes.filter(s => s.editorialPanel?.cut === "reaction").length > Math.max(2, Math.ceil(scenes.length / 3)))
    issues.push("Реакции героев заслоняют предмет выпуска: не больше трети планов.");
  issues.push(...reactionIssues(scenes));
  if (scenes.filter(s => s.editorialPanel?.cut === "motion").length > (brief.allowMotionInsert ? 1 : 0))
    issues.push("Анимированная вставка выходит за выбранный лимит клипов.");
  const z = brand().safeZone;
  const setups = new Set<string>();
  let screens = 0;
  for (const s of scenes) {
    const p = s.editorialPanel;
    const label = `План ${s.index + 1}`;
    if (!p || !cuts.includes(p.cut) || !PACK_EMOTIONS.includes(p.emotion) ||
        ![p.focusX,p.focusY].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
      issues.push(`${label}: неверно задан монтаж или точка укрупнения.`); continue;
    }
    const f = safeFocusBox();
    if (p.focusX > f.maxX || p.focusX < f.minX || p.focusY > f.maxY || p.focusY < f.minY)
      issues.push(`${label}: главная деталь под интерфейсом площадок — держите её между ${Math.round(f.minX * 100)}% и ${Math.round(f.maxX * 100)}% по ширине и между ${Math.round(f.minY * 100)}% и ${Math.round(f.maxY * 100)}% по высоте кадра (одна зона на Shorts, Reels и TikTok).`);
    screens += isPair(p.cut) ? 2 : 1;
    const image = s.visualDirection?.trim().toLowerCase();
    if (!image || !s.stagingRu?.trim() || (setups.has(image) && !p.loop)) issues.push(`${label}: нужен самостоятельный зрительный образ.`);
    setups.add(image);
    const faces = faceLockViolations(s.visualDirection);
    if (faces.length) issues.push(`${label}: иллюстрация не рисует наших героев и одиночные портреты (${faces.join(", ")}) — их лица только из листа эмоций; люди в сцене — обобщённая массовка.`);
    const letters = [...textInArtViolations(s.visualDirection), ...textInArtViolations(p.detailEn)];
    if (letters.length) issues.push(`${label}: задание картинки только по-английски (${letters.join(", ")}); надпись на своём языке зритель получает штампом signRu/signUz.`);
    if (p.signRu || p.signUz) {
      if (!p.signRu?.trim() || !p.signUz?.trim()) issues.push(`${label}: надпись нужна на обоих языках (signRu и signUz).`);
      for (const sign of [p.signRu, p.signUz]) if (sign && [...sign].length > SIGN_MAX_CHARS) issues.push(`${label}: надпись «${sign}» длиннее ${SIGN_MAX_CHARS} знаков — это штамп, а не абзац.`);
      if (p.cut === "motion") issues.push(`${label}: на видеовставке надписи нет.`);
      // A number on a label is a claim: the same digits in both languages, and said in the line or in the cited fact.
      const digits = (x?: string) => (x?.match(/\d+/g) ?? []).sort().join(",");
      if (digits(p.signRu) !== digits(p.signUz)) issues.push(`${label}: числа в надписи расходятся между RU и UZ.`);
      const heard = new Set([...(s.ruNarration.match(/\d+/g) ?? []), ...((brief.verifiedFacts[p.fact - 1] ?? "").match(/\d+/g) ?? [])]);
      const unsaid = (p.signRu?.match(/\d+/g) ?? []).filter((d) => !heard.has(d));
      if (unsaid.length) issues.push(`${label}: число ${unsaid.join(", ")} в надписи не звучит в реплике и не стоит в проверенном факте.`);
    }
    const [lo, hi] = isPair(p.cut) ? PAIR_VIEWS : SINGLE_VIEW;
    if (!Number.isInteger(s.targetSeconds) || s.targetSeconds < lo || s.targetSeconds > hi)
      issues.push(`${label}: один ракурс держится ${SINGLE_VIEW[0]}–${SINGLE_VIEW[1]} с, пара ракурсов — ${PAIR_VIEWS[0]}–${PAIR_VIEWS[1]} с.`);
    const fact = brief.verifiedFacts[p.fact - 1] ?? "";
    if (!Number.isInteger(p.fact) || p.fact < 0 || (factCheckOn() && p.fact > 0 && !/^ФАКТ\s*:/iu.test(fact)))
      issues.push(`${label}: выберите подтверждённый факт или обозначьте пример нулём.`);
    if (p.figure && factCheckOn()) {
      // Every dash and minus a source may use (‐ ‑ ‒ – — − and the hyphen) reads as one: «25−26%» from a news site.
      const compact = (value: string) => value.replace(/\s+/gu, "").replace(/[\u2010-\u2015\u2212]/gu, "-").replace(/,/gu, ".");
      const figure = compact(p.figure);
      const inFact = compact(fact).split(/[^\d.:/%½¼¾+-]+/u);
      if (p.cut === "motion" || !/^[-+\d½¼¾][\d .,:/%½¼¾+\-\u2010-\u2015\u2212]{0,15}$/u.test(p.figure) ||
          !inFact.some(value => value.replace(/[.,:]+$/u, "") === figure)) {
        issues.push(`${label}: экранное число или счёт должны точно совпадать с проверенным фактом.`);
      }
    }
    for (const [lang, line] of [["RU",s.ruNarration],["UZ",s.uzNarration]]) {
      if (!line?.trim() || words(line) > Math.ceil(s.targetSeconds * 2.6))
        issues.push(`${label} ${lang}: фраза должна помещаться в отведённое время.`);
      // Its captions fit the safe zone (checked here, before any art is bought).
      const cap = brand().subtitles;
      issues.push(...captionSafeIssues(line ?? "", captionChunks(proportionalWords(line ?? "", 0, s.targetSeconds), cap.maxChars, cap.maxWords)
        .map((c) => wrapSubtitleLines(c.text, cap.maxChars).split("\n"))).map((m) => `${label} ${lang}: ${m}`));
      const numbers = (t: string) => t.match(/\d+(?:[.,]\d+)?/g)?.map(v => v.replace(",", ".")) ?? [];
      if (numbers(line ?? "").some(n => !numbers(fact).includes(n)))
        issues.push(`${label} ${lang}: число в реплике отсутствует в указанном факте.`);
    }
  }
  if (screens && total / screens > 3) issues.push("В среднем ракурс держится дольше трёх секунд: зритель видит застывшую картинку.");
  // The references speak 85–97% of the time: a thin script leaves silences the edit cannot hide.
  const ruWords = scenes.reduce((n, s) => n + words(s.ruNarration), 0);
  const expected = episodeSecondsEstimate(scenes);
  if (scenes.length && (expected < minSec + 1 || expected > maxSec - 1))
    issues.push(`По расчёту голоса выпуск займёт около ${Math.round(expected)} с, а нужно ${minSec}–${maxSec} с: монтаж идёт за речью, паузы не растягиваются. ${expected < minSec + 1 ? "Добавьте мысль, расчёт или реплику." : "Сократите."}`);
  if (total && ruWords < total * 2) issues.push(`Речи мало: ${ruWords} слов на ${total} с. Голос должен звучать почти всё время — около 2–2,6 слова на секунду.`);
  // Hook: the first sentence fits in about three seconds.
  const hook = (scenes[0]?.ruNarration ?? "").split(/(?<=[.!?…])\s+/u)[0] ?? "";
  if (scenes.length && hook.trim().split(/\s+/u).length > 12)
    issues.push("Хук длиннее трёх секунд: первая фраза должна быть до 12 слов.");
  for (const s of scenes) for (const line of [s.ruNarration, s.uzNarration])
    if (CALL_TO_ACTION.test(line ?? "")) { issues.push(`План ${s.index + 1}: без призывов подписаться, ставить лайк или делиться — финал выпуска это вопрос зрителю.`); break; }
  scenes.forEach((s, i) => { if (s.editorialPanel?.loop && i !== scenes.length - 1) issues.push(`План ${i + 1}: петля возможна только в последнем плане.`); });
  issues.push(...duoIssues(scenes, brief.duoIds), ...beatIssues(scenes), ...speechIssues(scenes));
  issues.push(...editRhythmIssues(scenes, scenes.map((s) => s.targetSeconds)));
  return issues;
}

/** Two heroes from the pool argue; each is heard. */
function duoIssues(scenes: SceneItem[], duoIds?: readonly string[]): string[] {
  if (!scenes.length) return [];
  const issues: string[] = [];
  if (scenes.some(s => s.editorialPanel?.speaker !== 1 && s.editorialPanel?.speaker !== 2))
    return ["Укажите для каждой реплики, кто говорит: герой 1 (стереотип) или герой 2 (слом)."];
  const ids = [1, 2].map(n => scenes.find(s => s.editorialPanel?.speaker === n)?.speakerRuId);
  const pool = new Set(duoRoster(STUDIO_CAST, duoIds).map(c => c.id));
  if (!ids[0] || !ids[1]) issues.push("В выпуске должны говорить оба героя.");
  else {
    if (ids[0] === ids[1]) issues.push("Герой 1 и герой 2 — разные люди из пула студии.");
    for (const id of ids) if (id && !pool.has(id)) issues.push(duoIds ? `Герой ${id} не из пары заказа (${duoIds.join(" и ")}).` : `Герой ${id} не из пула студии (нужна карточка и утверждённый лист эмоций).`);
  }
  const by = [1, 2].map(n => scenes.filter(s => s.editorialPanel?.speaker === n).reduce((k, s) => k + words(s.ruNarration), 0));
  const all = by[0] + by[1];
  if (all && Math.min(...by) / all < 0.2) issues.push("Один из героев почти не говорит: у каждого не меньше пятой части слов — это спор, а не лекция.");
  return issues;
}

/** The six parts in order, on time, with the hook and the fork as the brief describes them. */
function beatIssues(scenes: SceneItem[]): string[] {
  if (!scenes.length) return [];
  const issues: string[] = [];
  const beats = scenes.map(s => s.editorialPanel?.beat);
  if (beats.some(b => !b || !BEATS.includes(b))) return ["Отметьте для каждого плана, к какой из шести частей он относится."];
  const missing = BEATS.filter(b => !beats.includes(b));
  if (missing.length) issues.push(`Нет частей: ${missing.map(b => BEAT_RU[b]).join(", ")}.`);
  for (let i = 1; i < beats.length; i++)
    if (BEATS.indexOf(beats[i]!) < BEATS.indexOf(beats[i - 1]!)) { issues.push(`План ${i + 1}: «${BEAT_RU[beats[i]!]}» после «${BEAT_RU[beats[i - 1]!]}» — части идут по порядку.`); break; }
  const startOf = (b: Beat) => { let t = 0; for (const s of scenes) { if (s.editorialPanel?.beat === b) return t; t += s.targetSeconds; } return undefined; };
  const hookPanels = scenes.filter(s => s.editorialPanel?.beat === "hook");
  const hookSec = hookPanels.reduce((n, s) => n + s.targetSeconds, 0);
  if (hookSec > 6) issues.push(`Хук занимает ${hookSec} с: стереотип и встречный вопрос укладываются в первые 5–6 с.`);
  // By the voice, not the plan: the counter-question must be heard within 5 s.
  const hookSpoken = hookPanels.reduce((n, s, i) => n + Math.max(spokenSecondsEstimate(s.ruNarration), spokenSecondsEstimate(s.uzNarration)) + (i ? 0.13 : 0), 0);
  if (hookSpoken > HOOK_MAX_SPOKEN_SEC)
    issues.push(`Хук по расчёту голоса звучит ${hookSpoken.toFixed(1)} с: стереотип и встречный вопрос должны прозвучать за ${HOOK_MAX_SPOKEN_SEC} с — сократите реплики хука.`);
  if (scenes[0].editorialPanel?.speaker !== 1) issues.push("Выпуск открывает герой 1: он всерьёз произносит стереотип.");
  if (!hookPanels.some(s => s.editorialPanel?.speaker === 2 && /\?\s*$/u.test(s.ruNarration.trim())))
    issues.push("В хуке герой 2 должен ответить резким встречным вопросом.");
  const stake = startOf("stake");
  if (stake !== undefined && stake > 16) issues.push(`Ставка начинается на ${stake}-й секунде: зритель должен понять, что на кону, до 15-й.`);
  const fork = scenes.filter(s => s.editorialPanel?.beat === "fork");
  const forkSec = fork.reduce((n, s) => n + s.targetSeconds, 0);
  if (forkSec > 20) issues.push(`Развилка длится ${forkSec} с: это один острый вопрос, до 20 с.`);
  const final = scenes[scenes.length - 1];
  if (!/\?\s*$/u.test(final.ruNarration.trim()) || !/\?\s*$/u.test(final.uzNarration.trim()))
    issues.push("Последняя реплика — открытый вопрос зрителям (RU и UZ заканчиваются знаком «?»).");
  const pauses = scenes.filter(s => s.editorialPanel?.pauseBefore);
  if (pauses.length > 1) issues.push("Драматическая пауза одна на выпуск — перед сломом.");
  if (pauses.some(s => s.editorialPanel?.beat === "hook")) issues.push("Драматическая пауза в хуке тормозит начало: поставьте её перед сломом.");
  return issues;
}

/** Live speech, no lecture, no contempt for the person who holds the stereotype. */
function speechIssues(scenes: SceneItem[]): string[] {
  const issues = detectToneViolations(scenes);
  scenes.forEach((s, i) => {
    for (const text of [s.ruNarration, s.uzNarration]) {
      const hit = MOCKERY_PATTERNS.find((p) => p.re.test(text ?? ""));
      if (hit) { issues.push(`План ${i + 1}: «${(text ?? "").slice(0, 60)}» — ${hit.why}. Стереотип разбираем уважительно.`); break; }
    }
  });
  return issues;
}

/** Content words of a line as 5-letter stems (Russian endings vary). */
function stems(line: string): Set<string> {
  return new Set((line.toLowerCase().match(/[а-яёa-z]{5,}/gu) ?? []).map((w) => w.slice(0, 5)));
}

/**
 * The owner's rule (2026-12-12): before anything is paid, the story must
 * say in one sentence what is at stake and in one how it ends, and the
 * episode must actually open on that conflict and close on that payoff.
 * A board that cannot do this is a list of facts, not a story.
 */
export function loglineIssues(logline: { conflictRu?: string; payoffRu?: string; subjectEn?: string; titlesRu?: string[]; titlesUz?: string[] } | undefined, scenes: SceneItem[]): string[] {
  const issues: string[] = [...subjectIssues(logline?.subjectEn, scenes), ...titleIssues(logline?.titlesRu, logline?.titlesUz)];
  const conflict = logline?.conflictRu?.trim() ?? "";
  const payoff = logline?.payoffRu?.trim() ?? "";
  const oneSentence = (t: string) => t.split(/[.!?…]+\s+(?=[А-ЯЁA-Z])/u).length === 1 && t.split(/\s+/u).length <= 22;
  if (!conflict || !oneSentence(conflict)) issues.push("Конфликт выпуска нужно сказать одной фразой до 22 слов: что поставлено на карту.");
  if (!payoff || !oneSentence(payoff)) issues.push("Развязку нужно сказать одной фразой до 22 слов: к чему приходит спор.");
  if (!conflict || !payoff || !oneSentence(conflict) || !oneSentence(payoff) || !scenes.length) return issues;
  const overlap = (a: Set<string>, text: string) => [...stems(text)].some((w) => a.has(w));
  const opening = scenes.slice(0, 3).map((s) => s.ruNarration).join(" ");
  const ending = scenes.slice(-3).map((s) => s.ruNarration).join(" ");
  if (!overlap(stems(conflict), opening)) issues.push("Первые три реплики не ставят заявленный конфликт.");
  if (!overlap(stems(payoff), ending)) issues.push("Последние реплики не приходят к заявленной развязке.");
  return issues;
}

function rosterForWriter(duoIds?: readonly string[]): string {
  return duoRoster(STUDIO_CAST, duoIds).map((c) => `${c.id} — ${c.nameRu} / ${c.nameUz}, ${c.ageYears ?? "?"} лет, ${c.occupation}. ${c.chooseWhen}`).join("\n");
}

export async function writeEditorialBoard(brief: Brief, revision?: { scenes: SceneItem[]; instruction: string }, recent: EpisodeLines[] = []) {
  const { topic, theses, coreMessage, audience, editorialMode, viewerGoal, verifiedFacts } = brief;
  const input = { topic, theses, coreMessage, audience, editorialMode, viewerGoal, verifiedFacts };
  const missing = new Set(missingLibraryTagsSync([...SFX_VOCABULARY]));
  const sounds = SFX_VOCABULARY.filter(t => !missing.has(t));
  const z = brand().safeZone;
  const res = await runThinkingJson<Board>({
    // Two languages, fourteen-plus panels and high-effort thinking overran 32K live (2026-12-13).
    role: "editorial_script", schema, maxTokens: 64000,
    system: "Ты автор коротких иллюстрированных споров Sunny Studio: два героя разбирают бытовой стереотип. Пиши разговорно, конкретно и естественно на русском и узбекском (латиница). Узбекскую реплику пиши сам, как сказал бы этот герой в Ташкенте, а не переводом русской.",
    prompt: `Задание и материалы фактчека: ${JSON.stringify(input)}.

${STEREOTYPE_MISSION}

${brief.duoIds ? `ГЕРОИ. Пару выбрал заказчик — спорят только эти двое (id из списка), других не бери. Сам реши, кто из них stereotypeId — герой 1, он произносит стереотип, а кто counterId — герой 2, он его ломает; подбирай так` : `ГЕРОИ. Выбери двух из пула студии (id из списка): stereotypeId — герой 1, он произносит стереотип; counterId — герой 2, он его ломает. Подбирай так`}, чтобы стереотип звучал естественно в устах героя 1 (возраст, занятие), а спор был узнаваемым. Спор должен звучать двумя разными людьми: герои разного пола или с разницей в возрасте от ${DUO_MIN_AGE_GAP} лет (голос героя не меняет темп и высоту).
${rosterForWriter(brief.duoIds)}
У каждой реплики speaker: 1 или 2. Герой 2 говорит больше, но у героя 1 не меньше пятой части слов: он возражает, уточняет, сомневается — он не мишень.
ДИАЛОГ, А НЕ ЛЕКЦИЯ. Никаких монологов эксперта: ни один герой не говорит дольше ${MAX_RUN_SEC} с подряд. Герой 1 вклинивается, перебивает, переспрашивает и возражает каждые 7–12 с на протяжении всего ролика; первые ${OPENING_SEC} с — быстрый пинг-понг, не меньше ${OPENING_TURNS} смен говорящего; в целом не меньше одной смены на 15 с (5–7 на 90 с). Герой 2 не читает доклад: коротко парирует каждый выпад, и последнюю реплику части conclusion говорит он — афоризм до ${APHORISM_MAX_WORDS} слов, который хочется повторить.

${brief.lengthMode === "deep" ? `ДЛИНА. Глубокий выпуск: ${LENGTH_MODES.deep[0]}–${LENGTH_MODES.deep[1]} с (YouTube Shorts). Плотный спор с историей и двумя расчётами; больше выпадов героя 1, не длиннее реплики.` : brief.lengthMode === "short" ? `ДЛИНА. Короткий выпуск: ${LENGTH_MODES.short[0]}–${LENGTH_MODES.short[1]} с (Reels, TikTok). Один расчёт, один поворот.` : `ДЛИНА. Ты сам выбираешь длину по истории: от ${EPISODE_MIN_SEC} до ${EPISODE_MAX_SEC} с. Простой стереотип с одним расчётом — 45–60 с; спорный, с историей и двумя расчётами — 90–115 с. Не растягивай.`}

ПЕРВЫЕ ${OPENING_SEC} СЕКУНД. Предмет спора виден с 0-й секунды: subjectEn — сам предмет по-английски (smartphone, rent contract, wedding invitation, banknotes), и он стоит в imageEn первого плана. framing у каждого плана: close — предмет крупно, wide — общий план места, over_shoulder — через плечо (размытое плечо обычного человека на переднем плане, без лица, предмет резкий за ним). В первые ${OPENING_SEC} с чередуй все три, не повторяя ракурс подряд.
ПРЕДМЕТ-МОСТ. Первый план части fact — cut=detail_wide: макро-кадр одного предмета (монета, квитанция, ключ) в detailEn, через который зритель «проваливается» в факт, и потом общий план факта.
ЗВУК МЕСТА. ambience у каждого плана — тихий фон места из ${AMBIENCE_VOCABULARY.join(", ")}: дом, улица, больница (писк монитора), стадион (гул), офис (бумаги). none — только если места нет.
ЗАГОЛОВКИ. titlesRu — 3–5 вариантов названия как жизненная ситуация или боль («Когда футболист зарабатывает больше врача», «Ловушка своего жилья»), не меньше двух начинаются с «Когда» или «Ловушка», до 70 знаков, никогда как статья («О рынке труда»). titlesUz — столько же, по-узбекски, своими словами.

ШЕСТЬ ЧАСТЕЙ (beat у каждого плана, строго по порядку):
1) hook — 0–5 с. План 1: герой 1 всерьёз произносит стереотип (до 12 слов). Через 2–4 с герой 2 отвечает резким встречным вопросом (реплика с «?»). Первая иллюстрация — обложка: предмет спора виден сразу.
2) stake — до 15-й секунды: что на кону для зрителя — деньги, здоровье, дети, безопасность или достоинство.
${factCheckOn() ? "3) fact — факт-якорь и первоисточник: дата, число, кто и где это установил; местные реалии Узбекистана важнее чужих. Только строки ФАКТ." : "3) fact — опора спора: житейское наблюдение или тезис заказчика (строки ТЕЗИС), понятные каждому; без точных дат, номеров законов, статистики и названий источников — проверки фактов в студии сейчас нет."}
4) math — бытовая математика: простой расчёт в сумах, минутах, годах, который зритель повторит в уме. Расчёт должен быть верным: проценты по кредиту не умножаются на годы (долг гасится частями, переплата меньше «ставка × годы»); если точной суммы переплаты нет в строке ФАКТ — сравнивай понятные величины (ежемесячный платёж против зарплаты, число месяцев выплат), а не долю переплаты.
5) conclusion — вывод без нравоучения: что в обычае стоит сохранить, а что пересчитать, своими словами выпуска (не повторяй формулы прошлых выпусков).
6) fork — развилка: последняя реплика — острый открытый вопрос, на который зрители ответят по-разному и захотят спорить. Без «подпишитесь», «ставьте лайк», «поделитесь». Если вопрос возвращает к образу начала, поставь последнему плану loop=true: монтаж повторит первую иллюстрацию и закончит ролик её первым кадром (новый рисунок не покупается). Иначе loop=false.
Одна драматическая пауза ${DRAMATIC_PAUSE_SEC} с перед сломом — pauseBefore=true у плана с той репликой, что переворачивает спор; у остальных false.
conflictRu — конфликт одной фразой, payoffRu — к чему приходит спор одной фразой; первые три реплики ставят этот конфликт, последние приходят к этой развязке.

${LIVE_SPEECH_RULES}
Первая реплика — сам стереотип, без приветствия, «сегодня поговорим», «многие считают» и объявления темы: зритель решает за полторы секунды.
${avoidForWriter(recent)}

${factCheckOn() ? "" : "ПРОВЕРКИ ФАКТОВ НЕТ (выключена владельцем). fact — номер строки ТЕЗИС (с 1) или 0. Не называй законы, постановления, годы, проценты и данные ведомств, которых нет в тезисах; цифры — только бытовой счёт, который зритель проверит сам. "}ФАКТЫ. fact — номер строки ФАКТ в общем массиве verifiedFacts (нумерация с 1) или 0 для наглядной аналогии. Цифры в репликах — только из этой строки. Не выдавай аналогию за хронику. Оговорки фактчека («по одной публикации», «СМИ писали», «не регулятор», «источники расходятся») в реплики не попадают: герой говорит уверенно только то, что подтверждено; неподтверждённое не произносится вовсе. Без придуманных очевидцев и чужих цитат.

МОНТАЖ. Каждая иллюстрация отвечает на вопрос, который только что задала реплика; сначала буквальное (настоящий предмет, место, документ), метафора — только после. imageEn — конкретная самостоятельная композиция компактно по-английски; stagingRu — что зритель заметит и зачем. Надписи на рисунке разрешены там, где они есть в жизни (документ, вывеска, экран, ценник): в imageEn пиши их латиницей или цифрами, коротко. Одна картинка идёт в оба ролика, поэтому слово, которое зритель должен прочитать на своём языке (заголовок договора, табличка «Касса»), дай коротким штампом в signRu и signUz (до ${SIGN_MAX_CHARS} знаков), студия наложит его шрифтом бренда; иначе обе строки пустые. Наших героев (ведущих и героев пула) НЕ рисовать, их имена, роли и приметы в imageEn не называть: их лица студия подставляет только спрайтами из листа эмоций (cut=reaction, обложка). Обычные люди в сюжетной сцене — врачи, болельщики, семья, покупатели — нужны и разрешены как массовка и второстепенные: обобщённая внешность, средний или общий план, без одиночных портретов и крупных лиц. Свет и цветовая температура — по месту и времени действия (тёплый вечерний дом, холодная улица или прожекторы стадиона, светлая больница, тёмный офис): назови свет в imageEn; манера рисовки, линия и палитра бренда не меняются. figure — короткое число, процент или счёт ровно в написании строки ФАКТ, если его важно увидеть; иначе пустая строка; для motion всегда пустая строка.
Ритм как у эталонов: картинка меняется каждые 2–3 с. Плотность: новая предметная или сюжетная иллюстрация каждые 2,5–3,5 с в объяснении — не меньше 15 уникальных рисунков на 90 с (10 на 60 с); в частях stake, fact, math и conclusion картинка держится не дольше ${PICTURE_MAX_SEC} с (пара — две картинки). Верхнего предела в сценарии нет, но смета ограничена предохранителем (одна иллюстрация на 2,5 с): в пинг-понге ритм дешевле держать реакциями героев. cut: hold — один ракурс 2–3 с; wide_detail — общий план, потом макро-деталь; detail_wide — макро-деталь, потом контекст; у пары обязательно detailEn — отдельный макро-кадр предмета (монета, экран, документ, ключ, весы) по-английски: предмет крупно в центре, резкий, малая глубина резкости, задник — размытый намёк на место из imageEn; студия рисует его отдельно и не вырезает деталь из общего плана; у остальных cut detailEn — пустая строка; reaction — иллюстрация, потом голова говорящего героя с эмоцией emotion; пары — 4–6 с. seconds — целое. Реакции — от 3 до 5 на выпуск и не больше трети планов, у каждого героя минимум одна: ставь их на ударные реплики (вопрос в лоб, панчлайн, развилка). Голова из листа эмоций — единственное лицо героя в ролике, новых рисунков она не требует. Голова говорящего стоит у его края кадра (герой 1 слева, герой 2 справа, внизу над субтитрами или вверху): значимую деталь держи по центру или у края собеседника. Реплика после драматической паузы — панчлайн: студия даёт на нём плотный крупный план говорящего. focusX и focusY — положение значимой детали от 0 до 1; держи focusX от ${z.left.toFixed(2)} до ${(1 - z.right).toFixed(2)}, focusY от ${z.top.toFixed(2)} до ${(1 - z.bottom).toFixed(2)}: сверху шапка Reels и TikTok, справа кнопки, снизу подпись площадок и субтитры.
${brief.allowMotionInsert ? "Допускается одна вставка cut=motion длиной 2–3 с только для действия, которое важно увидеть в движении. Опиши одно простое движение объекта в imageEn." : "cut=motion запрещён, лимит платных клипов нулевой."}
Речь заполняет план: 2–2,6 слова на секунду, голос звучит почти всё время, как у эталонов. sfx — один подходящий звук из ${sounds.join(", ")} либо пустая строка.
${revision ? "Редактор просит: " + revision.instruction + ". Предыдущая раскадровка: " + JSON.stringify({
  stereotypeId: revision.scenes.find(s => s.editorialPanel?.speaker === 1)?.speakerRuId,
  counterId: revision.scenes.find(s => s.editorialPanel?.speaker === 2)?.speakerRuId,
  panels: revision.scenes.map(s => ({ ru:s.ruNarration, uz:s.uzNarration, imageEn:s.visualDirection, stagingRu:s.stagingRu, seconds:s.targetSeconds, ...s.editorialPanel })),
}) : ""}`,
  });
  return {
    scenes: toEditorialScenes(res.data), titleRu: res.data.titleRu, titleUz: res.data.titleUz,
    logline: {
      conflictRu: res.data.conflictRu?.trim() ?? "", payoffRu: res.data.payoffRu?.trim() ?? "",
      subjectEn: res.data.subjectEn?.trim() ?? "",
      titlesRu: (res.data.titlesRu ?? []).map((t) => t.trim()).filter(Boolean),
      titlesUz: (res.data.titlesUz ?? []).map((t) => t.trim()).filter(Boolean),
    },
    model: modelLabel(res), usage: res.usage,
  };
}
