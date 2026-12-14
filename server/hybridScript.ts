// Hybrid RU pipeline (owner's brief, 2026-12-14): the writer's beat sheet,
// the studio's checks of it, the routing of every beat to a video model and
// the episode's cost. Russian only; Madina and Rustam are the only faces
// that speak on camera; no head stickers — everybody is drawn inside the shot.
import path from "node:path";
import { js, runThinkingJson, type ThinkingUsage } from "./llm.js";
import { LIVE_SPEECH_RULES } from "./tone.js";
import { DEFAULT_ORDER_IMAGE_MODEL, estimateImagePriceUsd, resolveWaveSpeedImageModel } from "./waveSpeed.js";
import { AMBIENCE_VOCABULARY, SFX_VOCABULARY, normalizeAmbience } from "./soundDesign.js";
import type { HybridMeta, HybridNarrativeMode, HybridShot, HybridShotMode, SceneItem, VideoOrder } from "./types.js";

export const HYBRID_BROLL_MODEL = "wavespeed-ai/wan-2.2/i2v-720p-ultra-fast";
export const HYBRID_TALK_MODEL = "sand-ai/magi-2/reference-to-video";
/** Live catalog 2026-12-14 (wavespeed.ai model pages): Wan 2.2 ultra-fast $0.02/s (5 or 8 s), MAGI-2 $0.08/s (4–30 s). */
export const BROLL_USD_PER_SEC = 0.02;
export const TALK_USD_PER_SEC = 0.08;
/** MAGI-2 takes reference audio of 2–30 s: a shorter line is padded with silence. */
export const MAGI_MIN_AUDIO_SEC = 2;

/** The two faces of the hybrid format (writer's names → cast ids). */
export const HYBRID_SPEAKERS = { Madina: "MADINA", Rustam: "P08" } as const;
export type HybridSetting = "uzbekistan" | "metaphor";
export type HybridSpeakerName = keyof typeof HYBRID_SPEAKERS;
export const speakerName = (id: string): HybridSpeakerName => (id === "P08" ? "Rustam" : "Madina");

/** Emotions of the start frame, each with its sprite in the hero's emotion sheet. */
export const HYBRID_EMOTIONS = {
  serious: "neutral", skeptical: "skepticism", surprised: "surprise", warm_smile: "joy", worried: "fear",
  angry: "anger", displeased: "discontent", sad: "sadness", explaining: "explaining", talking: "speaking",
} as const;
export type HybridEmotion = keyof typeof HYBRID_EMOTIONS;

export const HYBRID_SCENES_MIN = 10;
export const HYBRID_SCENES_MAX = 14;
export const HYBRID_SPEECH_MAX_WORDS = 18;
export const HYBRID_EPISODE_SEC: [number, number] = [45, 60];
/** Share of on-camera talking time (owner: 30–35%); the estimate from text is rough, so the gate is a little wider. */
export const TALK_SHARE: [number, number] = [0.25, 0.42];
export const TALK_SCENES: [number, number] = [3, 5];
export const MOTION_WORDS: [number, number] = [35, 65];

/** Effects the writer may place under a beat: the studio's closed vocabulary; a missing file is generated once for the library. */
export const HYBRID_SFX = SFX_VOCABULARY;
/** Room tones of places (looped softly under the lines). */
export const HYBRID_AMBIENCE = AMBIENCE_VOCABULARY.filter((t) => t !== "none");
/**
 * Transition swish: off by default — clean hard cuts, room tone and music
 * (owner, 2026-12-14, «Фон Барон»). STUDIO_HYBRID_WHOOSH=on allows two at the main turns.
 */
export const whooshMax = (): number => (process.env.STUDIO_HYBRID_WHOOSH === "on" ? 2 : 0);
/** MAGI-2 gets only dense blocks of one hero's speech, 4–7 s (owner): no padded silence. */
export const TALK_BLOCK_SEC: [number, number] = [4, 7];
/** Lines shorter than this go off screen over b-roll. */
export const SHORT_LINE_SEC = 3.5;
/** Storyteller: one narrator carries 70–80% of the speech after the hook (0–8 s). */
export const NARRATOR_SHARE = 0.68;
export const STORY_HOOK_SEC = 8;

export interface HybridBeat {
  shotMode: HybridShotMode;
  speaker: HybridSpeakerName;
  emotion: HybridEmotion;
  /** Not asked of the writer any more: badges are off by default, the owner may add one at checkpoint 1. */
  badgeText?: string;
  /** "uzbekistan": everyday life, people, streets, offices, events in Uzbekistan; "metaphor": a parable, a world or sports example. */
  setting?: HybridSetting;
  location: string;
  visualPromptEn: string;
  motionPromptEn: string;
  speechRu: string;
  /** Library sound effects for the beat (may be empty). */
  sfx?: string[];
  /** Room tone of the beat's place. */
  ambience?: string;
}
export interface HybridBoard {
  titleRu: string;
  /** The delivery the writer used. */
  narrativeMode?: "storyteller" | "debate";
  hookSummary: string;
  oneLinePremise: string;
  locationsList: string[];
  scenes: HybridBeat[];
}

