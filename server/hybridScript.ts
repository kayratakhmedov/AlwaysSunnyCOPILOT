// The writer of the series and the studio's checks of what it writes.
//
// Three heroes (server/castRegistry.ts): keeper («Наш Кощей», owner of a
// closed chaikhana) argues with daughter and mechanic, who voice the viewer's
// fears and household clichés; step by step keeper takes the clichés apart
// and in the last scene looks into the camera and puts the hard full stop.
// Lines are live spoken Uzbek in today's Latin alphabet by default (o', g',
// sh, ch, ng); Russian is a secondary option (STUDIO_LANGUAGE=ru or the order).
//
// Every scene goes to one video model: talking_closeup → MAGI-2 (the hero
// speaks the line with MAGI's own voice), broll_motion → Wan 2.2 ultra-fast
// (5 s, the line is an off-screen voice of one of the heroes).
import { js, runThinkingJson, type ThinkingUsage } from "./llm.js";
import { CAST, CAST_IDS, emotionsOf, isCastId, propOfPicture } from "./castRegistry.js";
import { AMBIENCE_TAGS, SFX_TAGS, ambienceFromWords } from "./sound.js";
import { syllables } from "./speechTrim.js";
import { DEFAULT_ORDER_IMAGE_MODEL, HYBRID_BROLL_MODEL, HYBRID_TALK_MODEL, estimateImagePriceUsd, resolveWaveSpeedImageModel } from "./waveSpeed.js";
import { normalizeUzbek } from "./uzbekScript.js";
import type { CastId, EpisodeMeta, Language, Order, Scene, Setting, ShotMode } from "./types.js";

export { HYBRID_BROLL_MODEL, HYBRID_TALK_MODEL };

/** Live catalog prices (wavespeed.ai, 2026-12-14): Wan 2.2 ultra-fast $0.02/s, MAGI-2 $0.08/s (4–30 s). */
export const BROLL_USD_PER_SEC = 0.02;
export const TALK_USD_PER_SEC = 0.08;
/** Wan 2.2 ultra-fast makes 5 or 8 s; the series uses the 5-second slot only. */
export const BROLL_CLIP_SEC = 5;
/** One off-screen line per b-roll: it must fit the 5-second slot with a breath. */
export const BROLL_LINE_MAX_SEC = 4.5;
/**
 * A talking block: one hero, one breath of speech. Owner, 15.12.2026: 2.0–3.5 s,
 * so with MAGI-2's air the clip is 4–5 s (the model's sweet spot, $0.32–0.40).
 */
export const TALK_LINE_SEC: [number, number] = [2.0, 3.5];
/** MAGI-2 starts speaking after up to ~0.9 s of air and leaves a tail (live tests 2026-12-15): the clip is longer than the line. */
export const MAGI_AIR_SEC = 1.3;
export const SCENES: [number, number] = [10, 16];
export const EPISODE_SEC: [number, number] = [40, 60];
export const LINE_MAX_WORDS = 16;
export const MOTION_WORDS: [number, number] = [20, 60];

/** The order's language: Uzbek Latin unless the order or STUDIO_LANGUAGE says Russian. */
export function studioLanguage(env: NodeJS.ProcessEnv = process.env): Language {
  return env.STUDIO_LANGUAGE?.trim().toLowerCase() === "ru" ? "ru" : "uz";
}

/** Seconds a line takes when spoken: Uzbek ≈ 4 syllables/s (MAGI-2 live clips), Russian ≈ 5. */
export function estimateSpeechSec(text: string, language: Language = "uz"): number {
  const n = text.trim().split(/\s+/).filter(Boolean).reduce((a, w) => a + syllables(w), 0);
  return Number((0.2 + n / (language === "uz" ? 4 : 5)).toFixed(2));
}

/** Seconds of a scene's line: the real recording or measured speech when there is one, else the estimate. */
export function lineSeconds(s: Pick<Scene, "line" | "voice" | "speech">, language: Language = "uz"): number {
  if (s.voice?.durationSec && s.voice.status === "elevenlabs_tts") return s.voice.durationSec;
  if (s.speech) return Number((s.speech.end - s.speech.start).toFixed(2));
  return estimateSpeechSec(s.line, language);
}

/** Video model, clip length and price of one scene. */
export function routeOf(mode: ShotMode, speechSec: number): { modelId: string; seconds: number; usd: number } {
  if (mode === "broll_motion") return { modelId: HYBRID_BROLL_MODEL, seconds: BROLL_CLIP_SEC, usd: Number((BROLL_CLIP_SEC * BROLL_USD_PER_SEC).toFixed(3)) };
  const seconds = Math.max(4, Math.min(30, Math.ceil(speechSec + MAGI_AIR_SEC - 1e-6)));
  return { modelId: HYBRID_TALK_MODEL, seconds, usd: Number((seconds * TALK_USD_PER_SEC).toFixed(3)) };
}

// ---------------------------------------------------------------------------
// The writer's board.

export interface Beat {
  shotMode: ShotMode;
  speaker: CastId;
  onScreen?: CastId[];
  emotion: string;
  setting?: Setting;
  location: string;
  visualPromptEn: string;
  motionPromptEn: string;
  line: string;
  ambience?: string;
  sfx?: string[];
}
export interface Board {
  title: string;
  hookSummary: string;
  oneLinePremise: string;
  locationsList: string[];
  scenes: Beat[];
}

