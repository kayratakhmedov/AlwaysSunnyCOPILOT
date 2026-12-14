// Hybrid RU pipeline (owner's brief, 2026-12-14): the writer's beat sheet,
// the studio's checks of it, the routing of every beat to a video model and
// the episode's cost. Russian only; Madina and Rustam are the only faces
// that speak on camera; no head stickers — everybody is drawn inside the shot.
import path from "node:path";
import { js, runThinkingJson, type ThinkingUsage } from "./llm.js";
import { LIVE_SPEECH_RULES } from "./tone.js";
import { DEFAULT_ORDER_IMAGE_MODEL, estimateImagePriceUsd, resolveWaveSpeedImageModel } from "./waveSpeed.js";
import type { HybridMeta, HybridShot, HybridShotMode, SceneItem, VideoOrder } from "./types.js";

export const HYBRID_BROLL_MODEL = "wavespeed-ai/wan-2.2/i2v-720p-ultra-fast";
export const HYBRID_TALK_MODEL = "sand-ai/magi-2/reference-to-video";
/** Live catalog 2026-12-14 (wavespeed.ai model pages): Wan 2.2 ultra-fast $0.02/s (5 or 8 s), MAGI-2 $0.08/s (4–30 s). */
export const BROLL_USD_PER_SEC = 0.02;
export const TALK_USD_PER_SEC = 0.08;
/** MAGI-2 takes reference audio of 2–30 s: a shorter line is padded with silence. */
export const MAGI_MIN_AUDIO_SEC = 2;

/** The two faces of the hybrid format (writer's names → cast ids). */
export const HYBRID_SPEAKERS = { Madina: "MADINA", Rustam: "P08" } as const;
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

/** Effects in sound/library the writer may place under a beat (ambience comes by location by itself). */
export const HYBRID_SFX = ["ceramic_set_down", "ceramic_tap", "fabric_slide", "footsteps", "tea_pour"] as const;

export interface HybridBeat {
  shotMode: HybridShotMode;
  speaker: HybridSpeakerName;
  emotion: HybridEmotion;
  badgeText: string;
  location: string;
  visualPromptEn: string;
  motionPromptEn: string;
  speechRu: string;
  /** Library sound effects for the beat (may be empty). */
  sfx?: string[];
}
export interface HybridBoard {
  titleRu: string;
  hookSummary: string;
  oneLinePremise: string;
  locationsList: string[];
  scenes: HybridBeat[];
}