export const HYBRID_SCHEMA = js.obj({
  titleRu: js.str,
  narrativeMode: js.oneOf(["storyteller", "debate"]),
  hookSummary: js.str,
  oneLinePremise: js.str,
  locationsList: js.arr(js.str),
  scenes: js.arr(js.obj({
    shotMode: js.oneOf(["talking_closeup", "broll_motion"]),
    speaker: js.oneOf(Object.keys(HYBRID_SPEAKERS)),
    emotion: js.oneOf(Object.keys(HYBRID_EMOTIONS)),
    setting: js.oneOf(["uzbekistan", "metaphor"]),
    location: js.str,
    visualPromptEn: js.str,
    motionPromptEn: js.str,
    speechRu: js.str,
    ambience: js.oneOf([...HYBRID_AMBIENCE]),
    sfx: js.arr(js.oneOf([...HYBRID_SFX])),
  })),
});

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);

/** Seconds a Russian line takes in Azure's voice: about five syllables a second (live pilot 2026-12-13). */
export function estimateSpeechSec(text: string): number {
  const syllables = (text.toLowerCase().match(/[аеёиоуыэюя]/g) ?? []).length;
  return Number((0.2 + syllables / 5).toFixed(2));
}

/** Seconds of a beat: the real recording once voiced, else the estimate from its text. */
export function beatSeconds(scene: SceneItem): number {
  return scene.hybrid?.audioDurationSec ?? estimateSpeechSec(scene.ruNarration);
}

/** Video model, clip length and price of one beat (owner's routing rules). */
export function hybridRoute(mode: HybridShotMode, audioSec: number): { modelId: string; seconds: number; usd: number } {
  if (mode === "broll_motion") {
    const seconds = audioSec <= 4.8 ? 5 : 8;
    return { modelId: HYBRID_BROLL_MODEL, seconds, usd: Number((seconds * BROLL_USD_PER_SEC).toFixed(3)) };
  }
  const seconds = Math.max(4, Math.ceil(audioSec - 1e-6));
  return { modelId: HYBRID_TALK_MODEL, seconds, usd: Number((seconds * TALK_USD_PER_SEC).toFixed(3)) };
}

export function toHybridScenes(board: HybridBoard): SceneItem[] {
  if (!Array.isArray(board.scenes) || !board.scenes.length) throw Error("Сценарист вернул пустой список сцен.");
  // The studio keeps the swish off by default (clean cuts); when switched on, never on the first beat, at most twice.
  let whooshes = 0;
  const maxWhoosh = whooshMax();
  return board.scenes.map((b, index) => {
    const sfx = (b.sfx ?? []).filter((x) => (HYBRID_SFX as readonly string[]).includes(x))
      .filter((x) => x !== "whoosh" || (index > 0 && whooshes++ < maxWhoosh)).slice(0, 2);
    // A place without a named room tone gets one from its name (chaikhana, bank hall, street…).
    const named = b.ambience && (HYBRID_AMBIENCE as readonly string[]).includes(b.ambience) ? b.ambience : normalizeAmbience(`${b.location} ${b.visualPromptEn}`);
    const speakerId = HYBRID_SPEAKERS[b.speaker] ?? "MADINA";
    const nameRu = speakerId === "P08" ? "Рустам" : "Мадина";
    const hybrid: HybridShot = {
      shotMode: b.shotMode === "talking_closeup" ? "talking_closeup" : "broll_motion",
      speakerId, emotion: b.emotion in HYBRID_EMOTIONS ? b.emotion : "serious",
      // Writer's badges are dropped: the screen stays clean (picture + short captions); only the owner adds one.
      ...(b.setting === "metaphor" ? { setting: "metaphor" as const } : {}),
      visualPromptEn: b.visualPromptEn.trim(), motionPromptEn: b.motionPromptEn.trim(), location: b.location.trim(),
      ...(sfx.length ? { sfx } : {}),
      ...(named && named !== "none" ? { ambience: named } : {}),
    };
    return {
      index, characterId: speakerId, characterNameRu: nameRu, characterNameUz: nameRu,
      visibleIds: hybrid.shotMode === "talking_closeup" ? [speakerId] : [],
      speakerRuId: speakerId, speakerUzId: speakerId,
      speechType: hybrid.shotMode === "talking_closeup" ? "on_screen" : "off_screen", settingSheet: hybrid.location,
      sceneTitleRu: b.speechRu, sceneTitleUz: "", stagingRu: b.location,
      visualDirection: hybrid.visualPromptEn, action: hybrid.motionPromptEn, emotionBefore: "", emotionAfter: hybrid.emotion,
      soundEvent: "", sfxTags: [],
      ruNarration: b.speechRu.trim(), ruSubtitle: b.speechRu.trim(), uzNarration: "", uzSubtitle: "",
      targetSeconds: Math.max(3, Math.min(6, Math.round(estimateSpeechSec(b.speechRu)))),
      hybrid,
    } as SceneItem;
  });
}

/**
 * Neuro-slop in Russian lines (owner, 2026-12-14): bureaucratese, template
 * openings and the textbook «question – answer». Checked on every line.
 */