const ALL_EMOTIONS = [...new Set(CAST_IDS.flatMap(emotionsOf))];

export const BOARD_SCHEMA = js.obj({
  title: js.str,
  hookSummary: js.str,
  oneLinePremise: js.str,
  locationsList: js.arr(js.str),
  scenes: js.arr(js.obj({
    shotMode: js.oneOf(["talking_closeup", "broll_motion"]),
    speaker: js.oneOf(CAST_IDS),
    onScreen: js.arr(js.oneOf(CAST_IDS)),
    emotion: js.oneOf(ALL_EMOTIONS),
    setting: js.oneOf(["uzbekistan", "metaphor"]),
    location: js.str,
    visualPromptEn: js.str,
    motionPromptEn: js.str,
    line: js.str,
    ambience: js.oneOf(AMBIENCE_TAGS),
    sfx: js.arr(js.oneOf(SFX_TAGS)),
  })),
});

/** Uzbek Latin of the viewer: one apostrophe shape after o/g (oʻ gʻ), Cyrillic untouched (the check catches it). */
export function cleanLine(text: string, language: Language): string {
  const t = text.replace(/\s+/g, " ").trim();
  return language === "uz" ? normalizeUzbek(t) : t;
}

export function toScenes(board: Board, language: Language = "uz"): Scene[] {
  if (!Array.isArray(board.scenes) || !board.scenes.length) throw Error("Сценарист вернул пустой список сцен.");
  return board.scenes.map((b, index) => {
    const speaker: CastId = isCastId(b.speaker) ? b.speaker : "keeper";
    const shotMode: ShotMode = b.shotMode === "talking_closeup" ? "talking_closeup" : "broll_motion";
    const onScreen = shotMode === "talking_closeup" ? [speaker] : [...new Set((b.onScreen ?? []).filter(isCastId))].slice(0, 3);
    const emotion = emotionsOf(speaker).includes(b.emotion) ? b.emotion : "neutral";
    const sfx = (b.sfx ?? []).filter((x) => SFX_TAGS.includes(x)).slice(0, 2);
    const ambience = b.ambience && AMBIENCE_TAGS.includes(b.ambience) ? b.ambience : ambienceFromWords(`${b.location} ${b.visualPromptEn}`);
    return {
      index, shotMode, speaker, onScreen, emotion,
      setting: b.setting === "metaphor" ? "metaphor" : "uzbekistan",
      location: (b.location ?? "").trim(),
      line: cleanLine(b.line ?? "", language),
      visualPromptEn: (b.visualPromptEn ?? "").trim(),
      motionPromptEn: (b.motionPromptEn ?? "").trim(),
      ...(ambience ? { ambience } : {}),
      ...(sfx.length ? { sfx } : {}),
    } satisfies Scene;
  });
}

export const metaOf = (board: Board): EpisodeMeta => ({ hookSummary: board.hookSummary ?? "", oneLinePremise: board.oneLinePremise ?? "", locationsList: board.locationsList ?? [] });

// ---------------------------------------------------------------------------
// The studio's checks.

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const lower = (s: string) => normalizeUzbek(s).toLowerCase();

/** Neuro-slop and bookish Uzbek: template openings, newspaper words, calques from Russian. */
export const SLOP_UZ: Array<[RegExp, string]> = [
  [/(?<!\p{L})keling[, ]+(?:koʻrib chiqamiz|tushunib olamiz|gaplashamiz|bilib olamiz)/iu, "«keling, ko'rib chiqamiz» (калька «давайте разберёмся»)"],
  [/^\s*bilasizmi/iu, "«bilasizmi…» в начале (калька «а вы знали»)"],
  [/(?<!\p{L})(?:hozirgi|bugungi) (?:zamonda|kunda|davrda)(?!\p{L})/iu, "«hozirgi zamonda» (калька «в наше время»)"],
  [/zamonaviy dunyoda/iu, "«zamonaviy dunyoda» (калька «в современном мире»)"],
  [/hech kimga sir emas/iu, "«hech kimga sir emas» (калька «ни для кого не секрет»)"],
  [/(?<!\p{L})maʼ?lumki(?!\p{L})/iu, "«ma'lumki» (калька «как известно»)"],
  [/shuni (?:taʼ?kidlash|aytib oʻtish) (?:kerak|joiz)/iu, "«shuni ta'kidlash kerak» (канцелярит)"],
  [/(?<!\p{L})(?:ushbu|mazkur|hisoblanadi|amalga oshir\p{L}*|yuzasidan|maqsadida|tegishli tartibda)(?!\p{L})/iu, "газетное слово"],
  [/(?<!\p{L})(?!(?:to|qay|qar|chaq)moqda)\p{L}+moqda(?!\p{L})/iu, "книжное время на -moqda (в речи -yap-)"],
  [/aziz (?:tomoshabin|doʻst)/iu, "«aziz tomoshabinlar» (обращение ведущего)"],
  [/ushbu (?:video|koʻrsatuv)/iu, "«ushbu videoda»"],
  [/bu shunchaki [^,.!?]+ emas[,—–-]?\s*bu\s/iu, "«bu shunchaki X emas, bu Y» (калька «это не просто X, это Y»)"],
];
export const SLOP_RU: Array<[RegExp, string]> = [
  [/а\s+вы\s+знали/i, "«А вы знали…»"],
  [/давайте\s+разбер[её]мся/i, "«Давайте разберёмся»"],
  [/это\s+не\s+просто\s+[^,.!?]+[,—–-]\s*(?:а|это)\s/i, "«Это не просто X, это Y»"],
  [/в\s+современном\s+мире/i, "«В современном мире»"],
  [/в\s+наше\s+время/i, "«В наше время»"],
  [/ни\s+для\s+кого\s+не\s+секрет/i, "«Ни для кого не секрет»"],
  [/как\s+известно/i, "«Как известно»"],
  [/стоит\s+отметить|важно\s+понимать/i, "«Стоит отметить / важно понимать»"],
  [/(?<![а-яё])данн(?:ый|ая|ое|ые|ого|ой)\s|осуществля|в\s+рамках|является\s+(?:одним|одной)|в\s+целях/i, "канцелярит"],
];