export const HYBRID_SCHEMA = js.obj({
  titleRu: js.str,
  hookSummary: js.str,
  oneLinePremise: js.str,
  locationsList: js.arr(js.str),
  scenes: js.arr(js.obj({
    shotMode: js.oneOf(["talking_closeup", "broll_motion"]),
    speaker: js.oneOf(Object.keys(HYBRID_SPEAKERS)),
    emotion: js.oneOf(Object.keys(HYBRID_EMOTIONS)),
    badgeText: js.str,
    location: js.str,
    visualPromptEn: js.str,
    motionPromptEn: js.str,
    speechRu: js.str,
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
  return board.scenes.map((b, index) => {
    const speakerId = HYBRID_SPEAKERS[b.speaker] ?? "MADINA";
    const nameRu = speakerId === "P08" ? "Рустам" : "Мадина";
    const hybrid: HybridShot = {
      shotMode: b.shotMode === "talking_closeup" ? "talking_closeup" : "broll_motion",
      speakerId, emotion: b.emotion in HYBRID_EMOTIONS ? b.emotion : "serious",
      ...(b.badgeText?.trim() ? { badgeText: b.badgeText.trim() } : {}),
      visualPromptEn: b.visualPromptEn.trim(), motionPromptEn: b.motionPromptEn.trim(), location: b.location.trim(),
      ...(b.sfx?.length ? { sfx: b.sfx.filter((x) => (HYBRID_SFX as readonly string[]).includes(x)).slice(0, 2) } : {}),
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

const NEGATION = /\b(no|not|never|without|don'?t|doesn'?t|isn'?t|aren'?t|avoid|nothing|none)\b|n't\b/i;
const STICKER = /\b(stickers?|avatars?|badges?|circle(?:d)? (?:portrait|frame|cut-?out)|round (?:portrait|frame|cut-?out)|picture[- ]in[- ]picture|inset)\b/i;
const CLOSE_FACE = /\b(close[- ]?ups? of (?:a |an |the |his |her )?(?:face|man|woman|person)|portrait|headshot|selfie|face fills)\b/i;

/**
 * The studio's own checks of a hybrid beat sheet: the structure the owner set
 * (10–14 beats, 45–60 s, a third of the time on camera, only Madina and
 * Rustam speaking on camera, no place more than twice in a row), short lines,
 * English prompts and motion prompts without negations.
 */
export function hybridIssues(scenes: SceneItem[], meta: Partial<HybridMeta> | undefined): string[] {
  const out: string[] = [];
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
  scenes.forEach((s, i) => {
    const h = s.hybrid;
    const label = `Сцена ${i + 1}`;
    if (!h) { out.push(`${label}: нет режима съёмки.`); return; }
    if (h.speakerId !== "MADINA" && h.speakerId !== "P08") out.push(`${label}: говорят только Мадина и Рустам.`);
    const w = words(s.ruNarration).length;
    if (!w) out.push(`${label}: пустая реплика.`);
    if (w > HYBRID_SPEECH_MAX_WORDS) out.push(`${label}: реплика ${w} слов — не больше ${HYBRID_SPEECH_MAX_WORDS}.`);
    if (secs[i] > 7.5) out.push(`${label}: реплика звучит около ${secs[i].toFixed(1)} с — сцена держится 3–6 с, разделите её.`);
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
    if (h.shotMode === "broll_motion") {
      const face = h.visualPromptEn.match(CLOSE_FACE)?.[0];
      if (face) out.push(`${label}: на b-roll люди только на общем плане или со спины («${face}»).`);
    }
    if (listed.size && !listed.has(h.location.trim().toLowerCase())) out.push(`${label}: локация «${h.location}» не из locationsList.`);
    if (i >= 2 && [0, 1, 2].every((k) => scenes[i - k].hybrid?.location.trim().toLowerCase() === h.location.trim().toLowerCase()))
      out.push(`${label}: третья сцена подряд в локации «${h.location}» — не больше двух подряд.`);
    if (h.badgeText && [...h.badgeText].length > 28) out.push(`${label}: плашка «${h.badgeText}» длиннее 28 знаков.`);
  });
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

export interface HybridCostLine { label: string; usd: number }

/** What the episode costs before anything is paid (frames, clips, writer, voice, music). */
export function hybridEstimate(scenes: SceneItem[], imageModelId?: string): { lines: HybridCostLine[]; totalUsd: number; note: string } {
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
    { label: "Сценарист: один проход Claude Sonnet", usd: 0.08 },
    { label: `Озвучка Azure RU: ${chars} знаков`, usd: (chars / 1_000_000) * 30 },
    { label: "Фоновая музыка", usd: 0.02 },
  ];
  const totalUsd = Number(lines.reduce((a, l) => a + l.usd, 0).toFixed(2));
  return { lines: lines.map((l) => ({ ...l, usd: Number(l.usd.toFixed(3)) })), totalUsd,
    note: lines.map((l) => `${l.label} ≈ $${l.usd.toFixed(2)}`).join("; ") + `. Итого ≈ $${totalUsd.toFixed(2)}, один дубль, без автопеределок.` };
}

/** The writer's task: a story for a cold viewer, visual first, in 10–14 beats. */
export function hybridWriterPrompt(order: Pick<VideoOrder, "topic" | "theses" | "coreMessage" | "verifiedFacts">, revision?: { scenes: SceneItem[]; meta?: HybridMeta; instruction: string }): string {
  const brief = { topic: order.topic, theses: order.theses, coreMessage: order.coreMessage, notes: order.verifiedFacts };
  return `Заказ: ${JSON.stringify(brief)}.

ИСТОРИЯ ДЛЯ ХОЛОДНОГО ЗРИТЕЛЯ. Зритель пришёл с улицы и ничего не знает. Это не подслушанный бытовой спор на лавочке, а короткая история с новостью внутри.
СТРУКТУРА SHORTS: хук (0–4 с) → конфликт или суть новости простыми словами → эскалация с фактами и цифрами из заказа → финальный панч. В первые 5 секунд зрителю на 100% понятно, о ком или о чём речь и в чём суть.
VISUAL-FIRST BEAT SHEET: ${HYBRID_SCENES_MIN}–${HYBRID_SCENES_MAX} сцен по 3–6 с (вся речь ${HYBRID_EPISODE_SEC[0]}–${HYBRID_EPISODE_SEC[1]} с). Одна и та же локация — не больше 2 сцен подряд. Локации назови коротко и одинаково в location и в locationsList.
РЕЖИМЫ СЦЕН (shotMode):
- talking_closeup — ${TALK_SCENES[0]}–${TALK_SCENES[1]} ключевых эмоциональных реплик, около 30–35% времени. Говорит в кадр только Madina или Rustam: средний или крупный план (по грудь или по пояс), лицом в камеру или в 3/4, внутри сцены. В visualPromptEn опиши место, позу, руки, свет; героя называй «the woman» (Madina) или «the man» (Rustam) — их внешность студия даёт рисунком из листа героя.
- broll_motion — 65–70% времени: предметы, документы, инфографика, залы, толпа, люди со спины или на общем плане. Голос за кадром — тоже Madina или Rustam (speaker). Других людей крупно не рисуем.
Никаких круглых наклеек, кружков и аватаров: все персонажи нарисованы и двигаются внутри сцены.
ПОЛЯ: emotion — эмоция героя на стартовом кадре; badgeText — короткая плашка сверху (до 28 знаков, например «Лимит: 200 гостей») или пустая строка; visualPromptEn — стартовый 2D-кадр 9:16 по-английски, сочная 2D-иллюстрация; motionPromptEn — движение камеры и объектов, 40–60 слов, по-английски, без отрицаний (описывай, что происходит); sfx — 0–2 звука из библиотеки (${HYBRID_SFX.join(", ")}) только там, где действие их слышно, иначе пустой список; speechRu — живая фраза до ${HYBRID_SPEECH_MAX_WORDS} слов, без учебниковых «вопрос-ответ».
САМОПРОВЕРКА: hookSummary — что зритель понимает за первые 4 с; oneLinePremise — суть ролика одной фразой; locationsList — все локации.
Без точных дат, номеров законов и статистики, которых нет в заказе.

${LIVE_SPEECH_RULES}
${revision ? `\nПРАВКА. Текущий план: ${JSON.stringify({ meta: revision.meta, scenes: revision.scenes.map((s) => ({ ...s.hybrid, speechRu: s.ruNarration })) })}\nЧто изменить: ${revision.instruction}\nОстальное сохрани.` : ""}`;
}

export async function writeHybridBoard(
  order: Pick<VideoOrder, "topic" | "theses" | "coreMessage" | "verifiedFacts">,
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