export const SLOP_PATTERNS: Array<[RegExp, string]> = [
  [/а\s+вы\s+знали/i, "«А вы знали…»"],
  [/давайте\s+разбер[её]мся/i, "«Давайте разберёмся»"],
  [/это\s+не\s+просто\s+[^,.!?]+[,—–-]\s*(?:а|это)\s/i, "«Это не просто X, это Y»"],
  [/в\s+современном\s+мире/i, "«В современном мире»"],
  [/в\s+наше\s+время/i, "«В наше время»"],
  [/ни\s+для\s+кого\s+не\s+секрет/i, "«Ни для кого не секрет»"],
  [/как\s+известно/i, "«Как известно»"],
  [/стоит\s+отметить/i, "«Стоит отметить»"],
  [/важно\s+понимать/i, "«Важно понимать»"],
  [/в\s+(?:этом|сегодняшнем)\s+(?:видео|выпуске)/i, "«В этом видео»"],
  [/дорогие\s+(?:зрители|друзья)/i, "«Дорогие зрители»"],
  [/(?:^|[.!?]\s*)итак[,\s]/i, "«Итак,»"],
  [/данн(?:ый|ая|ое|ые|ого|ой)\s/i, "канцелярит «данный»"],
  [/осуществля|в\s+рамках|является\s+(?:одним|одной)|в\s+целях/i, "канцелярит"],
];

/** A textbook exchange: a «сколько/что такое…?» question answered by a bare number or a word or two. */
function textbookPair(q: string, a: string): boolean {
  if (!/\?\s*$/.test(q.trim()) || !/(?:сколько|что\s+такое|какой|какая|какое|кто\s+такой)/i.test(q)) return false;
  const answer = a.trim().replace(/[.!…]+$/, "");
  return words(answer).length <= 3;
}

/** Speech seconds per speaker (estimate from text, or the recordings). */
function speakerSeconds(scenes: SceneItem[], fromSec = 0): Record<string, number> {
  const out: Record<string, number> = {};
  let at = 0;
  for (const s of scenes) {
    const d = beatSeconds(s);
    const counted = Math.max(0, Math.min(d, at + d - fromSec));
    if (s.hybrid) out[s.hybrid.speakerId] = (out[s.hybrid.speakerId] ?? 0) + counted;
    at += d;
  }
  return out;
}

/** Imports from US/European stock that do not belong in a Tashkent scene. */
const FOREIGN_SET = /\b(dollars?|usd|greenbacks?|american|manhattan|new york|wall street|teller (?:bars|cage)|bank form|english (?:signs?|signage|text))\b|\$\s?\d/i;
const FOREIGN_TOPIC = /сша|америк|доллар|нью-йорк|европ|за\s+границ|в\s+китае|в\s+корее|в\s+турции|в\s+росси/i;