/** Warm-up openings that waste the first seconds. */
export const HOOK_INTRO_UZ = /^\s*(salom\p{L}*|assalomu alaykum|bugun (?:gaplash|koʻrib|aytib)\p{L}*|keling|bilasizmi|doʻstlar|xoʻsh|aziz)(?=[\s,.!?:;—-]|$)/iu;
export const HOOK_INTRO_RU = /^\s*(привет\w*|здравствуйте|добрый (?:день|вечер)|сегодня (?:мы|я|поговорим|расскаж)|в этом (?:видео|ролике|выпуске)|давайте|поговорим|итак|знаете ли вы|вы знали|а вы знали|расскажу|друзья)(?=[\s,.!?:;—-]|$)/i;

/** Letters a viewer reads in an Uzbek Latin line: Latin letters, oʻ gʻ, the tutuq, digits and punctuation. */
const UZ_ALLOWED = /^[A-Za-z0-9\s.,!?;:…\-—–"'«»“”‘’()ʻʼ%]*$/;
/** Characters the line has that a viewer's Uzbek Latin does not (Cyrillic, ö ğ ş ç, ı, emoji…). */
export function foreignChars(line: string): string[] {
  const t = normalizeUzbek(line);
  if (UZ_ALLOWED.test(t)) return [];
  return [...new Set([...t].filter((ch) => !UZ_ALLOWED.test(ch)))];
}

const NEGATION = /\b(no|not|never|without|don'?t|doesn'?t|isn'?t|aren'?t|avoid|nothing|none)\b|n't\b/i;
const STICKER = /\b(stickers?|avatars?|badges?|circle(?:d)? (?:portrait|frame|cut-?out)|round (?:portrait|frame|cut-?out)|picture[- ]in[- ]picture|inset)\b/i;
/** Camera moves Wan 2.2 breaks on. */
export const UNSAFE_CAMERA = /\b(orbit\w*|360|whip[- ]?pan\w*|(?:camera|view|shot|frame)\s+(?:\w+\s+){0,2}(?:spins?|spinning|rotates?|rotating|swirls?|flips?|barrel[- ]rolls?)|spins? around|rotates? around|dutch roll)\b/i;
/** Fine finger work, text out of nothing and talking lips: Wan makes them into mush. */
export const WAN_TROUBLE = /\b(typing|types on|writing|writes (?:on|in|a|the|down)|signing|counting (?:the )?(?:bills|banknotes|money|coins|notes)|threading|tying|knitting|scrolling|(?:text|words|letters|numbers|digits|signature) (?:appears?|forms?)|materiali[sz]\w*|out of nowhere|talks?|talking|speaks?|speaking|says?|saying|lips? (?:move|moving)|mouth (?:moves|moving|opens))\b/i;
/** Readable words asked for on papers and signs (the image model writes gibberish). */
export const READABLE_TEXT = /\b(text reads|that reads|which reads|with the words|written (?:on|in|across)|(?<!\b(?:no|without|un|non)[- ]?(?:\w+ )?)(?:lettering|inscriptions?|readable|legible)|headline reads|spelled out)\b|["“«][^"”»]{3,}["”»]/i;
const SAFE_CAMERA = /\b(push(?:es)?[- ]?in|pans?|panning|pull(?:s)?[- ]?back|pulling back|handheld|rack focus|racks? focus|dolly|dollies|tracks?|tracking|tilts?|camera drifts?|slow drift|slow zoom|zooms? (?:in|out)|static)\b/i;
/** The keeper's tea bowl belongs to the table, not to the car or the street. */
const TEA = /\b(piala|tea ?bowl|teacup|tea cup|teapot|green tea)\b/i;
const TEA_PLACE = /chaikhana|teahouse|choyxona|table|dastarkhan|home|kitchen|flat|apartment|courtyard|tapchan|cafe/i;
const TEA_WRONG = /\b(car|driving|steering|street|avenue|road|bus|metro|garage|workshop|repair|stadium|bank|office|shop|store|market|bazaar)\b/i;
/** Steam over plov is the cliché of «Uzbek» stock pictures; it belongs to a meal on the table, not to every shot. */
const PLOV_STEAM = /\b(steam\w*\s+(?:\w+\s+){0,3}(?:plov|pilaf|osh|kazan)|(?:plov|pilaf|kazan)\s+(?:\w+\s+){0,3}steam\w*)\b/i;
const MEAL_PLACE = /chaikhana|teahouse|choyxona|table|dastarkhan|kitchen|wedding|toʻy|to'y|feast|restaurant|cafe|home|courtyard/i;
/** A talking close-up is one face: other people in the frame confuse MAGI-2's lip sync. */
const TALK_CROWD = /\b(people|persons?|men|women|neighbou?rs|friends?|customers?|guests?|relatives|crowd|group|someone|somebody|another (?:man|woman|person|hero)|two (?:people|men|women|faces|heroes)|both of them|listens?|listening)\b/i;
/** Joints of parallel or chained actions: Wan 2.2 does one action well, not three. */
const WAN_CHAIN = /\b(while|meanwhile|simultaneously|at the same time|and then|then|as (?:she|he|they|it) \w+s)\b/gi;
/** Physics Wan 2.2 smears: splashing liquid, falling water, swirling smoke, crowds of small figures. */
const WAN_PHYSICS = /\b(splash\w*|pour\w*\s+(?:\w+\s+){0,2}(?:water|tea|liquid|milk)|waterfall|waves?|ripples?|raindrops?|fountain|swirling smoke|confetti|crowd (?:moves|walks|dances)|dancing crowd|flock)\b/i;
/** A subject that moves: without it and with a static camera the clip is a still photograph. */
const SUBJECT_MOTION = /\b(\w+s (?:in|out|up|down|away|past|across|through|toward|towards|into|over|forward|back)|moves?|walks?|turns?|opens?|closes?|drives?|passes?|rises?|falls?|slides?|steps?|lifts?|puts?|sets?|places?|leans?|drifts?|flickers?|sways?|rolls?|glides?|swings?|shifts?|nods?|blinks?|sweeps?)\b/i;

/**
 * The studio's checks of a board (the same code checks the writer's pass,
 * the owner's unsaved edits and the plan before approval).
 */
export function scriptIssues(scenes: Scene[], meta: Partial<EpisodeMeta> | undefined, language: Language = "uz"): string[] {
  const out: string[] = [];
  if (!meta?.hookSummary?.trim()) out.push("Нет hookSummary: что зритель понимает за первые 3 с.");
  if (!meta?.oneLinePremise?.trim()) out.push("Нет oneLinePremise: суть ролика одной фразой.");
  if (scenes.length < SCENES[0] || scenes.length > SCENES[1]) out.push(`Сцен ${scenes.length}: нужно от ${SCENES[0]} до ${SCENES[1]}.`);
  const secs = scenes.map((s) => lineSeconds(s, language));
  const total = secs.reduce((a, b) => a + b, 0);
  if (total < EPISODE_SEC[0] - 3 || total > EPISODE_SEC[1] + 5) out.push(`Речь звучит около ${total.toFixed(0)} с: нужно ${EPISODE_SEC[0]}–${EPISODE_SEC[1]} с.`);
  const brollSec = scenes.reduce((a, s) => a + (s.shotMode === "broll_motion" ? BROLL_CLIP_SEC : 0), 0);
  const talkSec = scenes.reduce((a, s, i) => a + (s.shotMode === "talking_closeup" ? secs[i] : 0), 0);
  const brollN = scenes.filter((s) => s.shotMode === "broll_motion").length;
  if (brollN <= scenes.length - brollN || brollSec <= talkSec) out.push(`B-roll (Wan 2.2) должно быть больше говорящих планов: сейчас ${brollN} из ${scenes.length} сцен.`);
  const speakers = new Set(scenes.map((s) => s.speaker));
  if (!speakers.has("keeper") || !(speakers.has("daughter") || speakers.has("mechanic"))) out.push("Спор: говорят keeper и хотя бы один оппонент (daughter или mechanic).");
  const last = scenes[scenes.length - 1];
  if (last && !(last.shotMode === "talking_closeup" && last.speaker === "keeper")) out.push("Финал: последняя сцена — keeper крупно в камеру (talking_closeup), жёсткая точка.");
  const firstLine = scenes[0]?.line ?? "";
  const intro = firstLine.match(language === "uz" ? HOOK_INTRO_UZ : HOOK_INTRO_RU)?.[0];
  if (intro) out.push(`Сцена 1: вводная фраза в хуке («${intro.trim()}») — первая секунда начинается сразу с острой реплики или ситуации.`);
  const listed = new Set((meta?.locationsList ?? []).map((l) => l.trim().toLowerCase()));
  const slop = language === "uz" ? SLOP_UZ : SLOP_RU;

  scenes.forEach((s, i) => {
    const label = `Сцена ${i + 1}`;
    const w = words(s.line).length;
    if (!w) out.push(`${label}: пустая реплика.`);
    if (w > LINE_MAX_WORDS) out.push(`${label}: реплика ${w} слов — не больше ${LINE_MAX_WORDS}.`);
    if (language === "uz") {
      const bad = foreignChars(s.line);
      if (bad.length) out.push(`${label}: в узбекской реплике нечитаемые или чужие знаки (${bad.join(" ")}) — только сегодняшняя латиница: o', g', sh, ch, ng.`);
    } else if (/[A-Za-z]{4,}/.test(s.line.replace(/[«"].*?[»"]/g, ""))) {
      out.push(`${label}: в русской реплике латиница — пишите по-русски.`);
    }
    for (const [re, name] of slop) if (re.test(language === "uz" ? lower(s.line) : s.line)) out.push(`${label}: нейрослоп ${name} — скажите живой фразой.`);
    if (i > 0 && textbookPair(scenes[i - 1].line, s.line)) out.push(`${label}: учебниковый «вопрос — ответ» («${scenes[i - 1].line}» — «${s.line}»).`);
    if (s.shotMode === "broll_motion") {
      const chain = s.motionPromptEn.match(WAN_CHAIN) ?? [];
      if (chain.length >= 2) out.push(`${label}: Wan не вытянет цепочку действий («${chain.join("», «")}») — одно понятное действие на 5 с.`);
      const physics = s.motionPromptEn.match(WAN_PHYSICS)?.[0];
      if (physics) out.push(`${label}: трудная физика для Wan («${physics}») — брызги, лужи, толпа плывут; лучше движение предмета или камеры.`);
      const onlyStatic = /\bstatic\b/i.test(s.motionPromptEn) && !SAFE_CAMERA.test(s.motionPromptEn.replace(/\bstatic\b/gi, "")) && !SUBJECT_MOTION.test(s.motionPromptEn);
      if (onlyStatic) out.push(`${label}: статичная камера и ничего не движется — клип будет фотографией; дайте одно движение предмета или лёгкий наезд.`);
      if (secs[i] > BROLL_LINE_MAX_SEC + 0.05) out.push(`${label}: закадровая реплика ≈${secs[i].toFixed(1)} с — под 5-секундный b-roll не больше ${BROLL_LINE_MAX_SEC} с; разделите мысль на два b-roll.`);
      const cam = s.motionPromptEn.match(UNSAFE_CAMERA)?.[0];
      if (cam) out.push(`${label}: опасная камера для Wan («${cam}») — плавный наезд, панорама, отъезд, лёгкая ручная камера или перевод фокуса.`);
      const trouble = s.motionPromptEn.match(WAN_TROUBLE)?.[0];
      if (trouble) out.push(`${label}: Wan не вытянет («${trouble}») — без мелкой моторики, текста и говорящих губ; одно понятное действие.`);
      if (!SAFE_CAMERA.test(s.motionPromptEn)) out.push(`${label}: в motionPromptEn нет движения камеры — одно понятное действие камеры или объекта.`);
    } else {
      if (secs[i] < TALK_LINE_SEC[0] - 0.15 || secs[i] > TALK_LINE_SEC[1] + 0.15)
        out.push(`${label}: говорящий план MAGI-2 — реплика ${TALK_LINE_SEC[0]}–${TALK_LINE_SEC[1]} с (сейчас ≈${secs[i].toFixed(1)} с); длинную мысль отдайте b-roll.`);
      const crowd = `${s.visualPromptEn} ${s.motionPromptEn}`.match(TALK_CROWD)?.[0];
      const others = CAST_IDS.filter((id) => id !== s.speaker && s.visualPromptEn.toLowerCase().includes(CAST[id].labelEn.replace(/^the /, "").toLowerCase()));
      if (crowd || others.length) out.push(`${label}: в говорящем плане только ${s.speaker} — ${others.length ? `в кадре названы ${others.join(", ")}` : `«${crowd}»`}; второе лицо сбивает синхрон губ MAGI-2.`);
    }
    for (const [field, text] of [["visualPromptEn", s.visualPromptEn], ["motionPromptEn", s.motionPromptEn]] as const) {
      if (!text.trim()) out.push(`${label}: пустой ${field}.`);
      if (/\p{Script=Cyrillic}/u.test(text)) out.push(`${label}: ${field} только по-английски.`);
    }
    const mw = words(s.motionPromptEn).length;
    if (mw && (mw < MOTION_WORDS[0] || mw > MOTION_WORDS[1])) out.push(`${label}: motionPromptEn ${mw} слов — нужно ${MOTION_WORDS[0]}–${MOTION_WORDS[1]}: одно действие без перегруза деталями.`);
    const neg = s.motionPromptEn.match(NEGATION)?.[0];
    if (neg) out.push(`${label}: в motionPromptEn отрицание («${neg}») — опишите, что происходит.`);
    const sticker = s.visualPromptEn.match(STICKER)?.[0];
    if (sticker) out.push(`${label}: никаких наклеек и кружков («${sticker}») — герои внутри сцены.`);
    const text = s.visualPromptEn.match(READABLE_TEXT)?.[0];
    if (text) out.push(`${label}: читаемый текст в кадре («${text}») — на бумагах и вывесках без слов, слово звучит в реплике.`);
    {
      // The piala named in the prompt, or carried in by the picture of the hero (keeper's signature picture holds one).
      const tea = s.visualPromptEn.match(TEA)?.[0] ?? (s.onScreen.includes(s.speaker) || s.shotMode === "talking_closeup" ? propOfPicture(s.speaker, s.emotion) : undefined);
      const place = `${s.location} ${s.visualPromptEn}`;
      if (tea && TEA_WRONG.test(place) && !TEA_PLACE.test(s.location)) out.push(`${label}: пиала («${tea}») не к месту («${s.location}») — пиала только за столом, в чайхане или дома${tea === "piala" ? "; в этой сцене эмоция не signature" : ""}.`);
      const plov = `${s.visualPromptEn} ${s.motionPromptEn}`.match(PLOV_STEAM)?.[0];
      if (plov && !MEAL_PLACE.test(s.location)) out.push(`${label}: пар над пловом («${plov}») без застолья — штамп; плов только там, где едят.`);
    }
    if (!s.ambience && !s.sfx?.length) out.push(`${label}: нет звука места (ambience) и предметного звука (sfx).`);
    if (listed.size && !listed.has(s.location.trim().toLowerCase())) out.push(`${label}: локация «${s.location}» не из locationsList.`);
    if (i >= 2 && [0, 1, 2].every((k) => scenes[i - k].location.trim().toLowerCase() === s.location.trim().toLowerCase()))
      out.push(`${label}: третья сцена подряд в «${s.location}» — бодрый монтаж, не больше двух подряд.`);
  });
  return out;
}

/** A textbook exchange: a «how much / what is» question answered by a bare word or two. */
function textbookPair(q: string, a: string): boolean {
  if (!/\?\s*$/.test(q.trim()) || !/(qancha|nechta|nima degani|nima u|kim u|сколько|что такое|какой|кто такой)/i.test(q)) return false;
  return words(a.replace(/[.!…]+$/, "")).length <= 3;
}

/** Notes that buy known waste: blocked before the owner's approval. */
export function blockingIssues(issues: string[]): string[] {
  return issues.filter((t) => /только по-английски|пустая реплика|пустой |нечитаемые|латиница —|нейрослоп|учебниковый|вводная фраза|опасная камера|Wan не вытянет|читаемый текст|наклеек|под 5-секундный|говорящий план MAGI-2|в говорящем плане только|пиала .* не к месту|Финал:|Спор:|слов — не больше/.test(t));
}

/** Blocks no owner override lifts: text the models cannot read, empty lines, lines no clip can carry. */
export function hardIssues(issues: string[]): string[] {
  return issues.filter((t) => /только по-английски|пустая реплика|пустой |нечитаемые|под 5-секундный/.test(t));
}

export function checkpointVerdict(issues: string[], ownerEdits = 0): { blocking: string[]; advice: string[]; hard: string[]; overridable: boolean } {
  const blocking = blockingIssues(issues);
  const hard = hardIssues(blocking);
  return { blocking, advice: issues.filter((t) => !blocking.includes(t)), hard, overridable: blocking.length > 0 && hard.length === 0 && ownerEdits > 0 };
}

// ---------------------------------------------------------------------------
// Estimate.

export function estimate(scenes: Scene[], language: Language, opts: { imageModelId?: string; missingSounds?: number; elevenLabsReady?: boolean } = {}): { lines: Array<{ label: string; usd: number }>; totalUsd: number; note: string } {
  const image = resolveWaveSpeedImageModel(opts.imageModelId ?? DEFAULT_ORDER_IMAGE_MODEL);
  let frames = 0, broll = 0, talk = 0, talkSec = 0, brollN = 0;
  for (const s of scenes) {
    frames += estimateImagePriceUsd(image, { width: 1080, height: 1920, refs: s.shotMode === "talking_closeup" ? 2 : Math.max(1, s.onScreen.length) });
    const r = routeOf(s.shotMode, lineSeconds(s, language));
    if (s.shotMode === "broll_motion") { broll += r.usd; brollN++; } else { talk += r.usd; talkSec += r.seconds; }
  }
  const voChars = scenes.filter((s) => s.shotMode === "broll_motion").reduce((a, s) => a + [...s.line].length, 0);
  const lines = [
    { label: `Стартовые кадры: ${scenes.length} × ${image.label}`, usd: frames },
    { label: `B-roll: Wan 2.2 ultra-fast, ${brollN} × ${BROLL_CLIP_SEC} с`, usd: broll },
    { label: `Говорящие планы: MAGI-2 со своим голосом, ${talkSec} с`, usd: talk },
    { label: "Сценарист: Claude Sonnet, 1–2 прохода", usd: 0.16 },
    { label: "Фоновая музыка", usd: 0.02 },
    ...(opts.missingSounds ? [{ label: `Новые звуки в библиотеку (один раз): ${opts.missingSounds}`, usd: opts.missingSounds * 0.04 }] : []),
  ];
  const totalUsd = Number(lines.reduce((a, l) => a + l.usd, 0).toFixed(2));
  const vo = opts.elevenLabsReady
    ? ` ElevenLabs: ${voChars} знаков закадра (по тарифу аккаунта, не входит в сумму).`
    : ` Закадр b-roll (${voChars} знаков) ждёт голосов ElevenLabs: в этой сборке слоты без голоса, с субтитрами.`;
  return { lines: lines.map((l) => ({ ...l, usd: Number(l.usd.toFixed(3)) })), totalUsd,
    note: lines.map((l) => `${l.label} ≈ $${l.usd.toFixed(2)}`).join("; ") + `. Итого ≈ $${totalUsd.toFixed(2)}, один дубль.${vo}` };
}

// ---------------------------------------------------------------------------
// Owner's edits.

export interface ScenePatch {
  line?: string;
  visualPromptEn?: string;
  motionPromptEn?: string;
  speaker?: CastId;
  shotMode?: ShotMode;
  emotion?: string;
}

/**
 * The owner's edit of one scene. A talking close-up shows only its speaker;
 * an emotion the hero has no picture for falls back to neutral.
 */
export function applyPatch(s: Scene, patch: ScenePatch, language: Language = "uz"): Scene {
  const next: Scene = { ...s };
  if (typeof patch.line === "string" && patch.line.trim()) next.line = cleanLine(patch.line, language).slice(0, 300);
  if (typeof patch.visualPromptEn === "string" && patch.visualPromptEn.trim()) next.visualPromptEn = patch.visualPromptEn.trim().slice(0, 1200);
  if (typeof patch.motionPromptEn === "string" && patch.motionPromptEn.trim()) next.motionPromptEn = patch.motionPromptEn.trim().slice(0, 1200);
  if (isCastId(patch.speaker)) next.speaker = patch.speaker;
  if (patch.shotMode === "talking_closeup" || patch.shotMode === "broll_motion") next.shotMode = patch.shotMode;
  if (typeof patch.emotion === "string") next.emotion = patch.emotion;
  if (next.shotMode === "talking_closeup") next.onScreen = [next.speaker];
  else if (s.shotMode === "talking_closeup" && next.shotMode === "broll_motion") next.onScreen = [];
  if (!emotionsOf(next.speaker).includes(next.emotion)) next.emotion = "neutral";
  return next;
}

export function patchChanges(s: Scene, patch: ScenePatch, language: Language = "uz"): boolean {
  const n = applyPatch(s, patch, language);
  return (["line", "visualPromptEn", "motionPromptEn", "speaker", "shotMode", "emotion"] as const).some((k) => n[k] !== s[k]) || n.onScreen.join() !== s.onScreen.join();
}

// ---------------------------------------------------------------------------
// The writer.

const castBrief = () => CAST_IDS.map((id) => {
  const c = CAST[id];
  return `- ${id} («${c.nameRu}»): ${c.role}. Речь: ${c.voiceRu}. Эмоции стартового кадра: ${emotionsOf(id).join(", ")} (neutral — спокойный план по грудь, signature — фирменное действие${id === "keeper" ? ": держит пиалу" : id === "daughter" ? ": придерживает жилет и протягивает ладонь" : ": показывает автомобильный ключ"}). В visualPromptEn называй его «${c.labelEn}» — внешность студия даёт рисунком из листа героя.`;
}).join("\n");

const LANGUAGE_RULES: Record<Language, string> = {
  uz: `ЯЗЫК РЕПЛИК (поле line): живой разговорный узбекский Ташкента сегодняшней латиницей — o', g', sh, ch, ng; без кириллицы и без букв ö ğ ş ç. Не перевод с русского, а то, что герой сказал бы сам:
- настоящее время на -yap- («Nima qilyapsan?»), не книжное -moqda; в речи нет «ushbu», «mazkur», «amalga oshirmoq», «hisoblanadi»;
- частицы и междометия: -chi, -da, -ku, -a, axir, mana, qani, voy, ie, obbo — одна-две на реплику;
- «siz» старшим (daughter и mechanic к keeper: «aka»), «sen» ровесникам и младшим; keeper к молодым на «sen»;
- узбекский порядок слов и свои обороты; русскую идиому не переводят по словам;
- слова, которые в Ташкенте говорят каждый день (telefon, mashina, kredit), не заменяй книжными синонимами.`,
  ru: `ЯЗЫК РЕПЛИК (поле line): живая разговорная русская речь Ташкента: обрывки фраз, частицы «ну», «же», «вот», «слушай» — одна-две на реплику; без канцелярита; обращения «ака», «опа».`,
};

const SLOP_LIST = (l: Language) => (l === "uz" ? SLOP_UZ : SLOP_RU).map(([, n]) => n).join(", ");

export function writerPrompt(order: Pick<Order, "topic" | "theses" | "coreMessage" | "language">, revision?: { scenes: Scene[]; meta?: EpisodeMeta; instruction: string }): string {
  const language = order.language ?? "uz";
  const brief = { topic: order.topic, theses: order.theses, coreMessage: order.coreMessage };
  return `Заказ: ${JSON.stringify(brief)}.

СЕРИАЛ «В Узбекистане всегда солнечно». Вертикальный ролик ${EPISODE_SEC[0]}–${EPISODE_SEC[1]} с для холодного взрослого зрителя.
ГЕРОИ (говорят только они):
${castBrief()}

ДРАМАТУРГИЯ: живой спор. daughter и mechanic возражают keeper (и при необходимости друг другу), вслух произносят бытовые штампы, страхи и сомнения зрителя — всерьёз, своими словами, как неглупые люди. keeper шаг за шагом разрушает их стереотипы: спокойным вопросом, точной деталью, простым расчётом, а не лекцией. В ФИНАЛЕ (последняя сцена) keeper смотрит прямо в камеру (talking_closeup) и ставит жёсткую точку одной короткой фразой.
Пиала зелёного чая keeper — только там, где уместна локация (за столом, в чайхане, дома); в машине, на улице, в автосервисе, банке, офисе её нет, и keeper не привязан к столу (эмоция signature у keeper — это кадр с пиалой, только там же). Плов и пар над ним — только если в сюжете застолье.

ХУК: с первой секунды — острая реплика или ситуация, без вводных («Salom», «Bugun gaplashamiz», «Keling», «Bilasizmi»). Бодрый монтаж: ${SCENES[0]}–${SCENES[1]} сцен, смена плана каждые 2–5 с, одна локация не больше двух сцен подряд.

РЕЖИМЫ СЦЕН (shotMode), соотношение диктует сюжет, но broll_motion должно быть больше:
- talking_closeup → MAGI-2: герой говорит в камеру своим голосом (MAGI-2 озвучивает реплику сама). Один герой в кадре — больше ни одного лица, даже на заднем плане; одна короткая реплика ${TALK_LINE_SEC[0]}–${TALK_LINE_SEC[1]} с (6–12 слогов); план по грудь, лицом в камеру или в 3/4, внутри сцены. onScreen = [speaker].
- broll_motion → Wan 2.2 ultra-fast, 5 с: картинка-перебивка, а поверх — закадровая реплика одного из наших героев (speaker). Одна реплика до ~${BROLL_LINE_MAX_SEC} с на один b-roll; длинную мысль дроби на несколько b-roll подряд. В кадре могут быть наши герои общим планом или со спины (onScreen), но никто не говорит в кадре; другие люди — только массовкой на общем плане или со спины.

ПРАВИЛА ДЛЯ WAN 2.2 (motionPromptEn, ${MOTION_WORDS[0]}–${MOTION_WORDS[1]} слов, по-английски, без отрицаний): ровно одно понятное действие объекта плюс, по желанию, одно движение камеры — без «while», «then» и цепочек; что-то в кадре обязательно движется, иначе клип станет фотографией; без брызг, льющейся воды и движущейся толпы; действие в среднем темпе (рука ставит пиалу, дверь открывается, машина проезжает, свет фар скользит по стене); безопасная камера — slow push-in, gentle pan, pull-back, subtle handheld, rack focus или static; без перегруза деталями, без говорящих губ, без мелкой работы пальцами (не печатать, не писать, не считать купюры), без текста из ниоткуда, без тонкого мерцающего контура; лёгкая атмосфера — пар, пыль в луче, огни машин.
ИГРА В ГОВОРЯЩЕМ ПЛАНЕ (talking_closeup, motionPromptEn): брови, прищур, полуулыбка, поворот головы, умеренный жест на уровне груди; без пальцев у лица.

СТИЛЬ (visualPromptEn, по-английски): кадр 9:16 в живописной 3D-анимации в духе Arcane (студия Fortiche) — мазки кисти на коже, ткани и стенах, контровой свет, тёплый янтарный свет на лицах против холодных бирюзовых и изумрудных теней. Место, поза, руки, свет — коротко и конкретно. Без надписей: бумаги, экраны и вывески без читаемых слов.
СРЕДА: setting = "uzbekistan" — реальный сегодняшний Узбекистан: улицы и вечерние проспекты Ташкента с огнями машин, кофейни, новостройки и дворы-многоэтажки, автосервисы, офисы, банки, квартиры, базары, закрытая чайхана keeper. Национальные детали (икат, резное дерево, пиала, дўппи, махаллинские ворота) — только по сюжету, без музейной лубочности и без пара над пловом в каждой сцене. setting = "metaphor" — если сцена визуальная метафора (тогда место по смыслу).
ЗВУК: ambience — фон места из словаря (${AMBIENCE_TAGS.join(", ")}); sfx — 0–2 предметных звука из словаря (${SFX_TAGS.join(", ")}), которые зритель видит. Никаких свистов перехода.
ЭКРАН ЧИСТЫЙ: только картинка и субтитры; никаких плашек, наклеек и кружков-аватаров.

${LANGUAGE_RULES[language]}
РЕПЛИКА: до ${LINE_MAX_WORDS} слов, устная, с характером героя. Чувство не называют, а выдают ответом, паузой, вопросом.
АНТИ-НЕЙРОСЛОП: запрещены канцелярит, кальки с русского, учебниковые «вопрос — ответ» и шаблоны: ${SLOP_LIST(language)}.
Без точных дат, номеров законов и статистики, которых нет в заказе.

САМОПРОВЕРКА: title — название ролика на языке реплик; hookSummary — что зритель понимает за первые 3 с (по-русски); oneLinePremise — суть одной фразой (по-русски); locationsList — все локации (коротко, одинаково с полем location).
${revision ? `\nПРАВКА. Текущий план: ${JSON.stringify({ meta: revision.meta, scenes: revision.scenes.map(({ shotMode, speaker, onScreen, emotion, setting, location, line, visualPromptEn, motionPromptEn, ambience, sfx }) => ({ shotMode, speaker, onScreen, emotion, setting, location, line, visualPromptEn, motionPromptEn, ambience, sfx })) })}\nЧто изменить: ${revision.instruction}\nОстальное сохрани слово в слово.` : ""}`;
}

export async function writeBoard(
  order: Pick<Order, "topic" | "theses" | "coreMessage" | "language">,
  revision?: { scenes: Scene[]; meta?: EpisodeMeta; instruction: string }
): Promise<{ board: Board; usage: ThinkingUsage; model: string }> {
  const res = await runThinkingJson<Board>({
    role: "hybrid_script", schema: BOARD_SCHEMA, maxTokens: 16000,
    system: `Ты сценарист сериала «В Узбекистане всегда солнечно»: короткие вертикальные ролики-споры трёх героев, ${order.language === "ru" ? "живой русской речью" : "живой узбекской речью сегодняшней латиницей"}.`,
    prompt: writerPrompt(order, revision),
  });
  return { board: res.data, usage: res.usage, model: res.model };
}

/** The writer's automatic fix pass: the exact blocking notes; the rest stays as it is. */
export function fixInstruction(blocking: string[]): string {
  return `Автопроверка студии нашла блокирующие замечания. Исправь ТОЛЬКО поля, о которых они говорят (реплику, режим сцены, visualPromptEn или motionPromptEn названной сцены; при структуре — порядок и режимы). Остальные сцены сохрани слово в слово.\n${blocking.map((t, k) => `${k + 1}. ${t}`).join("\n")}`;
}