const NEGATION = /\b(no|not|never|without|don'?t|doesn'?t|isn'?t|aren'?t|avoid|nothing|none)\b|n't\b/i;
const STICKER = /\b(stickers?|avatars?|badges?|circle(?:d)? (?:portrait|frame|cut-?out)|round (?:portrait|frame|cut-?out)|picture[- ]in[- ]picture|inset)\b/i;
/** Camera moves Wan 2.2 breaks on: orbits, whip-pans, fast rotations. */
export const UNSAFE_CAMERA = /\b(orbit\w*|360|whip[- ]?pan\w*|(?:camera|view|shot|frame)\s+(?:\w+\s+){0,2}(?:spins?|spinning|rotates?|rotating|swirls?|flips?|barrel[- ]rolls?)|spins? around|rotates? around|dutch roll)\b/i;
/** Fine finger work and text out of nothing: the video model makes it into mush. */
export const FINE_MOTOR = /\b(typing|types on|writing|writes (?:on|in|a|the|down)|signing|signs (?:a|the|his|her)|counting (?:the )?(?:bills|banknotes|money|coins|notes)|counts (?:the )?(?:bills|banknotes|money|coins|notes)|threading|tying|knitting|scrolling|(?:text|words|letters|numbers|digits|signature|writing|stamp(?: mark| imprint)?) (?:appears?|materiali[sz]es?|forms?)|materiali[sz]e\w*|out of nowhere)\b/i;
/** Readable words asked for on papers and signs (the image model writes gibberish). */
export const READABLE_TEXT = /\b(text reads|that reads|which reads|saying ["“«]|with the words|written (?:on|in|across)|lettering|inscription|readable|legible|headline reads|spelled out)\b|["“«][^"”»]{3,}["”»]/i;
/** A safe camera move from the owner's list. */
const SAFE_CAMERA = /\b(push(?:es)?[- ]?in|pans?|panning|pull(?:s)?[- ]?back|pulling back|handheld|rack focus|racks? focus|dolly|dollies|tracks?|tracking|tilts?|camera drifts?|slow drift|slow zoom|zooms? (?:in|out))\b/i;
/** Someone is in a b-roll shot: a person, hands, a crowd. */
const HUMAN = /\b(man|woman|men|women|people|person|hands?|crowd|family|guests?|customers?|clerk|cashier|teller|vendor|seller|child|children|kids?|figures?|silhouettes?|couple|workers?|staff|elders?|grandmother|grandfather|boy|girl|bride|groom|someone|passers?-?by|neighbou?rs?|officials?|employees?)\b/i;
/** Layers of depth named in a b-roll shot. */
const DEPTH = /\b(foreground|midground|middle ground|mid-ground|background|in front|behind|depth|layers?)\b/i;
/** Small finger gestures in front of the face on a talking shot. */
const FACE_FINGERS = /\b(fingers?|thumbs?|points? at (?:his|her) (?:temple|head|face|eye)|touch(?:es|ing)? (?:his|her) (?:face|chin|nose|lips|cheek)|hand (?:over|on|to|covers) (?:his|her) (?:mouth|face|chin|eyes)|rubs? (?:his|her) (?:chin|eyes|nose)|chin in (?:his|her) hand)\b/i;
/** Warm-up openings that waste the first 3 seconds (owner, 2026-12-14: start straight with the sharp line). */
export const HOOK_INTRO = /^\s*(привет\w*|здравствуйте|добрый (?:день|вечер)|сегодня (?:мы|я|поговорим|расскаж)|в этом (?:видео|ролике|выпуске)|давайте|поговорим|итак|знаете ли вы|вы знали|а вы знали|расскажу|друзья)(?=[\s,.!?:;—-]|$)/i;

const CLOSE_FACE = /\b(close[- ]?ups? of (?:a |an |the |his |her )?(?:face|man|woman|person)|portrait|headshot|selfie|face fills)\b/i;

/**
 * The studio's own checks of a hybrid beat sheet: the structure the owner set
 * (10–14 beats, 45–60 s, a third of the time on camera, only Madina and
 * Rustam speaking on camera, no place more than twice in a row), short lines,
 * English prompts and motion prompts without negations.
 */
export function hybridIssues(scenes: SceneItem[], meta: Partial<HybridMeta> | undefined): string[] {
  const out: string[] = [];
  out.push(...narrativeIssues(scenes, meta?.narrativeMode));
  const whooshes = scenes.filter((s) => s.hybrid?.sfx?.includes("whoosh")).length;
  if (whooshes > whooshMax()) out.push(`Свист перехода в ${whooshes} сценах: ${whooshMax() ? `не больше ${whooshMax()} за ролик` : "по умолчанию свистов нет — чистые склейки"}.`);
  if (!meta?.hookSummary?.trim()) out.push("Нет hookSummary: что зритель понимает за первые 4 с.");
  if (!meta?.oneLinePremise?.trim()) out.push("Нет oneLinePremise: суть ролика одной фразой.");
  if (!meta?.locationsList?.length) out.push("Нет списка локаций (locationsList).");
  if (scenes.length < HYBRID_SCENES_MIN || scenes.length > HYBRID_SCENES_MAX)
    out.push(`Сцен ${scenes.length}: нужно от ${HYBRID_SCENES_MIN} до ${HYBRID_SCENES_MAX}.`);
  const secs = scenes.map(beatSeconds);
  const total = secs.reduce((a, b) => a + b, 0);
  const [minSec, maxSec] = HYBRID_EPISODE_SEC;
  if (total < minSec - 3 || total > maxSec + 5) out.push(`Речь звучит около ${total.toFixed(0)} с: нужно ${minSec}–${maxSec} с.`);
  const talk = scenes.filter((s) => s.hybrid?.shotMode === "talking_closeup");
  const talkSec = scenes.reduce((a, s, i) => a + (s.hybrid?.shotMode === "talking_closeup" ? secs[i] : 0), 0);
  if (talk.length < TALK_SCENES[0] || talk.length > TALK_SCENES[1])
    out.push(`Говорящих крупных планов ${talk.length}: нужно ${TALK_SCENES[0]}–${TALK_SCENES[1]} ключевых эмоциональных реплики.`);
  if (total > 0 && (talkSec / total < TALK_SHARE[0] || talkSec / total > TALK_SHARE[1]))
    out.push(`Крупные планы с речью занимают ${Math.round((talkSec / total) * 100)}% времени: нужно около 30–35%.`);
  const listed = new Set((meta?.locationsList ?? []).map((l) => l.trim().toLowerCase()));
  const intro = scenes[0]?.ruNarration.match(HOOK_INTRO)?.[0];
  if (intro) out.push(`Сцена 1: вводная фраза в хуке («${intro.trim()}») — первые 3 с начинаются сразу с абсурдной, острой или эмоциональной реплики.`);
  scenes.forEach((s, i) => {
    const h = s.hybrid;
    const label = `Сцена ${i + 1}`;
    if (!h) { out.push(`${label}: нет режима съёмки.`); return; }
    if (h.speakerId !== "MADINA" && h.speakerId !== "P08") out.push(`${label}: говорят только Мадина и Рустам.`);
    const w = words(s.ruNarration).length;
    if (!w) out.push(`${label}: пустая реплика.`);
    if (w > HYBRID_SPEECH_MAX_WORDS) out.push(`${label}: реплика ${w} слов — не больше ${HYBRID_SPEECH_MAX_WORDS}.`);
    if (secs[i] > 7.5) out.push(`${label}: реплика звучит около ${secs[i].toFixed(1)} с — сцена держится 3–6 с, разделите её.`);
    for (const [re, name] of SLOP_PATTERNS) if (re.test(s.ruNarration)) out.push(`${label}: шаблон нейрослопа ${name} — скажите живой фразой.`);
    if (i > 0 && textbookPair(scenes[i - 1].ruNarration, s.ruNarration))
      out.push(`${label}: учебниковый «вопрос — ответ» («${scenes[i - 1].ruNarration.trim()}» — «${s.ruNarration.trim()}»).`);
    if (h.shotMode === "talking_closeup" && (secs[i] < TALK_BLOCK_SEC[0] - 0.3 || secs[i] > TALK_BLOCK_SEC[1] + 0.3))
      out.push(`${label}: говорящий план MAGI-2 — только цельный блок речи ${TALK_BLOCK_SEC[0]}–${TALK_BLOCK_SEC[1]} с (сейчас около ${secs[i].toFixed(1)} с): ${secs[i] < TALK_BLOCK_SEC[0] ? "объедините 2–3 фразы героя или переведите реплику в b-roll" : "разделите"}.`);
    if (h.shotMode === "broll_motion" || !h.ambience) {
      if (!h.ambience && !h.sfx?.length) out.push(`${label}: нет звука локации (ambience) и предметного звука (sfx).`);
    }
    const foreign = h.visualPromptEn.match(FOREIGN_SET)?.[0];
    if (foreign && h.setting !== "metaphor" && !FOREIGN_TOPIC.test(s.ruNarration)) out.push(`${label}: в кадре чужая среда («${foreign}») — современный Узбекистан: сум, локальные бланки без английских надписей, интерьеры Ташкента.`);
    for (const [field, text] of [["visualPromptEn", h.visualPromptEn], ["motionPromptEn", h.motionPromptEn]] as const) {
      if (!text?.trim()) out.push(`${label}: пустой ${field}.`);
      if (/\p{Script=Cyrillic}/u.test(text ?? "")) out.push(`${label}: ${field} только по-английски.`);
    }
    const mw = words(h.motionPromptEn).length;
    if (mw < MOTION_WORDS[0] || mw > MOTION_WORDS[1]) out.push(`${label}: motionPromptEn ${mw} слов — нужно 40–60.`);
    const neg = h.motionPromptEn.match(NEGATION)?.[0];
    if (neg) out.push(`${label}: в motionPromptEn отрицание («${neg}») — опишите, что происходит, а не чего нет.`);
    const sticker = h.visualPromptEn.match(STICKER)?.[0];
    if (sticker) out.push(`${label}: никаких наклеек и кружков («${sticker}») — люди рисуются внутри сцены.`);
    const text = h.visualPromptEn.match(READABLE_TEXT)?.[0];
    if (text) out.push(`${label}: читаемый текст в кадре («${text}») — на бумагах и вывесках только линии и простые значки, слово звучит в реплике и субтитре.`);
    if (h.shotMode === "broll_motion") {
      const face = h.visualPromptEn.match(CLOSE_FACE)?.[0];
      if (face) out.push(`${label}: на b-roll люди только на общем плане или со спины («${face}»).`);
      const cam = h.motionPromptEn.match(UNSAFE_CAMERA)?.[0];
      if (cam) out.push(`${label}: опасная камера для Wan («${cam}») — только плавный наезд, мягкая панорама, отъезд, лёгкая ручная камера или перевод фокуса.`);
      const fine = h.motionPromptEn.match(FINE_MOTOR)?.[0];
      if (fine) out.push(`${label}: мелкая моторика или текст из ниоткуда («${fine}») — Wan не вытянет; одно крупное физическое действие в среднем темпе.`);
      if (!SAFE_CAMERA.test(h.motionPromptEn)) out.push(`${label}: в motionPromptEn нет движения камеры — добавьте плавный наезд, панораму, отъезд, ручную камеру или перевод фокуса.`);
      if (!HUMAN.test(h.visualPromptEn)) out.push(`${label}: b-roll без человека — неживой натюрморт; добавьте руки или людей на общем плане.`);
      if (!DEPTH.test(h.visualPromptEn)) out.push(`${label}: b-roll без глубины — опишите передний, средний и задний план.`);
    } else {
      const fingers = h.motionPromptEn.match(FACE_FINGERS)?.[0] ?? h.visualPromptEn.match(FACE_FINGERS)?.[0];
      if (fingers) out.push(`${label}: мелкий жест пальцами у лица («${fingers}») — лучше брови, прищур, улыбка, поворот головы и открытые жесты на уровне груди.`);
    }
    if (listed.size && !listed.has(h.location.trim().toLowerCase())) out.push(`${label}: локация «${h.location}» не из locationsList.`);
    if (i >= 2 && [0, 1, 2].every((k) => scenes[i - k].hybrid?.location.trim().toLowerCase() === h.location.trim().toLowerCase()))
      out.push(`${label}: третья сцена подряд в локации «${h.location}» — не больше двух подряд.`);
    if (h.badgeText && [...h.badgeText].length > 28) out.push(`${label}: плашка «${h.badgeText}» длиннее 28 знаков.`);
  });
  return out;
}

/**
 * Delivery checks. Storyteller: after the hook (0–8 s) one narrator carries
 * ~70–80% of the speech. Debate: both heroes speak, neither below a third,
 * and the voice changes hands often.
 */
export function narrativeIssues(scenes: SceneItem[], mode?: "storyteller" | "debate"): string[] {
  if (!mode || !scenes.length) return [];
  if (mode === "storyteller") {
    const after = speakerSeconds(scenes, STORY_HOOK_SEC);
    const total = Object.values(after).reduce((a, b) => a + b, 0);
    const lead = Math.max(0, ...Object.values(after));
    return total > 0 && lead / total < NARRATOR_SHARE
      ? [`Сторителлер: после хука один рассказчик ведёт ${Math.round((lead / total) * 100)}% речи — нужно 70–80%.`] : [];
  }
  const all = speakerSeconds(scenes);
  const total = Object.values(all).reduce((a, b) => a + b, 0);
  const out: string[] = [];
  const minor = Math.min(all.MADINA ?? 0, all.P08 ?? 0);
  if (total > 0 && minor / total < 0.3) out.push(`Живой спор: у одного из героев ${Math.round((minor / total) * 100)}% речи — позиции должны сталкиваться почти поровну.`);
  const turns = scenes.slice(1).filter((s, i) => s.hybrid?.speakerId !== scenes[i].hybrid?.speakerId).length;
  if (turns < 4) out.push(`Живой спор: голос переходит от героя к герою только ${turns} раз(а) — нужна перепалка, хотя бы 4 смены.`);
  return out;
}

/**
 * Length of the episode by the real recordings (after voicing, before any
 * clip is paid): outside 45–60 s (with the cut's breaths) the owner is told
 * at checkpoint 2 and can shorten lines (free) before approving.
 */
export function hybridVoicedLengthIssue(scenes: SceneItem[], tailSec = 0.25): string | undefined {
  if (!scenes.every((s) => s.hybrid?.audioDurationSec)) return undefined;
  const total = scenes.reduce((a, s) => a + s.hybrid!.audioDurationSec! + tailSec, 0);
  const [min, max] = HYBRID_EPISODE_SEC;
  if (total > max + 5) return `По реальной озвучке ролик ${total.toFixed(0)} с — дольше ${max} с. Сократите реплики (переозвучка бесплатна для клипов: они ещё не оплачены).`;
  if (total < min - 5) return `По реальной озвучке ролик ${total.toFixed(0)} с — короче ${min} с.`;
  return undefined;
}

/** The self-check of a board; the order's explicit delivery wins over the writer's word. */
export function hybridMetaOf(board: HybridBoard, orderMode?: HybridNarrativeMode): HybridMeta {
  const chosen = orderMode && orderMode !== "auto" ? orderMode : board.narrativeMode === "debate" || board.narrativeMode === "storyteller" ? board.narrativeMode : undefined;
  return { hookSummary: board.hookSummary, oneLinePremise: board.oneLinePremise, locationsList: board.locationsList, ...(chosen ? { narrativeMode: chosen } : {}) };
}

export interface HybridCostLine { label: string; usd: number }

/** What the episode costs before anything is paid (frames, clips, writer, voice, music). */
export function hybridEstimate(scenes: SceneItem[], imageModelId?: string, missingSounds = 0): { lines: HybridCostLine[]; totalUsd: number; note: string } {
  // Start frames in the quality of the «Свадьба в долг» illustrations (Nano Banana), unless the order names another model.
  const image = resolveWaveSpeedImageModel(imageModelId ?? DEFAULT_ORDER_IMAGE_MODEL);
  const frame = (refs: number) => estimateImagePriceUsd(image, { width: 1080, height: 1920, refs });
  let frames = 0, broll = 0, talk = 0, brollSec = 0, talkSec = 0;
  for (const s of scenes) {
    const mode = s.hybrid?.shotMode ?? "broll_motion";
    frames += frame(mode === "talking_closeup" ? 3 : 1);
    const r = hybridRoute(mode, beatSeconds(s));
    if (mode === "broll_motion") { broll += r.usd; brollSec += r.seconds; } else { talk += r.usd; talkSec += r.seconds; }
  }
  const chars = scenes.reduce((a, s) => a + s.ruNarration.length, 0);
  const lines: HybridCostLine[] = [
    { label: `Стартовые кадры: ${scenes.length} × ${image.label}`, usd: frames },
    { label: `B-roll: Wan 2.2 ultra-fast, ${brollSec} с клипов`, usd: broll },
    { label: `Говорящие планы: MAGI-2, ${talkSec} с клипов`, usd: talk },
    { label: "Сценарист: Claude Sonnet, 1–2 прохода (второй — только автоисправление блокирующих замечаний)", usd: 0.16 },
    { label: `Озвучка Azure RU: ${chars} знаков`, usd: (chars / 1_000_000) * 30 },
    { label: "Фоновая музыка", usd: 0.02 },
    ...(missingSounds ? [{ label: `Новые звуки в библиотеку (один раз): ${missingSounds}`, usd: missingSounds * 0.04 }] : []),
  ];
  const totalUsd = Number(lines.reduce((a, l) => a + l.usd, 0).toFixed(2));
  return { lines: lines.map((l) => ({ ...l, usd: Number(l.usd.toFixed(3)) })), totalUsd,
    note: lines.map((l) => `${l.label} ≈ $${l.usd.toFixed(2)}`).join("; ") + `. Итого ≈ $${totalUsd.toFixed(2)}, один дубль, без автопеределок.` };
}

/** What the owner may change by hand in a hybrid scene at checkpoint 1. */
export interface HybridScenePatch { speechRu?: string; visualPromptEn?: string; motionPromptEn?: string; badgeText?: string }

/** Applies the owner's text edits to a scene (pure: the same code saves and checks a draft). */
export function applyHybridPatch(s: SceneItem, patch: HybridScenePatch): SceneItem {
  if (!s.hybrid) return s;
  const next: SceneItem = { ...s, hybrid: { ...s.hybrid } };
  if (typeof patch.speechRu === "string" && patch.speechRu.trim()) {
    next.ruNarration = patch.speechRu.trim().slice(0, 300);
    next.ruSubtitle = next.ruNarration;
    next.sceneTitleRu = next.ruNarration;
  }
  if (typeof patch.visualPromptEn === "string" && patch.visualPromptEn.trim()) {
    next.hybrid!.visualPromptEn = patch.visualPromptEn.trim().slice(0, 1200);
    next.visualDirection = next.hybrid!.visualPromptEn;
  }
  if (typeof patch.motionPromptEn === "string" && patch.motionPromptEn.trim()) next.hybrid!.motionPromptEn = patch.motionPromptEn.trim().slice(0, 1200);
  if (typeof patch.badgeText === "string") next.hybrid!.badgeText = patch.badgeText.trim().slice(0, 40);
  return next;
}

/** Whether a patch changes anything compared with the scene. */
export function hybridPatchChanges(s: SceneItem, patch: HybridScenePatch): boolean {
  const n = applyHybridPatch(s, patch);
  return n.ruNarration !== s.ruNarration || n.hybrid?.visualPromptEn !== s.hybrid?.visualPromptEn || n.hybrid?.motionPromptEn !== s.hybrid?.motionPromptEn || (n.hybrid?.badgeText ?? "") !== (s.hybrid?.badgeText ?? "");
}

/** Delivery rules per narrative mode. */
const NARRATIVE_RULES = {
  storyteller: `РЕЖИМ «СТОРИТЕЛЛЕР» (narrativeMode = "storyteller"): в начале (0–${STORY_HOOK_SEC} с) короткий диалог-хук Мадины и Рустама или парадоксальная сцена; дальше 70–80% ролика ведёт один харизматичный рассказчик (Madina или Rustam) — яркие примеры, визуальные метафоры, сильный финальный вывод. Второй герой — короткие реплики-уколы.`,
  debate: `РЕЖИМ «ЖИВОЙ СПОР» (narrativeMode = "debate"): острое столкновение двух разных позиций Мадины и Рустама. Каждая реплика двигает конфликт, вскрывает абсурд ситуации и ведёт к неожиданному панчу. Голос переходит от героя к герою часто, никто не говорит меньше трети времени.`,
} as const;

/** The writer's task: a story for a cold viewer, visual first, in 10–14 beats. */
export function hybridWriterPrompt(order: Pick<VideoOrder, "topic" | "theses" | "coreMessage" | "verifiedFacts"> & { narrativeMode?: HybridNarrativeMode }, revision?: { scenes: SceneItem[]; meta?: HybridMeta; instruction: string }): string {
  const brief = { topic: order.topic, theses: order.theses, coreMessage: order.coreMessage, notes: order.verifiedFacts };
  const mode = revision?.meta?.narrativeMode ?? (order.narrativeMode && order.narrativeMode !== "auto" ? order.narrativeMode : undefined);
  const delivery = mode
    ? NARRATIVE_RULES[mode]
    : `ПОДАЧА: выбери лучшую для этой темы и назови её в narrativeMode.\n${NARRATIVE_RULES.storyteller}\n${NARRATIVE_RULES.debate}`;
  return `Заказ: ${JSON.stringify(brief)}.

ИСТОРИЯ ДЛЯ ХОЛОДНОГО ЗРИТЕЛЯ. Зритель пришёл с улицы и ничего не знает. Это не подслушанный бытовой спор на лавочке, а короткая история с новостью внутри.
СТРУКТУРА SHORTS: хук (0–4 с) → конфликт или суть новости простыми словами → эскалация с фактами и цифрами из заказа → финальный панч. В первые 5 секунд зрителю на 100% понятно, о ком или о чём речь и в чём суть.
ХУК (первые 3 с, сцена 1): никаких вводных фраз («Привет», «Сегодня поговорим», «Давайте») и табличек — сразу абсурдная, провокационная или острая эмоциональная реплика или ситуация, на крупном эмоциональном плане или в действии.
VISUAL-FIRST BEAT SHEET: ${HYBRID_SCENES_MIN}–${HYBRID_SCENES_MAX} сцен по 3–5 с (вся речь ${HYBRID_EPISODE_SEC[0]}–${HYBRID_EPISODE_SEC[1]} с). Одна и та же локация — не больше 2 сцен подряд. Локации назови коротко и одинаково в location и в locationsList.
${delivery}
РЕЖИМЫ СЦЕН (shotMode):
- talking_closeup — ${TALK_SCENES[0]}–${TALK_SCENES[1]} ключевых эмоциональных блоков, около 30–35% времени. Каждый — плотный цельный блок речи одного героя на ${TALK_BLOCK_SEC[0]}–${TALK_BLOCK_SEC[1]} с (2–3 связанные фразы подряд, без пауз). Короткие реплики и перебивки (меньше ${SHORT_LINE_SEC} с) — только broll_motion, голос за кадром. Говорит в кадр только Madina или Rustam: средний или крупный план (по грудь или по пояс), лицом в камеру или в 3/4, внутри сцены. В visualPromptEn опиши место, позу, руки, свет; героя называй «the woman» (Madina) или «the man» (Rustam) — их внешность студия даёт рисунком из листа героя.
- broll_motion — 65–70% времени: многослойная сцена с глубиной — передний план (руки, предмет), средний (люди на общем плане или со спины), задний (зал, двор, улица). В кадре всегда есть человек или руки — не пустой натюрморт. Голос за кадром — тоже Madina или Rustam (speaker). Других людей крупно не рисуем.
ДВИЖЕНИЕ B-ROLL (motionPromptEn): ровно одно понятное физическое действие в среднем темпе (рука кладёт папку, человек проходит, дверь открывается, пиалу наливают) — без мелкой работы пальцами (не печатать, не писать, не считать купюры) и без текста или печатей, возникающих из ниоткуда; безопасная камера — slow push-in, gentle pan, pull-back, subtle handheld или rack focus (никаких orbit, 360, whip-pan и быстрых вращений); лёгкая атмосфера фона — тени, свет, пар, гирлянды, силуэты не в фокусе.
ИГРА В ГОВОРЯЩЕМ ПЛАНЕ (talking_closeup): живая мимика — брови, прищур, улыбка, движения головы и корпуса, умеренные открытые жесты на среднем плане; без мелких жестов пальцами прямо перед лицом.
ТЕКСТ НА ЭКРАНЕ: экран чистый — только картинка и короткие субтитры, никаких плашек и табличек. На бумагах, экранах и вывесках внутри кадра — только линии, цветные блоки и простые значки, без читаемых слов и цифр; нужное слово звучит в реплике.
Никаких круглых наклеек, кружков и аватаров: все персонажи нарисованы и двигаются внутри сцены.
СРЕДА — УЗБЕКИСТАН ТАМ, ГДЕ ЭТО УМЕСТНО. setting = "uzbekistan", если сцена про быт, людей, улицы, офисы, банки или события в Узбекистане: современный Ташкент — местная архитектура и интерьеры, сум или нейтральные бумаги, бланки без английских надписей, никаких долларов и американских мраморных банков; прохожие в современной одежде с аккуратными национальными деталями без лубка; пиши это прямо в visualPromptEn (например "modern Tashkent bank branch", "Uzbek som banknotes"). setting = "metaphor", если сцена — визуальная метафора, притча, мировой или спортивный пример: рисуй подходящую по смыслу локацию (стадион, шахматная доска, мировая биржа, сказочный лес) и не навязывай туда двор, чайхану или дастархан. Колорит — там, где он органичен по сюжету, а не в каждом кадре.
ЗВУК: ambience — живой фон места из словаря (${HYBRID_AMBIENCE.join(", ")}), мягко под речью; sfx — 0–2 предметных звука из словаря (${HYBRID_SFX.filter((t) => t !== "whoosh").join(", ")}), которые зритель «видит» в кадре: стук печати, щелчки калькулятора, звон пиал, шелест купюр, тиканье часов. Переходных свистов (whoosh) нет: только чистые склейки, фон места и музыка.
ПОЛЯ: emotion — эмоция героя на стартовом кадре; setting — "uzbekistan" или "metaphor" (см. СРЕДА); visualPromptEn — стартовый 2D-кадр 9:16 по-английски, сочная 2D-иллюстрация; motionPromptEn — движение камеры и объектов, 40–60 слов, по-английски, без отрицаний (описывай, что происходит); speechRu — живая устная фраза до ${HYBRID_SPEECH_MAX_WORDS} слов: коротко, разговорно, с характером и иронией.
АНТИ-НЕЙРОСЛОП: запрещены канцелярит и учебниковые «вопрос — ответ» (« Пять лет — это сколько платежей?» — «Шестьдесят»); запрещены шаблоны ${SLOP_PATTERNS.map(([, n]) => n).join(", ")}.
САМОПРОВЕРКА: narrativeMode — какая подача использована; hookSummary — что зритель понимает за первые 4 с; oneLinePremise — суть ролика одной фразой; locationsList — все локации.
Без точных дат, номеров законов и статистики, которых нет в заказе.

${LIVE_SPEECH_RULES}
${revision ? `\nПРАВКА. Текущий план: ${JSON.stringify({ meta: revision.meta, scenes: revision.scenes.map((s) => ({ ...s.hybrid, speechRu: s.ruNarration })) })}\nЧто изменить: ${revision.instruction}\nОстальное сохрани.` : ""}`;
}

export async function writeHybridBoard(
  order: Pick<VideoOrder, "topic" | "theses" | "coreMessage" | "verifiedFacts"> & { narrativeMode?: HybridNarrativeMode },
  revision?: { scenes: SceneItem[]; meta?: HybridMeta; instruction: string }
): Promise<{ board: HybridBoard; usage: ThinkingUsage; model: string }> {
  const res = await runThinkingJson<HybridBoard>({
    role: "hybrid_script", schema: HYBRID_SCHEMA, maxTokens: 16000,
    system: "Ты сценарист вертикальных роликов Sunny Studio для холодного зрителя: история с новостью внутри, визуально, коротко, живой русской речью. Герои в кадре — Мадина и Рустам.",
    prompt: hybridWriterPrompt(order, revision),
  });
  return { board: res.data, usage: res.usage, model: res.model };
}

/** Where the hero's look comes from: front turnaround and the emotion sprite of the sheet. */
export function heroRefPaths(speakerId: string, emotion: string, root = process.cwd()): string[] {
  const sprite = HYBRID_EMOTIONS[emotion as HybridEmotion] ?? "neutral";
  return [path.join(root, "cast/packs", speakerId, "turnaround.png"), path.join(root, "cast/packs", speakerId, "portrait/front", `${sprite}.png`)];
}
