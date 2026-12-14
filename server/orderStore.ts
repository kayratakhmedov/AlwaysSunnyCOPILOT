import { factCheckOn, thesesAsNotes } from "./factMode.js";
import { lineWords, measureWordTimes, readWordsSidecar, tightenSpeechPauses, voiceIslands, wordsOffVoice, wordsSidecarPath, wordTimesIssues, type WordTime } from "./wordTiming.js";
import type { EpisodeLines } from "./scriptQa.js";
import { brand } from "./brand.js";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { episodeVoiceMap, getCharacter2dPortraitPath, getCharacterById, getCharacterImageDiskPath, registerEpisodeExtras } from "./cast.js";
import { composeDirectedPrompt, directMotion } from "./animationDirector.js";
import { emotionFor, heroReferences, packCrop, packFor } from "./castPack.js";
import { ART_TEXT_PROMPT_EN, FACE_LOCK_PROMPT_EN } from "./faceLock.js";
import { autoRetakesOn } from "./studioMode.js";
import { EDITORIAL_CANVAS, pictureTimeline } from "./editorialRender.js";
import { safeZonePromptEn } from "./safeZone.js";
import {
  LOOK_LABEL_RU,
  buildPlaceSample3dPrompt,
  buildPortrait3dPrompt,
  buildRestyleFramePrompt,
  currentLook,
  fileReady,
  placeSample3dPath,
  portrait3dPath,
  soundMedium,
  type StudioLook,
  withLook,
} from "./look.js";
import { diffScenesForPartialEdit } from "./editorialRules.js";
import {
  applyPartialEdit,
  auditEpisode,
  factCheckTopic,
  clampSegment,
  inspectKeyframe,
  judgeTakes,
  inspectMasterFrame,
  inspectStoryboard,
  inspectTwinPortrait,
  listenToTrack,
  synthesizeSceneSpeechWithEngine,
  type SpokenLine,
} from "./geminiPipeline.js";
import { DRAMATIC_PAUSE_SEC, editorialIssues, EPISODE_MAX_SEC, EPISODE_MIN_SEC, loglineIssues, paidIllustrations, illustrationCap, FRAMING_EN, writeEditorialBoard } from "./editorialCut.js";
import { generatePitches, generateScriptAndCast, reviseScriptForOwner } from "./writersRoom.js";
import { THINKING_COST_FACTOR, THINKING_MODEL_LABEL, type ThinkingUsage } from "./llm.js";
import { type MusicBrief, composeMusicBrief } from "./musicDirector.js";
import { recordDefect } from "./defectJournal.js";
import { selfCheckOrder } from "./orderSelfCheck.js";
import { CUE_AUDIBLE_DB, clipDefectFixEn, clipDefects, clipNotes, episodeWarnings, exportWarnings, measureAudio, measureVideo, measuredSmooth, motionNote, speechPauseWarnings, voiceTailWarning } from "./mediaMeter.js";
import { geminiWatchEnabled, watchEpisode, watchWarnings } from "./geminiWatch.js";
import {
  AMBIENCE_PROMPTS,
  normalizeAmbience,
  renderSoundBed,
  requiredSoundTags,
  normalizeSfxCues,
  SFX_PROMPTS,
  missingLibraryTagsSync,
  resolveSoundFile,
  soundLibraryDir,
} from "./soundDesign.js";
import { studioDataDir } from "./libraryRoot.js";
import { pictureSfxEnabled, qualityProfile } from "./quality.js";
import {
  blockoutImageLine,
  buildBlockoutShot,
  castHeightM,
  checkEndBackground,
  checkFrameAgainstBlockout,
  chooseSet,
  placeCast,
  previsEnabled,
  renderBlockout,
  statedPositions,
  type PrevisPerson,
} from "./previs.js";
import { STYLE_REFERENCE_VERSION, environmentSheetFor, getPeopleFreeStyleReference } from "./styleReference.js";
import { runHybridOrder, hybridBlockingIssues, hybridCheckpointVerdict, hybridStyleSheet, type HybridCtx } from "./hybridPipeline.js";
import { hybridIssues, hybridEstimate, writeHybridBoard, toHybridScenes, hybridMetaOf, applyHybridPatch, hybridPatchChanges, type HybridScenePatch } from "./hybridScript.js";
import {
  GradioSpaceError,
  SpaceVisualService,
  defaultSpaceVisualService,
  getConfiguredHfToken,
  getHfQuotaCostNote,
  inspectHfAccount,
} from "./gradioSpaces.js";
import type {
  AudienceType,
  ClipTake,
  CostBreakdown,
  DurationMode,
  EditorialMode,
  EpisodeVisualBible,
  KeyframeQaReport,
  PrevisAsset,
  SceneVisualAssets,
  ResolvedWanMode,
  LocationPlates,
  SceneItem,
  SceneMap,
  StoryboardReport,
  VideoOrder,
  VisualAssetRecord,
  VisualProvider,
  VisualLogEntry,
  WanMode,
} from "./types.js";
import {
  createSilenceWav,
  finalVideoName,
  extractAuditFrames,
  extractClipFrames,
  extractComparisonFrames,
  getAudioDuration,
  muxLanguageVideoWithSubtitles,
  probeMedia,
  renderMergedLanguageAudio,
  renderSharedVisualTrack,
  sha256File,
  applyToneGate,
  measureImageTone,
} from "./videoRenderer.js";
import {
  STYLE_PROFILE_VERSION,
  buildDefaultShotPlan,
  describeCharacterAppearanceForPrompt,
  buildEndKeyframePrompt,
  buildExtraPortraitPrompt,
  buildLineupPrompt,
  buildMasterFramePrompt,
  buildShotFromMasterPrompt,
  paletteSheetFor,
  stylePortraitIdFor,
  sceneCastIds,
  buildEpisodeVisualBiblePrompt,
  buildStartKeyframePrompt,
  buildContinuityKeyframePrompt,
  buildWanMotionPrompt,
  chooseWanModeForScene,
  decideShotContinuity,
  pickStyleSheetForBackdrop,
  midSentence,
  needsEndFrame,
  type ReferenceRole,
} from "./visualStyle.js";
import {
  WaveSpeedVisualService,
  defaultWaveSpeedVisualService,
  getWaveSpeedOrderCostMicros,
  budgetLeftUsd,
  budgetShortfall,
  callsShortfall,
  imageCallRoom,
  WaveSpeedError,
  isWaveSpeedVideoModel,
  DEFAULT_ORDER_IMAGE_MODEL,
  resolveWaveSpeedImageModel,
  estimateImagePriceUsd,
  resolveWaveSpeedVideoModel,
  clipSecondsFor,
  estimateClipPriceUsd,
  toWaveSpeedCostUsd,
  voiceReferenceEnabled,
  type WaveSpeedVideoModel,
} from "./waveSpeed.js";

const execFileAsync = promisify(execFile);

type VisualGenerationService = Pick<
  SpaceVisualService,
  "generateKeyframe" | "generateMotionClip"
>;

// STUDIO_DATA_DIR lets tests run the pipeline in a scratch folder without touching data/.
// Resolved at use (see studioDataDir): never captured when the module loads.
const dataRoot = () => studioDataDir();
const ordersFile = () => path.join(studioDataDir(), "orders.json");
const rendersDir = () => path.join(studioDataDir(), "renders");
const settingsFile = () => path.join(studioDataDir(), "studio-settings.json");

const ordersMap = new Map<string, VideoOrder>();
const activeRuns = new Set<string>();
/**
 * Заказы, которые попросили запустить, пока прошлый прогон ещё дописывал
 * хвост (сверка резерва, снятие отметки). Без этой очереди утверждение,
 * пришедшее в этот момент, молча терялось и заказ навсегда висел в «queued».
 */
const pendingReruns = new Map<string, VisualGenerationService>();
const quotaTimers = new Map<string, ReturnType<typeof setTimeout>>();

let writeQueue: Promise<void> = Promise.resolve();
let initialized = false;
let studioPaused = false;

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const st = await fs.stat(filePath);
    return st.size > 0;
  } catch {
    return false;
  }
}

async function persistOrders(): Promise<void> {
  const list = Array.from(ordersMap.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(dataRoot(), { recursive: true });
    const tmp = `${ordersFile()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(list, null, 2), "utf8");
    await fs.rename(tmp, ordersFile());
  });
  return writeQueue;
}

function scheduleQuotaResume(orderId: string, resetAtIso?: string): void {
  const existing = quotaTimers.get(orderId);
  if (existing) {
    clearTimeout(existing);
    quotaTimers.delete(orderId);
  }
  if (!resetAtIso) return;
  const targetMs = new Date(resetAtIso).getTime();
  if (!Number.isFinite(targetMs)) return;

  const delayMs = Math.max(2000, targetMs - Date.now() + 2000);
  // Node timers max out at ~24.8 days (2^31-1 ms); skip if beyond 25h
  if (delayMs > 25 * 3600 * 1000) return;

  const timer = setTimeout(() => {
    quotaTimers.delete(orderId);
    const ord = ordersMap.get(orderId);
    if (ord && ord.status === "waiting_quota" && !activeRuns.has(orderId)) {
      void resumeOrder(orderId).catch(() => undefined);
    }
  }, delayMs);
  timer.unref();
  quotaTimers.set(orderId, timer);
}

export async function initOrderStore(): Promise<void> {
  if (initialized) return;
  await fs.mkdir(rendersDir(), { recursive: true });
  try {
    const rawSettings = await fs.readFile(settingsFile(), "utf8");
    const parsedSettings = JSON.parse(rawSettings) as { studioPaused?: boolean };
    studioPaused = Boolean(parsedSettings.studioPaused);
  } catch {
    studioPaused = false;
  }
  try {
    const raw = await fs.readFile(ordersFile(), "utf8");
    const parsed = JSON.parse(raw) as VideoOrder[];
    for (const order of parsed) {
      registerEpisodeExtras(order.extras);
      if (
        order.status === "waiting_quota" ||
        order.status === "waiting_visual_review" ||
        order.status === "script_ready" ||
        order.status === "storyboard_ready" ||
        order.status === "concepts_ready"
      ) {
        ordersMap.set(order.id, order);
        if (order.status === "waiting_quota" && order.quotaResetAt) {
          scheduleQuotaResume(order.id, order.quotaResetAt);
        }
        continue;
      }
      if (order.status !== "completed" && order.status !== "failed") {
        order.status = "failed";
        order.stageMessage = "Обработка прервана при перезапуске сервера";
        order.errorMessage =
          "Сервер перезагрузился во время фоновой сборки. Нажмите «Продолжить сборку», чтобы возобновить с сохранённого шага.";
      }
      ordersMap.set(order.id, order);
    }
  } catch {
    // No existing orders file yet
  }
  initialized = true;
}

/**
 * The art director's extra references from the hero's pack (2D look only):
 * the turnaround sheet and the face of the expression the shot asks for.
 */
async function qaPackRefs(
  scene: SceneItem,
  which: "start" | "end"
): Promise<{ turnaroundPath?: string; expressionFacePath?: string }> {
  if (currentLook() !== "2d") return {};
  const pack = packFor(scene.characterId);
  if (!pack) return {};
  const expression = which === "end" ? scene.shotPlan?.expressionEnd : scene.shotPlan?.expressionStart;
  return {
    turnaroundPath: path.resolve(process.cwd(), "cast", pack.turnaround),
    expressionFacePath: expression ? await packCrop(scene.characterId, "emotion", emotionFor(expression)) : undefined,
  };
}

export function isStudioPaused(): boolean {
  return studioPaused;
}

export async function setStudioPaused(paused: boolean): Promise<boolean> {
  studioPaused = paused;
  await fs.mkdir(dataRoot(), { recursive: true });
  await fs.writeFile(
    settingsFile(),
    JSON.stringify({ studioPaused }, null, 2),
    "utf8"
  );
  return studioPaused;
}

export function listOrders(): VideoOrder[] {
  return Array.from(ordersMap.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export function getOrder(id: string): VideoOrder | undefined {
  return ordersMap.get(id);
}

/** Tests only: put an order into the store as is. */
export function __putOrderForTests(order: VideoOrder): void {
  registerEpisodeExtras(order.extras);
  ordersMap.set(order.id, order);
}

/**
 * Shortest and longest clip of the order's video model: the writers plan
 * shot lengths for it (5–15 s with Pruna, fixed 5 s with Seedance).
 */
export function clipRangeOf(order: Pick<VideoOrder, "visualProvider" | "videoModel">): [number, number] | undefined {
  if ((order.visualProvider ?? "gradio") !== "wavespeed") return undefined;
  const model = resolveWaveSpeedVideoModel(order.videoModel);
  return model.durationRange ?? [model.clipSeconds, model.clipSeconds];
}

export function findOrderByIdempotencyKey(key: string): VideoOrder | undefined {
  if (!key) return undefined;
  for (const order of ordersMap.values()) {
    if (order.idempotencyKey === key) {
      return order;
    }
  }
  return undefined;
}

export function getOrderDir(id: string): string {
  return path.join(rendersDir(), id);
}

export function getOrderVisualsDir(id: string): string {
  return path.join(getOrderDir(id), "visuals");
}

export async function deleteOrder(id: string): Promise<boolean> {
  const timer = quotaTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    quotaTimers.delete(id);
  }
  const existed = ordersMap.delete(id);
  if (!existed) return false;
  await persistOrders();
  await fs.rm(getOrderDir(id), { recursive: true, force: true });
  return true;
}

/**
 * Slot length of a shot on the shared timeline. A spoken shot lasts for the
 * longer of its two lines plus a breath; a shot never ends before its planned
 * length, so silent beats (reaction, pause, detail) keep their time.
 */
export function computeSharedShotDuration(params: {
  ruSeconds: number;
  uzSeconds: number;
  targetSeconds: number;
  ruHasSpeech: boolean;
  uzHasSpeech: boolean;
  /**
   * Length of the generated clip. A 4-second slot used to cut the last
   * second of every 5-second clip — exactly where the motion settles on the
   * end frame that the next shot starts from — so every cut jumped.
   */
  minSeconds?: number;
}): number {
  const voice = Math.max(
    params.ruHasSpeech ? params.ruSeconds : 0,
    params.uzHasSpeech ? params.uzSeconds : 0
  );
  const spoken = voice > 0 ? voice + 0.35 : 0;
  return Number(Math.max(2.4, spoken, params.targetSeconds, params.minSeconds ?? 0).toFixed(3));
}

/** Silence between two lines of an explainer (owner's brief: 100–150 ms). */
export const LINE_GAP_SEC = 0.13;

/**
 * Explainer shot lengths follow the speech, not the plan: each shot ends
 * LINE_GAP_SEC after its last word minus the next recording's own lead-in,
 * so the pause heard between two lines is 100–150 ms. The one dramatic pause
 * (the next panel has pauseBefore) holds DRAMATIC_PAUSE_SEC. One picture
 * serves RU and UZ, so the longer language sets the length.
 */
export function editorialShotSeconds(
  scenes: Array<Pick<SceneItem, "ruWords" | "uzWords" | "editorialPanel">>,
  voiced: Array<{ ru: number; uz: number }>,
  /** One language's own edit (each language gets its own cut); omitted, the longer language sets a shared length. */
  lang?: "ru" | "uz",
): number[] {
  const end = (w: WordTime[] | undefined, dur: number) => (w?.length ? w[w.length - 1].t1 : dur);
  const lead = (s?: Pick<SceneItem, "ruWords" | "uzWords">) => lang
    ? (lang === "ru" ? s?.ruWords : s?.uzWords)?.[0]?.t0 ?? 0
    : Math.min(s?.ruWords?.[0]?.t0 ?? 0, s?.uzWords?.[0]?.t0 ?? 0);
  return scenes.map((s, i) => {
    const speech = lang === "ru" ? end(s.ruWords, voiced[i].ru) : lang === "uz" ? end(s.uzWords, voiced[i].uz)
      : Math.max(end(s.ruWords, voiced[i].ru), end(s.uzWords, voiced[i].uz));
    const next = scenes[i + 1];
    const gap = next?.editorialPanel?.pauseBefore ? DRAMATIC_PAUSE_SEC : Math.max(0.03, LINE_GAP_SEC - (next ? lead(next) : 0));
    return Number(Math.max(1.2, speech + (next ? gap : 0.4)).toFixed(3));
  });
}

/** Pause between a line and the answer in the same shot. */
const REPLY_GAP_SEC = 0.35;

/**
 * Paid takes of one shot (best of N, the judge keeps the best). Action and
 * speech shots get N (order.clipTakes, else WAVESPEED_TAKES, else the quality profile: 1 in draft, 3 in standard); a shot
 * where nobody speaks and the plan only holds a pose gets one.
 */
export function takesFor(scene: SceneItem, order: Pick<VideoOrder, "clipTakes">): number {
  const env = Number(process.env.WAVESPEED_TAKES);
  // One take per clip unless the order or WAVESPEED_TAKES asks for more (owner, 2026-12-14).
  const n = Math.max(1, Math.min(4, Math.round(order.clipTakes ?? (Number.isFinite(env) && env > 0 ? env : autoRetakesOn() ? qualityProfile().takes : 1))));
  const plan = scene.shotPlan ?? buildDefaultShotPlan(scene);
  const still = /\b(holds?|stays?|remains?|keeps?)\b[^.,;]{0,24}\b(still|pose|motionless)\b|\b(stands|sits) still\b|\bmotionless\b/i.test(plan.observableAction ?? "");
  return still && !speaksOnCamera(scene) ? 1 : n;
}

/**
 * Shortest slot of a shot. A shot that ends on a drawn end frame is at least
 * one clip long, so the motion reaches that frame on screen; any other shot
 * may be shorter than the clip (its best part goes on screen).
 */
export function slotMinSeconds(order: Pick<VideoOrder, "visualProvider" | "videoModel">, scene: SceneItem): number {
  if (scene.editorialPanel || (order.visualProvider ?? "gradio") !== "wavespeed" || !needsEndFrame(scene)) return 0;
  const m = resolveWaveSpeedVideoModel(order.videoModel);
  return m.durationRange?.[0] ?? m.clipSeconds;
}

/** A shot whose people speak on camera: its recording can drive the lips. */
export function speaksOnCamera(scene: Pick<SceneItem, "speechType" | "ruNarration">): boolean {
  return Boolean(scene.ruNarration?.trim()) && scene.speechType !== "narration" && scene.speechType !== "off_screen";
}

/**
 * The shot's Russian recording (lead silence, line, answer) stretched to the
 * clip's length, for a video model that moves the lips to it.
 */
async function writeVoiceReference(voicePath: string, seconds: number, outPath: string): Promise<string | undefined> {
  if (!(await fileExists(voicePath))) return undefined;
  await execFileAsync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-i",
    voicePath,
    "-af",
    `aresample=24000,aformat=channel_layouts=mono,apad=whole_dur=${seconds},atrim=0:${seconds}`,
    outPath,
  ]);
  return outPath;
}

/**
 * A generous upper bound for how long a short line takes when said at a
 * normal pace (vowel letters ≈ syllables, Cyrillic and Latin). The live
 * «Щёлк» test had 7-syllable lines lasting 9–12 s: the voice model read its
 * English stage note aloud, and nobody noticed until the clips were paid.
 */
export function speechSecondsUpperBound(text: string): number {
  const syllables = (text.toLowerCase().match(/[аеёиоуыэюяaeiouʻ']/g) ?? []).length;
  return 1.2 + syllables / 2.5;
}

/**
 * The system's own check of a fresh recording: much longer than the line can
 * take means something else was said (or dragged out). It is voiced once more
 * without the stage note, and the shorter recording is kept.
 */
async function keepSpeechInPace(take: SpokenLine, text: string, tmpPath: string, again: () => Promise<SpokenLine>): Promise<SpokenLine> {
  const bound = speechSecondsUpperBound(text);
  const seconds = async (b: Buffer) => {
    await fs.writeFile(tmpPath, b);
    return getAudioDuration(tmpPath);
  };
  try {
    const first = await seconds(take.audio);
    if (first <= bound) return take;
    const retry = await again();
    const second = await seconds(retry.audio);
    console.warn(`[voice] «${text.slice(0, 40)}»: ${first.toFixed(1)} с при норме до ${bound.toFixed(1)} с — переозвучено без ремарки (${second.toFixed(1)} с).`);
    return second < first ? retry : take;
  } catch {
    return take;
  } finally {
    await fs.unlink(tmpPath).catch(() => undefined);
  }
}

/** Word times moved later by `sec` (silence or a line put before them). */
const shiftWords = (words: WordTime[], sec: number): WordTime[] =>
  words.map((w) => ({ w: w.w, t0: Number((w.t0 + sec).toFixed(3)), t1: Number((w.t1 + sec).toFixed(3)) }));

/** Saves the service's word times next to the recording, or removes stale ones when there are none. */
async function saveWordTimes(outPath: string, words: WordTime[] | undefined): Promise<void> {
  if (words?.length) await fs.writeFile(wordsSidecarPath(outPath), JSON.stringify(words));
  else await fs.unlink(wordsSidecarPath(outPath)).catch(() => undefined);
}

async function writeVoiceOrSilence(params: {
  text: string;
  speakerId: string;
  language: "ru" | "uz";
  targetSeconds: number;
  outPath: string;
  /** The answer by another person in the frame, in their own voice. */
  reply?: { text: string; speakerId: string; delivery?: string; voice?: string };
  /** How the line is said (from the script). */
  delivery?: string;
  /** The episode's voice for the speaker (episodeVoiceMap). */
  voice?: string;
  /** Silence before the line: the action comes first (scene.lineAtSec). */
  leadSec?: number;
}): Promise<{ chars: number; replyStartSec?: number; engines: string[] }> {
  if (!params.text.trim()) {
    await createSilenceWav(params.outPath, params.targetSeconds);
    await saveWordTimes(params.outPath, undefined);
    return { chars: 0, engines: [] };
  }
  // Every engine that voiced a take is recorded: Azure may fall back to Gemini line by line.
  const engines = new Set<string>();
  const synthesizeSceneSpeech = async (...args: Parameters<typeof synthesizeSceneSpeechWithEngine>) => {
    const line = await synthesizeSceneSpeechWithEngine(...args);
    engines.add(line.engine);
    return line;
  };
  const take = await keepSpeechInPace(
    await synthesizeSceneSpeech(params.text, params.speakerId, params.language, params.delivery, params.voice),
    params.text,
    `${params.outPath}.pace.wav`,
    () => synthesizeSceneSpeech(params.text, params.speakerId, params.language, undefined, params.voice)
  );
  const wav = take.audio;
  const leadMs = Math.round(Math.max(0, params.leadSec ?? 0) * 1000);
  const lead = leadMs > 0 ? `,adelay=${leadMs}:all=1` : "";
  if (!params.reply?.text.trim()) {
    await saveWordTimes(params.outPath, take.words && shiftWords(take.words, leadMs / 1000));
    if (!lead) {
      await fs.writeFile(params.outPath, wav);
      return { chars: params.text.length, engines: [...engines] };
    }
    const rawPath = `${params.outPath}.line.wav`;
    await fs.writeFile(rawPath, wav);
    await execFileAsync("ffmpeg", ["-y", "-v", "error", "-i", rawPath, "-af", `aresample=24000,aformat=channel_layouts=mono${lead}`, params.outPath]);
    await fs.unlink(rawPath).catch(() => undefined);
    return { chars: params.text.length, engines: [...engines] };
  }
  // Line, a short pause, the answer: one recording for the shot.
  const firstPath = `${params.outPath}.line.wav`;
  const replyPath = `${params.outPath}.reply.wav`;
  await fs.writeFile(firstPath, wav);
  const reply = params.reply;
  const replyTake = await keepSpeechInPace(
    await synthesizeSceneSpeech(reply.text, reply.speakerId, params.language, reply.delivery, reply.voice),
    reply.text,
    `${replyPath}.pace.wav`,
    () => synthesizeSceneSpeech(reply.text, reply.speakerId, params.language, undefined, reply.voice)
  );
  await fs.writeFile(replyPath, replyTake.audio);
  const firstSec = await getAudioDuration(firstPath);
  await execFileAsync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-i",
    firstPath,
    "-i",
    replyPath,
    "-filter_complex",
    `[0:a]aresample=24000,aformat=channel_layouts=mono${lead},apad=pad_dur=${REPLY_GAP_SEC}[a];[1:a]aresample=24000,aformat=channel_layouts=mono[b];[a][b]concat=n=2:v=0:a=1[out]`,
    "-map",
    "[out]",
    params.outPath,
  ]);
  await Promise.allSettled([fs.unlink(firstPath), fs.unlink(replyPath)]);
  const replyStart = leadMs / 1000 + firstSec + REPLY_GAP_SEC;
  // Both voices must have exact times, else the shot is measured as a whole.
  await saveWordTimes(params.outPath, take.words && replyTake.words
    ? [...shiftWords(take.words, leadMs / 1000), ...shiftWords(replyTake.words, replyStart)] : undefined);
  return {
    chars: params.text.length + params.reply.text.length,
    replyStartSec: Number(replyStart.toFixed(2)),
    engines: [...engines],
  };
}

/**
 * The episode's voices in one language. The cast shares five voices, so in
 * the Uzbek version Muborak, Saodat and the host Madina were one voice and
 * a dialogue between them sounded like a monologue. Voices given at the
 * first voicing stay; new speakers get a free one.
 */
export function episodeVoicesFor(
  scenes: SceneItem[],
  language: "ru" | "uz",
  fixed: Record<string, string> = {}
): Record<string, string> {
  const ru = language === "ru";
  const lines = new Map<string, number>();
  for (const s of scenes) {
    const speaker = ru ? s.speakerRuId : s.speakerUzId;
    if (speaker && (ru ? s.ruNarration : s.uzNarration)?.trim()) lines.set(speaker, (lines.get(speaker) ?? 0) + 1);
    if (s.replyCharacterId && (ru ? s.replyRu : s.replyUz)?.trim()) lines.set(s.replyCharacterId, (lines.get(s.replyCharacterId) ?? 0) + 1);
  }
  const speakers = [...lines].map(([speakerId, n]) => ({ id: speakerId, lines: n, host: speakerId === "MASHA" || speakerId === "MADINA" }));
  return Object.fromEntries(episodeVoiceMap(speakers, fixed));
}

function voiceFile(dir: string, scene: SceneItem, lang: "ru" | "uz", index: number) {
  const text = lang === "ru" ? scene.ruNarration : scene.uzNarration;
  const speaker = lang === "ru" ? scene.speakerRuId : scene.speakerUzId;
  const key = scene.editorialPanel ? "_" + crypto.createHash("sha256")
    .update(JSON.stringify([text, speaker, scene.deliveryEn, scene.targetSeconds])).digest("hex").slice(0,16) : "";
  return path.join(dir, `voice_${lang}_${index}${key}.wav`);
}

/** Voice one shot in one language (line and answer); remembers where the answer starts. */
/** Extra dB for each cue the voice masked: enough to reach the norm with a 2 dB margin, at most +9 dB. */
/**
 * The image model's task for one panel of the illustrated format: the subject,
 * where its detail sits, the brand style for adults, the one safe zone of all
 * platforms and the face lock (no hero, no face is ever drawn).
 */
export function illustrationPrompt(scene: SceneItem): string {
  const p = scene.editorialPanel!;
  const note = scene.visualAssets?.startRejectNote ? ` Owner correction: ${scene.visualAssets.startRejectNote}` : "";
  // Boards before the brand contract (no beat) keep their exact prompt, so their paid art is reused.
  if (!p.beat) return `Draw one full-bleed vertical editorial illustration. The supplied image guides line weight, palette and lighting only. Depict this specific subject and setting: ${scene.visualDirection}. Keep the focal detail near x=${p.focusX}, y=${p.focusY} (0–1). No presenter, lettering, captions, readable scores or logos.` + note;
  return `Draw one full-bleed vertical editorial illustration. ${STYLE_REFERENCE_ROLE_EN} Depict this specific subject and setting: ${scene.visualDirection}. ${p.framing ? FRAMING_EN[p.framing] + " " : ""}Keep the focal detail near x=${p.focusX}, y=${p.focusY} (0–1). ` +
    `Style: ${brand().illustrationStyleEn}. ${LOCATION_LIGHT_EN} ${safeZonePromptEn()} ${FACE_LOCK_PROMPT_EN} ${ART_TEXT_PROMPT_EN} No logos.` + note;
}

/** What the style picture may decide: the drawing, never the light of the place (owner: warm home, cold stadium, bright clinic, dark office). */
const STYLE_REFERENCE_ROLE_EN = "The supplied image guides line weight, rendering and the palette family only, not the lighting.";
/** Light follows the place and time; the drawing style stays the brand's. */
export const LOCATION_LIGHT_EN = "Lighting and colour temperature follow this place and moment (warm lamp light at home, cool daylight or floodlights on a street or stadium, bright even light in a clinic, dim light in an office at night), in the same drawing style.";
/** Negative prompt of the illustrated format: letters and portraits, not people (extras are allowed). */
const EDITORIAL_NEGATIVE_EN = "watermark, logos, portrait, face close-up, cartoon mascots";

/**
 * The close view of a wide/detail pair: a macro illustration of its own, so
 * the camera only pushes in 5–12% on it and nothing is enlarged (a crop of
 * the wide picture blurs a detail the model drew small).
 */
export function macroPrompt(scene: SceneItem): string {
  const p = scene.editorialPanel!;
  return `Draw one full-bleed vertical editorial illustration, a macro close-up. ${STYLE_REFERENCE_ROLE_EN} ` +
    `The subject fills the centre of the frame, crisp and detailed: ${p.detailEn}. Shallow depth of field: the backdrop is a softly blurred hint of this setting: ${scene.visualDirection}. ` +
    `Style: ${brand().illustrationStyleEn}. ${LOCATION_LIGHT_EN} ${safeZonePromptEn()} ${FACE_LOCK_PROMPT_EN} ${ART_TEXT_PROMPT_EN} No logos.` +
    (scene.visualAssets?.startRejectNote ? ` Owner correction: ${scene.visualAssets.startRejectNote}` : "");
}

/**
 * What a paid picture depicts: the plan's own subject, framing, focus, owner
 * correction, model and style — not the studio's shared prompt wording. A
 * change of wording (a rule lifted, a phrase fixed) must not buy every picture
 * of a waiting order again (pilot 2026-12-13: lifting the text ban would have
 * redrawn 20 approved illustrations).
 */
export function artContentKey(scene: SceneItem, kind: "main" | "macro", imageModel?: string): string {
  const p = scene.editorialPanel!;
  return crypto.createHash("sha256").update(JSON.stringify([kind, scene.visualDirection, kind === "macro" ? p.detailEn : null,
    p.framing ?? null, p.focusX, p.focusY, Boolean(p.beat), scene.visualAssets?.startRejectNote ?? null,
    imageModel ?? null, STYLE_REFERENCE_VERSION, scene.visualAssets?.startAttempts ?? 0])).digest("hex").slice(0, 20);
}

/** The picture already bought for this content: its file is there and it was drawn for the same content (or before keys, never redrawn). */
async function keptArt(frame: VisualAssetRecord | undefined, contentKey: string, scene: SceneItem): Promise<boolean> {
  if (!frame?.localPath || !(await fileExists(frame.localPath))) return false;
  if (frame.contentKey) return frame.contentKey === contentKey;
  return !(scene.visualAssets?.startAttempts) && !scene.visualAssets?.startRejectNote;
}

/** One illustration of the illustrated format: camera-canvas size, one style reference. */
export function illustrationPriceUsd(imageModel?: string): number {
  return estimateImagePriceUsd(resolveWaveSpeedImageModel(imageModel), { width: EDITORIAL_CANVAS.w, height: EDITORIAL_CANVAS.h, refs: 1 });
}

/**
 * Azure neural HD text-to-speech, USD per 1M characters. Microsoft's page did
 * not show the rate in the session's region (2026-12-12): this is a
 * conservative assumption, set the real one with AZURE_TTS_USD_PER_M_CHARS.
 * The trial credit ($200) pays for it first.
 */
export function azureTtsUsdPerMChars(): number {
  const v = Number(process.env.AZURE_TTS_USD_PER_M_CHARS);
  return Number.isFinite(v) && v >= 0 ? v : 30;
}

/** Characters both languages send to the voice (narration and replies). */
export function voiceCharacters(scenes: SceneItem[]): number {
  return scenes.reduce((n, s) => n + [s.ruNarration, s.uzNarration, s.replyRu, s.replyUz].reduce((m, t) => m + (t?.trim().length ?? 0), 0), 0);
}

/**
 * Extra dB for each cue the voice masked, from the measurement itself: the
 * mix adds w dB over the voice, so the cue's power is (10^(w/10) − 1) of the
 * voice's; it must reach 10^(CUE_AUDIBLE_DB/10) − 1, plus 1 dB of margin.
 * (+6 dB on the cue does not give +6 dB on the mix: that guess left a cup at +2.5 dB.)
 */
export function cueBoosts(cues: Array<unknown>, heard: Record<"ru" | "uz", number[]>): number[] {
  return cues.map((_, i) => {
    const worst = Math.min(heard.ru[i] ?? 99, heard.uz[i] ?? 99);
    if (worst >= CUE_AUDIBLE_DB) return 0;
    const cue = Math.max(1e-3, 10 ** (worst / 10) - 1), need = 10 ** (CUE_AUDIBLE_DB / 10) - 1;
    return Math.min(MAX_CUE_BOOST_DB, Math.round((10 * Math.log10(need / cue) + 1) * 10) / 10);
  });
}

/** Most a cue is raised: beyond this it stops being a sound of the scene and becomes a bang. */
export const MAX_CUE_BOOST_DB = 15;
/** Raise → mix → measure rounds for a masked cue. */
export const CUE_FIX_PASSES = 3;

/** Warnings for cues that add less than CUE_AUDIBLE_DB over the voice in either language. */
export function inaudibleCues(cues: Array<{ tag: string; scene: number }>, heard: Record<"ru" | "uz", number[]>): string[] {
  return cues.flatMap((c, i) => {
    const worst = Math.min(heard.ru[i] ?? 99, heard.uz[i] ?? 99);
    return worst < CUE_AUDIBLE_DB
      ? [`Звук: «${c.tag}» в плане ${c.scene + 1} не слышен под голосом (+${worst.toFixed(1)} дБ при норме +${CUE_AUDIBLE_DB}) — нет паузы речи рядом.`]
      : [];
  });
}

/** Where each word is said in the shot's recordings (captions and on-screen figures follow the voice). */
async function attachWordTimes(scene: SceneItem, ruPath: string, uzPath: string): Promise<void> {
  const said = (line?: string, reply?: string) => [line ?? "", reply ?? ""].join(" ").trim();
  const [ru, uz] = await Promise.all([
    wordTimesOf(ruPath, said(scene.ruNarration, scene.replyRu)),
    wordTimesOf(uzPath, said(scene.uzNarration, scene.replyUz)),
  ]);
  // Measured on the final (pause-tightened) recording; a mismatch would put
  // captions and figures ahead of the voice, so such timings are not used.
  const [ruDur, uzDur] = await Promise.all([getAudioDuration(ruPath).catch(() => 0), getAudioDuration(uzPath).catch(() => 0)]);
  const fit = (w: WordTime[], d: number) => (w.length && d > 0 && wordTimesIssues(w, d).length === 0 ? w : undefined);
  scene.ruWords = fit(ru, ruDur);
  scene.uzWords = fit(uz, uzDur);
}

/**
 * Word times of one recording: Azure's own (WordBoundary, moved with every
 * pause cut) when they spell this text and sit on the voice; otherwise
 * measured from the pauses.
 */
async function wordTimesOf(wavPath: string, text: string): Promise<WordTime[]> {
  const exact = await readWordsSidecar(wavPath);
  if (exact && exact.length === lineWords(text).length) {
    const off = wordsOffVoice(exact, await voiceIslands(wavPath).catch(() => []));
    if (!off.length) return exact;
    console.warn(`[voice] тайминги Azure не легли на звук (${off[0]}); измеряю по паузам.`);
  }
  return measureWordTimes(wavPath, text).catch(() => []);
}

async function voiceScene(
  scene: SceneItem,
  language: "ru" | "uz",
  outPath: string,
  voices: Record<string, string> = {},
  /** Collects the speech engines that really voiced the shot (for cost.modelsUsed). */
  engines?: Set<string>
): Promise<number> {
  const ru = language === "ru";
  const replyText = (ru ? scene.replyRu : scene.replyUz)?.trim();
  const speakerId = ru ? scene.speakerRuId : scene.speakerUzId;
  const res = await writeVoiceOrSilence({
    text: ru ? scene.ruNarration : scene.uzNarration,
    speakerId,
    language,
    targetSeconds: scene.targetSeconds,
    outPath,
    delivery: scene.deliveryEn,
    voice: voices[speakerId],
    leadSec: scene.lineAtSec,
    reply:
      replyText && scene.replyCharacterId
        ? { text: replyText, speakerId: scene.replyCharacterId, delivery: scene.replyDeliveryEn, voice: voices[scene.replyCharacterId] }
        : undefined,
  });
  if (ru) scene.replyStartRuSec = res.replyStartSec;
  else scene.replyStartUzSec = res.replyStartSec;
  for (const e of res.engines) engines?.add(e);
  return res.chars;
}

function updateOrder(
  id: string,
  patch: Partial<VideoOrder>
): VideoOrder | undefined {
  const current = ordersMap.get(id);
  if (!current) return undefined;
  const updated: VideoOrder = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  ordersMap.set(id, updated);
  void persistOrders();
  return updated;
}

function appendVisualLog(
  id: string,
  entry: Omit<VisualLogEntry, "timestamp">
): void {
  const current = ordersMap.get(id);
  if (!current) return;
  const logs = [
    ...(current.visualLogs ?? []),
    { ...entry, timestamp: new Date().toISOString() },
  ].slice(-80);
  updateOrder(id, { visualLogs: logs });
}

/**
 * Adds one Claude call (or a group of calls) to the order's running cost.
 * Thinking is paid now (Claude API), so it is part of totalUsd; the WaveSpeed
 * sync below keeps it because it only replaces the visual part.
 */
export function withThinkingCost(
  cost: CostBreakdown,
  usage: ThinkingUsage | undefined,
  model?: string
): CostBreakdown {
  const round = (v: number) => Number(v.toFixed(6));
  return {
    ...cost,
    inputTokens: cost.inputTokens + (usage ? usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens : 0),
    outputTokens: cost.outputTokens + (usage?.outputTokens ?? 0),
    thinkingUsd: round((cost.thinkingUsd ?? 0) + (usage?.usd ?? 0)),
    totalUsd: round(cost.totalUsd + (usage?.usd ?? 0)),
    modelsUsed: model ? Array.from(new Set([...cost.modelsUsed, model])) : cost.modelsUsed,
  };
}

function addOrderThinkingCost(id: string, usd: number | undefined, model?: string): void {
  if (!usd) return;
  const current = ordersMap.get(id);
  if (!current) return;
  updateOrder(id, {
    cost: withThinkingCost(
      current.cost,
      { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, usd },
      model
    ),
  });
}

async function syncWaveSpeedCost(id: string): Promise<void> {
  const current = ordersMap.get(id);
  if (!current || (current.visualProvider ?? "gradio") !== "wavespeed") return;
  const visualGenerationUsd = toWaveSpeedCostUsd(
    await getWaveSpeedOrderCostMicros(id)
  );
  const previousVisualUsd = current.cost.visualGenerationUsd ?? 0;
  const nonVisualTotal = Math.max(0, current.cost.totalUsd - previousVisualUsd);
  updateOrder(id, {
    cost: {
      ...current.cost,
      visualGenerationUsd,
      totalUsd: Number((nonVisualTotal + visualGenerationUsd).toFixed(6)),
      tierLabel:
        visualGenerationUsd > 0
          ? "WaveSpeed · фактические цены по заданиям"
          : "WaveSpeed · цена проверяется перед заданием",
    },
  });
}

interface NewOrderParams {
  productionFormat?: VideoOrder["productionFormat"];
  narrativeMode?: VideoOrder["narrativeMode"];
  allowMotionInsert?: boolean;
  lengthMode?: "short" | "deep";
  duoIds?: [string, string];
  topic: string;
  theses: string;
  durationMode: DurationMode;
  audience: AudienceType;
  editorialMode: EditorialMode;
  viewerGoal?: string;
  coreMessage?: string;
  wanMode?: WanMode;
  visualProvider?: VisualProvider;
  videoModel?: string;
  imageModel?: string;
  approveScriptBeforeVisuals?: boolean;
  /** Owner chooses a story among pitches first (the studio screen does). */
  pitchFirst?: boolean;
  idempotencyKey?: string;
}

export async function createOrder(params: NewOrderParams): Promise<VideoOrder> {
  await initOrderStore();
  if (studioPaused) {
    throw new Error(
      "Приём новых заказов приостановлен владельцем в разделе «Регламент»."
    );
  }
  if (params.idempotencyKey) {
    const existing = findOrderByIdempotencyKey(params.idempotencyKey);
    if (existing) return existing;
  }
  const order = buildNewOrder({ ...params,
    productionFormat: params.productionFormat ?? (params.wanMode || params.videoModel || params.pitchFirst ? "animated" : "illustrated"),
  });
  ordersMap.set(order.id, order);
  await persistOrders();

  void runOrderFromCheckpoint(order.id);
  return order;
}

function buildNewOrder(params: NewOrderParams): VideoOrder {
  const id = `sun_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
  const now = new Date().toISOString();
  let model = resolveWaveSpeedVideoModel(params.videoModel);
  if (params.productionFormat === "illustrated" && params.allowMotionInsert && (model.needsLayoutVideo || model.requiresLastImage)) {
    if (params.videoModel) throw Error("Для анимированной вставки нужна модель с одним начальным кадром.");
    model = resolveWaveSpeedVideoModel("pruna-ai/p-video-2-pro/reference-to-video");
  }

  return {
    id,
    productionFormat: params.productionFormat,
    ...(params.productionFormat === "hybrid" ? { narrativeMode: params.narrativeMode === "storyteller" || params.narrativeMode === "debate" ? params.narrativeMode : "auto" } : {}),
    allowMotionInsert: params.productionFormat === "illustrated" && params.allowMotionInsert === true,
    ...(params.productionFormat === "illustrated" && (params.lengthMode === "short" || params.lengthMode === "deep") ? { lengthMode: params.lengthMode } : {}),
    ...(params.productionFormat === "illustrated" && params.duoIds ? { duoIds: params.duoIds } : {}),
    idempotencyKey: params.idempotencyKey,
    topic: params.topic.trim(),
    theses: params.theses.trim(),
    durationMode: params.durationMode,
    audience: params.audience,
    editorialMode: params.editorialMode,
    viewerGoal: params.viewerGoal?.trim() || undefined,
    coreMessage: params.coreMessage?.trim() || undefined,
    wanMode: params.wanMode ?? "auto",
    visualProvider: params.visualProvider ?? "gradio",
    videoModel:
      (params.visualProvider ?? "gradio") === "wavespeed"
        ? model.id
        : undefined,
    imageModel:
      (params.visualProvider ?? "gradio") === "wavespeed"
        ? resolveWaveSpeedImageModel(
            params.imageModel ?? process.env.WAVESPEED_IMAGE_MODEL ?? DEFAULT_ORDER_IMAGE_MODEL
          ).id
        : undefined,
    approveScriptBeforeVisuals: params.productionFormat === "illustrated" || params.productionFormat === "hybrid" || (params.approveScriptBeforeVisuals ?? false),
    pitchFirst: params.productionFormat === "illustrated" || params.productionFormat === "hybrid" ? false : params.pitchFirst ?? true,
    styleProfileVersion: STYLE_PROFILE_VERSION,
    status: "queued",
    stageMessage: "Заказ принят в фоновую очередь",
    progressPercent: 5,
    createdAt: now,
    updatedAt: now,
    verifiedFacts: [],
    sources: [],
    selectedCharacterIds: [],
    titleRu: params.topic.trim(),
    titleUz: params.topic.trim(),
    hookRu: "",
    hookUz: "",
    openingOptions: [],
    scenes: [],
    visualLogs: [],
    cost: {
      currency: "USD",
      totalUsd: 0,
      tierLabel: "Claude · сценарий и проверки",
      inputTokens: 0,
      outputTokens: 0,
      ttsCharactersRu: 0,
      ttsCharactersUz: 0,
      renderSeconds: 0,
      modelsUsed: [],
      reusedAssetsCount: 0,
      gpuCostNote: "Квота ZeroGPU (доп. платные кредиты выкл., $0.00)",
    },
    outputs: {},
    editHistory: [],
  };
}

/**
 * An order from a finished script (the owner's or a test's): no fact check,
 * no writers, no script gate. Voices, storyboard (with its gate), clips and
 * the release run as usual. Used by the 2D/3D comparison (styleDuel.ts).
 */
export async function createScriptedOrder(params: {
  topic: string;
  coreMessage?: string;
  titleRu: string;
  titleUz: string;
  hookRu?: string;
  hookUz?: string;
  scenes: SceneItem[];
  sceneMaps: SceneMap[];
  ambience?: string;
  look?: StudioLook;
  clipTakes?: number;
  audience?: AudienceType;
  videoModel?: string;
  imageModel?: string;
  idempotencyKey?: string;
  /** false: register only (the caller starts it with runOrderFromCheckpoint). */
  start?: boolean;
}): Promise<VideoOrder> {
  await initOrderStore();
  if (studioPaused) throw new Error("Приём новых заказов приостановлен владельцем в разделе «Регламент».");
  if (params.idempotencyKey) {
    const existing = findOrderByIdempotencyKey(params.idempotencyKey);
    if (existing) return existing;
  }
  if (!params.scenes.length) throw new Error("В сценарии нет ни одного плана.");
  const base = buildNewOrder({
    topic: params.topic,
    theses: "Готовый сценарий владельца.",
    coreMessage: params.coreMessage,
    durationMode: "pilot",
    audience: params.audience ?? "adults",
    editorialMode: "auto",
    visualProvider: "wavespeed",
    videoModel: params.videoModel,
    imageModel: params.imageModel,
    pitchFirst: false,
    idempotencyKey: params.idempotencyKey,
  });
  const order: VideoOrder = {
    ...base,
    titleRu: params.titleRu,
    titleUz: params.titleUz,
    hookRu: params.hookRu ?? "",
    hookUz: params.hookUz ?? "",
    verifiedFacts: ["Готовый сценарий владельца: проверка фактов не нужна (тест стиля)."],
    selectedCharacterIds: Array.from(new Set(params.scenes.flatMap((s) => [s.characterId, ...(s.visibleIds ?? [])]))),
    scenes: params.scenes.map((s, index) => ({ ...s, index })),
    sceneMaps: params.sceneMaps,
    sceneMap: params.sceneMaps[0],
    ...(params.ambience ? { ambience: params.ambience } : {}),
    scriptConverged: true,
    scriptApproved: true,
    ...(params.look ? { look: params.look } : {}),
    ...(params.clipTakes ? { clipTakes: params.clipTakes } : {}),
    stageMessage: "Готовый сценарий принят: озвучка и раскадровка",
  };
  order.costEstimate = estimateOrderCost(order);
  ordersMap.set(order.id, order);
  await persistOrders();
  if (params.start !== false) void runOrderFromCheckpoint(order.id);
  return order;
}

/**
 * The same script in another look: scenes, maps, voices (the WAV files are
 * copied, so both versions sound the same) and the animation director's
 * texts. Drawn frames and clips are not copied. Not started: the caller
 * fills the storyboard (restyleStoryboard) or starts it as is.
 */
export async function cloneOrderForLook(sourceId: string, look: StudioLook): Promise<VideoOrder> {
  await initOrderStore();
  const src = ordersMap.get(sourceId);
  if (!src) throw new Error("Заказ не найден");
  const base = buildNewOrder({
    topic: src.topic,
    theses: src.theses,
    coreMessage: src.coreMessage,
    durationMode: src.durationMode,
    audience: src.audience,
    editorialMode: src.editorialMode,
    visualProvider: src.visualProvider,
    videoModel: src.videoModel,
    imageModel: src.imageModel,
    pitchFirst: false,
  });
  const order: VideoOrder = {
    ...base,
    titleRu: src.titleRu,
    titleUz: src.titleUz,
    hookRu: src.hookRu,
    hookUz: src.hookUz,
    verifiedFacts: [...src.verifiedFacts],
    sources: [...src.sources],
    selectedCharacterIds: [...src.selectedCharacterIds],
    scenes: src.scenes.map((s) => {
      const { visualAssets, visualMode, editorialPanel, ...rest } = s;
      void visualMode; void editorialPanel;
      const motion = visualAssets?.motionPrompt;
      return { ...rest, ...(motion ? { visualAssets: { motionPrompt: { ...motion } } } : {}) };
    }),
    sceneMap: src.sceneMap,
    sceneMaps: src.sceneMaps,
    ambience: src.ambience,
    extras: src.extras,
    episodeVoices: src.episodeVoices,
    scriptConverged: true,
    scriptApproved: true,
    look,
    clipTakes: src.clipTakes,
    stageMessage: `Копия заказа ${sourceId} в стиле «${LOOK_LABEL_RU[look]}»`,
  };
  const srcDir = getOrderDir(sourceId);
  const dstDir = getOrderDir(order.id);
  await fs.mkdir(dstDir, { recursive: true });
  for (let i = 0; i < src.scenes.length; i++) {
    for (const lang of ["ru", "uz"] as const) {
      const f = voiceFile(srcDir, src.scenes[i], lang, i);
      if (await fileExists(f)) await fs.copyFile(f, path.join(dstDir, `voice_${lang}_${i}.wav`));
    }
  }
  order.costEstimate = estimateOrderCost(order);
  ordersMap.set(order.id, order);
  await persistOrders();
  return order;
}

export async function resumeOrder(
  id: string,
  spaceService: VisualGenerationService = defaultSpaceVisualService
): Promise<VideoOrder> {
  await initOrderStore();
  const current = ordersMap.get(id);
  if (!current) {
    throw new Error("Заказ не найден");
  }
  if (activeRuns.has(id)) {
    return current;
  }
  if (
    current.status === "completed" ||
    current.status === "script_ready" ||
    current.status === "storyboard_ready" ||
    current.status === "concepts_ready"
  ) {
    // A script or storyboard waiting for approval continues only via
    // approveScript() / approveStoryboard() or a frame redraw.
    return current;
  }

  const timer = quotaTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    quotaTimers.delete(id);
  }

  const updated = updateOrder(id, {
    status: "queued",
    errorMessage: undefined,
    quotaResetAt: undefined,
    quotaErrorMessage: undefined,
    stageMessage: "Возобновляем сборку с последнего сохранённого шага",
    visualReviewPending:
      current.status === "waiting_visual_review" ? false : current.visualReviewPending,
  })!;

  void runOrderFromCheckpoint(id, spaceService);
  return updated;
}

function buildVisualBibleFromOrder(order: VideoOrder): EpisodeVisualBible {
  if (order.episodeVisualBible) return order.episodeVisualBible;
  const firstScene = order.scenes[0];
  const plan = firstScene ? buildDefaultShotPlan(firstScene, order.topic) : undefined;
  return {
    locationId: plan?.locationId ?? firstScene?.settingSheet ?? "courtyard",
    locationDescription:
      plan?.locationDescription ??
      "Sunny Uzbek mahalla courtyard with tapchan under grapevine trellis",
    timeOfDay: plan?.timeOfDay ?? "warm golden daylight",
    lightingDirection:
      plan?.lightingDirection ?? "soft directional daylight from upper-left",
    patternScaleNote:
      plan?.patternScaleNote ?? "bold medium-large Uzbek ikat and chapan stripes",
  };
}

async function generateVisualsForOrder(
  id: string,
  spaceService: VisualGenerationService
): Promise<"ready" | "paused_quota" | "paused_review"> {
  const order = ordersMap.get(id);
  if (!order) return "ready";

  const visualsDir = getOrderVisualsDir(id);
  await fs.mkdir(visualsDir, { recursive: true });

  const requestedMode: WanMode = order.wanMode ?? "auto";
  const requestedProvider: VisualProvider = order.visualProvider ?? "gradio";
  const bible = buildVisualBibleFromOrder(order);
  const dynamicGpuCostNote =
    requestedProvider === "wavespeed"
      ? "WaveSpeed · максимум $0.23; каждый запрос предварительно оценивается и резервируется"
      : await getHfQuotaCostNote();
  updateOrder(id, {
    styleProfileVersion: STYLE_PROFILE_VERSION,
    episodeVisualBible: bible,
    status: "visual_generating",
    stageMessage: "Готовим единый визуальный эталон и ключевые кадры сцен",
    progressPercent: 68,
    cost: {
      ...order.cost,
      gpuCostNote: dynamicGpuCostNote,
    },
  });

  const isNewLocation =
    order.scenes.some((s) => buildDefaultShotPlan(s, order.topic).isNewLocation) ||
    (bible.locationId !== "courtyard" && bible.locationId !== "bazaar");

  if (
    (requestedProvider === "wavespeed" || requestedMode !== "animatic") &&
    isNewLocation
  ) {
    const existingBackdrop = bible.backdropAsset;
    const hasBackdropOnDisk =
      existingBackdrop?.localPath && (await fileExists(existingBackdrop.localPath));

    if (!hasBackdropOnDisk) {
      const backdropPath = path.join(visualsDir, `backdrop_${bible.locationId}.png`);
      const styleRefId =
        requestedProvider === "wavespeed"
          ? (order.scenes[order.visualReviewSceneIndex ?? 0]?.settingSheet ??
            order.scenes[0]?.settingSheet ??
            "courtyard")
          : pickStyleSheetForBackdrop(
              order.scenes[0]?.settingSheet ?? "courtyard"
            );
      const styleRef = await getPeopleFreeStyleReference(styleRefId);
      if (!styleRef.cropped) {
        appendVisualLog(id, {
          level: "warn",
          category: "space",
          source: "live_space",
          message: "Не удалось вырезать образец стиля без людей; передан полный лист — проверьте фон на лишних персонажей.",
        });
      }
      const styleRefPath = styleRef.path;
      const { prompt, negativePrompt } = buildEpisodeVisualBiblePrompt(bible);

      try {
        updateOrder(id, {
          stageMessage: `Рисуем единый фон локации (${bible.locationId}) в стиле студии`,
          progressPercent: 70,
        });
        const asset = await spaceService.generateKeyframe({
          kind: "backdrop",
          orderId: id,
          reservationKey: `${id}:backdrop`,
          destPath: backdropPath,
          previewUrl: `/api/orders/${id}/visuals/${path.basename(backdropPath)}`,
          inputImages: [{ path: styleRefPath, caption: "style_only_sheet" }],
          prompt,
          negativePrompt,
          onLog: (msg, level = "info") =>
            appendVisualLog(id, {
              level,
              category: msg.includes("Кэш") ? "cache" : "space",
              source: "live_space",
              message: msg,
            }),
        });
        bible.backdropAsset = asset;
        updateOrder(id, { episodeVisualBible: { ...bible } });
        appendVisualLog(id, {
          level: "info",
          category: asset.cached ? "cache" : "space",
          source: asset.source,
          message: `Сохранён фон локации ${bible.locationId} (${asset.width}×${asset.height}, ${asset.sha256.slice(0, 10)}).`,
        });
      } catch (err) {
        if (
          err instanceof GradioSpaceError &&
          (err.kind === "quota_exhausted" || err.kind === "auth_secret_required")
        ) {
          return handleQuotaPause(id, "episode_backdrop", err);
        }
        throw err;
      }
    }
  }

  const updatedScenes: SceneItem[] = [...order.scenes];

  const sceneIndices = order.visualReviewPending
    ? [order.visualReviewSceneIndex ?? 0]
    : updatedScenes.map((_, index) => index);

  for (const i of sceneIndices) {
    if (i < 0 || i >= updatedScenes.length) {
      throw new Error("Индекс сцены для контрольной проверки недопустим.");
    }
    const scene = { ...updatedScenes[i] };
    scene.shotPlan = buildDefaultShotPlan(scene, order.topic);
    const resolvedMode: ResolvedWanMode =
      requestedProvider === "wavespeed"
        ? "wan_fast"
        : chooseWanModeForScene(scene, requestedMode);
    scene.visualMode = resolvedMode;
    scene.visualAssets = { ...(scene.visualAssets ?? {}) };
    if (bible.backdropAsset) {
      scene.visualAssets.backdrop = bible.backdropAsset;
    }

    if (resolvedMode === "animatic") {
      appendVisualLog(id, {
        level: "info",
        category: "animatic",
        source: "animatic",
        message: `Сцена ${i + 1}: выбран режим «аниматик» — сборка без вызова Wan.`,
      });
      updatedScenes[i] = scene;
      updateOrder(id, { scenes: [...updatedScenes] });
      continue;
    }

    // 1. Start keyframe
    const startFilename = `scene_${i}_start.png`;
    const startPath = path.join(visualsDir, startFilename);
    const hasStart =
      scene.visualAssets.startFrame?.localPath &&
      (await fileExists(scene.visualAssets.startFrame.localPath));

    if (!hasStart) {
      const hasBackdrop =
        bible.backdropAsset?.localPath &&
        (await fileExists(bible.backdropAsset.localPath));
      // Up to two character references plus the location (max 3 images for
      // Qwen Image Edit). The old WaveSpeed branch kept only one character when
      // a backdrop existed and always added a style sheet with other people.
      const refIds = Array.from(
        new Set([scene.characterId, ...(scene.visibleIds ?? [])])
      ).slice(0, 2);
      const inputImages: Array<{ path: string; caption?: string }> = [];
      const referenceRoles: Array<{ imageIndex: number; characterId: string }> = [];

      for (const charId of refIds) {
        const diskPath = getCharacterImageDiskPath(charId);
        if (await fileExists(diskPath)) {
          inputImages.push({ path: diskPath, caption: charId });
          referenceRoles.push({ imageIndex: inputImages.length, characterId: charId });
        }
      }

      const styleSheetPath = (await getPeopleFreeStyleReference(scene.settingSheet)).path;
      const hasStyleSheet = !hasBackdrop && (await fileExists(styleSheetPath));
      if (hasStyleSheet) {
        inputImages.push({ path: styleSheetPath, caption: "style_sheet_only" });
      }

      if (hasBackdrop) {
        inputImages.push({
          path: bible.backdropAsset!.localPath,
          caption: "fixed_location_backdrop",
        });
      }

      const { prompt, negativePrompt } = buildStartKeyframePrompt({
        scene,
        bible,
        hasBackdropImage: Boolean(hasBackdrop),
        hasStyleSheetImage: hasStyleSheet,
        referenceRoles,
      });

      try {
        updateOrder(id, {
          stageMessage:
            requestedProvider === "wavespeed"
              ? `Сцена ${i + 1}/${updatedScenes.length}: WaveSpeed Qwen Image Edit · ключевой кадр`
              : `Сцена ${i + 1}/${updatedScenes.length}: рисуем начальный кадр (Qwen 2.1)`,
          progressPercent: 72 + Math.round((i / updatedScenes.length) * 6),
        });
        const startAsset = await spaceService.generateKeyframe({
          kind: "start_frame",
          orderId: id,
          reservationKey: `${id}:scene_${i}_start_frame`,
          destPath: startPath,
          previewUrl: `/api/orders/${id}/visuals/${startFilename}`,
          inputImages,
          prompt,
          negativePrompt,
          onLog: (msg, level = "info") =>
            appendVisualLog(id, {
              level,
              category: msg.includes("Кэш") ? "cache" : "space",
              source: "live_space",
              message: msg,
            }),
        });
        scene.visualAssets.startFrame = startAsset;
        updatedScenes[i] = scene;
        updateOrder(id, { scenes: [...updatedScenes] });
        appendVisualLog(id, {
          level: "info",
          category: startAsset.cached ? "cache" : "space",
          source: startAsset.source,
          message: `Сцена ${i + 1}: сохранён startFrame (${startAsset.model}, ${startAsset.width}×${startAsset.height}, seed=${startAsset.seed ?? "—"}).`,
        });
      } catch (err) {
        if (
          err instanceof GradioSpaceError &&
          (err.kind === "quota_exhausted" || err.kind === "auth_secret_required")
        ) {
          updatedScenes[i] = scene;
          updateOrder(id, { scenes: [...updatedScenes] });
          return handleQuotaPause(id, `scene_${i}_start_frame`, err);
        }
        if (err instanceof GradioSpaceError && err.kind === "moderation_refusal") {
          appendVisualLog(id, {
            level: "error",
            category: "moderation",
            source: "live_space",
            message: err.message,
          });
        }
        throw err;
      }
    }

    // 1b. Art-director check of the start frame before paying for motion.
    if (scene.visualAssets.startFrame && !scene.visualAssets.keyframeQa) {
      try {
        const refPaths = Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])]))
          .slice(0, 2)
          .map((cid) => ({ path: getCharacterImageDiskPath(cid), characterId: cid }));
        const qa = await inspectKeyframe({
          keyframePath: scene.visualAssets.startFrame.localPath,
          referencePaths: refPaths,
          scene,
        });
        if (qa) {
          scene.visualAssets.keyframeQa = qa;
          updatedScenes[i] = scene;
          updateOrder(id, { scenes: [...updatedScenes] });
          appendVisualLog(id, {
            level: qa.passed ? "info" : "warn",
            category: "qa",
            source: scene.visualAssets.startFrame.source,
            message: `Сцена ${i + 1}: проверка ключевого кадра ${qa.passed ? "пройдена" : "НЕ пройдена"} (${qa.model}). ${qa.notes}`,
          });
          if (!qa.passed && requestedProvider === "wavespeed") {
            updateOrder(id, {
              status: "waiting_visual_review",
              visualReviewPending: true,
              visualReviewSceneIndex: i,
              stageMessage: `Ключевой кадр сцены ${i + 1} не прошёл проверку: ${qa.notes} Анимация не оплачивалась. «Продолжить» — анимировать этот кадр всё равно.`,
              progressPercent: 75,
            });
            return "paused_review";
          }
        }
      } catch (err) {
        appendVisualLog(id, {
          level: "warn",
          category: "qa",
          source: scene.visualAssets.startFrame.source,
          message: `Сцена ${i + 1}: проверка ключевого кадра не выполнена (${err instanceof Error ? err.message.slice(0, 160) : "ошибка"}).`,
        });
      }
    }

    // 2. End keyframe (for wan_first_last or compare mode)
    const needEndFrame =
      requestedProvider === "gradio" &&
      (resolvedMode === "wan_first_last" || requestedMode === "compare");
    if (needEndFrame) {
      const endFilename = `scene_${i}_end.png`;
      const endPath = path.join(visualsDir, endFilename);
      const hasEnd =
        scene.visualAssets.endFrame?.localPath &&
        (await fileExists(scene.visualAssets.endFrame.localPath));

      if (!hasEnd) {
        const { prompt, negativePrompt } = buildEndKeyframePrompt({ scene, bible });
        try {
          updateOrder(id, {
            stageMessage: `Сцена ${i + 1}/${updatedScenes.length}: редактируем конечный кадр (Qwen 2.1)`,
            progressPercent: 74 + Math.round((i / updatedScenes.length) * 6),
          });
          const endAsset = await spaceService.generateKeyframe({
            kind: "end_frame",
            destPath: endPath,
            previewUrl: `/api/orders/${id}/visuals/${endFilename}`,
            inputImages: [
              {
                path: scene.visualAssets.startFrame!.localPath,
                caption: "start_frame",
              },
            ],
            prompt,
            negativePrompt,
            onLog: (msg, level = "info") =>
              appendVisualLog(id, {
                level,
                category: msg.includes("Кэш") ? "cache" : "space",
                source: "live_space",
                message: msg,
              }),
          });
          scene.visualAssets.endFrame = endAsset;
          updatedScenes[i] = scene;
          updateOrder(id, { scenes: [...updatedScenes] });
          appendVisualLog(id, {
            level: "info",
            category: endAsset.cached ? "cache" : "space",
            source: endAsset.source,
            message: `Сцена ${i + 1}: сохранён endFrame (${endAsset.width}×${endAsset.height}).`,
          });
        } catch (err) {
          if (
            err instanceof GradioSpaceError &&
            (err.kind === "quota_exhausted" || err.kind === "auth_secret_required")
          ) {
            updatedScenes[i] = scene;
            updateOrder(id, { scenes: [...updatedScenes] });
            return handleQuotaPause(id, `scene_${i}_end_frame`, err);
          }
          throw err;
        }
      }
    }

    // 3. Motion clips (Wan Fast / Wan First-Last / Compare for pilot)
    const clipDuration = Math.max(
      2.2,
      Math.min(4.2, scene.actualRuSeconds ?? scene.targetSeconds ?? 3.2)
    );

    if (requestedProvider === "gradio" && requestedMode === "compare") {
      // Compare both Wan Fast and Wan First/Last for pilot trial
      if (
        !scene.visualAssets.comparedFastClip?.localPath ||
        !(await fileExists(scene.visualAssets.comparedFastClip.localPath))
      ) {
        const fastFilename = `scene_${i}_wan_fast.mp4`;
        const fastPath = path.join(visualsDir, fastFilename);
        const { prompt, negativePrompt } = buildWanMotionPrompt({
          scene,
          mode: "wan_fast",
        });
        try {
          updateOrder(id, {
            stageMessage: `Сцена ${i + 1}: анимация Wan Fast для сравнения режимов`,
            progressPercent: 76,
          });
          const fastClip = await spaceService.generateMotionClip({
            mode: "wan_fast",
            orderId: id,
            reservationKey: `${id}:scene_${i}_wan_fast`,
            destPath: fastPath,
            previewUrl: `/api/orders/${id}/visuals/${fastFilename}`,
            startFramePath: scene.visualAssets.startFrame!.localPath,
            prompt,
            negativePrompt,
            durationSeconds: clipDuration,
          });
          scene.visualAssets.comparedFastClip = fastClip;
          scene.visualAssets.clip = scene.visualAssets.clip ?? fastClip;
          updatedScenes[i] = scene;
          updateOrder(id, { scenes: [...updatedScenes] });
          await extractComparisonFrames({
            mp4Path: fastPath,
            outDir: visualsDir,
            prefix: `scene_${i}_fast`,
          });
        } catch (err) {
          if (
            err instanceof GradioSpaceError &&
            (err.kind === "quota_exhausted" || err.kind === "auth_secret_required")
          ) {
            updatedScenes[i] = scene;
            updateOrder(id, { scenes: [...updatedScenes] });
            return handleQuotaPause(id, `scene_${i}_wan_fast`, err);
          }
          throw err;
        }
      }

      if (
        !scene.visualAssets.comparedFirstLastClip?.localPath ||
        !(await fileExists(scene.visualAssets.comparedFirstLastClip.localPath))
      ) {
        const flFilename = `scene_${i}_wan_first_last.mp4`;
        const flPath = path.join(visualsDir, flFilename);
        const { prompt, negativePrompt } = buildWanMotionPrompt({
          scene,
          mode: "wan_first_last",
        });
        try {
          updateOrder(id, {
            stageMessage: `Сцена ${i + 1}: анимация Wan First/Last для сравнения режимов`,
            progressPercent: 78,
          });
          const flClip = await spaceService.generateMotionClip({
            mode: "wan_first_last",
            orderId: id,
            reservationKey: `${id}:scene_${i}_wan_first_last`,
            destPath: flPath,
            previewUrl: `/api/orders/${id}/visuals/${flFilename}`,
            startFramePath: scene.visualAssets.startFrame!.localPath,
            endFramePath: scene.visualAssets.endFrame!.localPath,
            prompt,
            negativePrompt,
            durationSeconds: clipDuration,
          });
          scene.visualAssets.comparedFirstLastClip = flClip;
          scene.visualAssets.clip = flClip;
          updatedScenes[i] = scene;
          updateOrder(id, { scenes: [...updatedScenes] });
          await extractComparisonFrames({
            mp4Path: flPath,
            outDir: visualsDir,
            prefix: `scene_${i}_fl`,
          });
        } catch (err) {
          if (
            err instanceof GradioSpaceError &&
            (err.kind === "quota_exhausted" || err.kind === "auth_secret_required")
          ) {
            updatedScenes[i] = scene;
            updateOrder(id, { scenes: [...updatedScenes] });
            return handleQuotaPause(id, `scene_${i}_wan_first_last`, err);
          }
          throw err;
        }
      }
    } else {
      const targetMode = resolvedMode as Exclude<ResolvedWanMode, "animatic">;
      const hasClip =
        scene.visualAssets.clip?.localPath &&
        scene.visualAssets.clip.mode === targetMode &&
        (await fileExists(scene.visualAssets.clip.localPath));

      if (!hasClip) {
        const clipFilename = `scene_${i}_${targetMode}.mp4`;
        const clipPath = path.join(visualsDir, clipFilename);
        const { prompt, negativePrompt } = buildWanMotionPrompt({
          scene,
          mode: targetMode,
        });
        try {
          updateOrder(id, {
            stageMessage:
              requestedProvider === "wavespeed"
                ? `Сцена ${i + 1}/${updatedScenes.length}: WaveSpeed Wan 2.2 i2v-5b-720p`
                : `Сцена ${i + 1}/${updatedScenes.length}: анимация движения (${targetMode === "wan_first_last" ? "Wan First/Last" : "Wan Fast"})`,
            progressPercent: 76 + Math.round((i / updatedScenes.length) * 6),
          });
          const clipAsset = await spaceService.generateMotionClip({
            mode: targetMode,
            orderId: id,
            reservationKey: `${id}:scene_${i}_${targetMode}`,
            destPath: clipPath,
            previewUrl: `/api/orders/${id}/visuals/${clipFilename}`,
            startFramePath: scene.visualAssets.startFrame!.localPath,
            endFramePath: scene.visualAssets.endFrame?.localPath,
            prompt,
            negativePrompt,
            durationSeconds: clipDuration,
            onLog: (msg, level = "info") =>
              appendVisualLog(id, {
                level,
                category: msg.includes("Кэш") ? "cache" : "space",
                source: "live_space",
                message: msg,
              }),
          });
          scene.visualAssets.clip = clipAsset;
          updatedScenes[i] = scene;
          updateOrder(id, { scenes: [...updatedScenes] });
          appendVisualLog(id, {
            level: "info",
            category: clipAsset.cached ? "cache" : "space",
            source: clipAsset.source,
            message: `Сцена ${i + 1}: сохранён клип ${targetMode} (${clipAsset.width}×${clipAsset.height} @ ${clipAsset.fps ?? 16}fps, ${clipAsset.durationSec ?? clipDuration}с, ${clipAsset.sha256.slice(0, 10)}).`,
          });
        } catch (err) {
          if (
            err instanceof GradioSpaceError &&
            (err.kind === "quota_exhausted" || err.kind === "auth_secret_required")
          ) {
            updatedScenes[i] = scene;
            updateOrder(id, { scenes: [...updatedScenes] });
            return handleQuotaPause(id, `scene_${i}_${targetMode}`, err);
          }
          throw err;
        }
      }
    }

    updatedScenes[i] = scene;
  }

  if (order.visualReviewPending) {
    const reviewIndex = order.visualReviewSceneIndex ?? 0;
    const reviewClip = ordersMap.get(id)?.scenes[reviewIndex]?.visualAssets?.clip;
    if (
      requestedProvider !== "wavespeed" ||
      !reviewClip ||
      reviewClip.source !== "wavespeed"
    ) {
      throw new Error(
        "Контрольная остановка разрешена только после сохранения реального клипа WaveSpeed."
      );
    }
    updateOrder(id, {
      status: "waiting_visual_review",
      stageMessage:
        `Клип сцены ${reviewIndex + 1} сохранён. Проверьте анимацию и нажмите «Продолжить»; до этого остальные платные сцены не запускаются.`,
      progressPercent: 79,
    });
    return "paused_review";
  }

  return "ready";
}

/**
 * Synchronised foley for the whole edited picture via MMAudio (max 30 s per
 * call, so longer episodes are split). Returns a WAV aligned to the timeline.
 */
/**
 * Effects for the edited picture (Sonilo video-to-sfx), then the voice guard
 * (Seed Audio separation keeps only the non-vocal track). The files carry
 * the picture's hash: a re-edited picture gets new effects, an unchanged one
 * reuses them. Returns undefined on any failure — the mix then falls back to
 * library sounds; a track that could not be cleaned of voices is never used.
 */
async function generateEpisodeSfx(params: {
  id: string;
  orderDir: string;
  visualPath: string;
  scenes: SceneItem[];
  locationDescription: string;
  /** Real shot lengths of the edit (for the listening check). */
  sceneDurations?: number[];
}): Promise<string | undefined> {
  const { id, orderDir, visualPath, scenes } = params;
  try {
    const hash = (await sha256File(visualPath)).slice(0, 10);
    const clean = path.join(orderDir, `sfx_picture_${hash}.wav`);
    if (await fileExists(clean)) return clean;
    const small = path.join(orderDir, `sfx_src_${hash}.mp4`);
    if (!(await fileExists(small))) {
      await execFileAsync("ffmpeg", ["-y", "-v", "error", "-i", visualPath, "-an", "-vf", "scale=540:-2", "-c:v", "libx264", "-preset", "veryfast", small]);
    }
    const actions = Array.from(
      new Set(scenes.map((s) => s.shotPlan?.observableAction).filter((x): x is string => Boolean(x)))
    ).slice(0, 12);
    const cueHints = Array.from(
      new Set(
        scenes.flatMap((s) =>
          normalizeSfxCues(s.sfxCues, s.sfxTags, s.shotPlan?.motionBeats ?? []).map((c) => c.tag.replace(/_/g, " "))
        )
      )
    ).slice(0, 10);
    const prompt = [
      `Natural, close foley for ${soundMedium()} in ${midSentence(params.locationDescription) || "a family home"}.`,
      actions.length ? `On screen: ${actions.join("; ")}.` : "",
      cueHints.length ? `Key sounds: ${cueHints.join(", ")}.` : "",
      "Each sound exactly when it happens on screen; soft room tone between them. No speech, no voices, no music.",
    ]
      .filter(Boolean)
      .join(" ");
    const raw = await defaultWaveSpeedVisualService.generateVideoSfx({
      orderId: id,
      reservationKey: `${id}:sfx_picture_${hash}`,
      videoPath: small,
      destPath: path.join(orderDir, `sfx_raw_${hash}.wav`),
      prompt,
    });
    const guarded = await defaultWaveSpeedVisualService.removeVoices({
      orderId: id,
      reservationKey: `${id}:sfx_voice_guard_${hash}`,
      audioPath: raw.path,
      destPath: clean,
    });
    appendVisualLog(id, {
      level: "info",
      category: "sound",
      source: "wavespeed",
      message: `Звук: шумы по видеоряду ($${toWaveSpeedCostUsd(raw.priceMicros).toFixed(3)}) и очистка от голосов ($${toWaveSpeedCostUsd(guarded.priceMicros).toFixed(3)}).`,
    });
    // Listen before it reaches the mix: voices that survived the separation
    // reject the track; a sound that does not belong is muted at its moment.
    const expected: Array<{ atSec: number; what: string }> = [];
    let t = 0;
    scenes.forEach((s, i) => {
      for (const c of normalizeSfxCues(s.sfxCues, s.sfxTags, s.shotPlan?.motionBeats ?? [])) {
        expected.push({ atSec: t + c.atSec, what: `${c.tag.replace(/_/g, " ")} (${s.shotPlan?.observableAction ?? s.action})` });
      }
      t += params.sceneDurations?.[i] ?? s.shotSeconds ?? s.targetSeconds;
    });
    const heard = await listenToTrack({ audioPath: guarded.path, kind: "effects", expected });
    if (heard) {
      if (heard.voices || heard.wrongSounds.length > 3) {
        appendVisualLog(id, {
          level: "warn",
          category: "sound",
          source: "gemini",
          message: `Звук: в шумах по видеоряду ${heard.voices ? "слышны голоса" : `${heard.wrongSounds.length} чужих звуков`} (${heard.notes}); берём звуки библиотеки по сценарию.`,
        });
        await fs.rename(guarded.path, path.join(orderDir, `sfx_rejected_${hash}.wav`)).catch(() => undefined);
        return undefined;
      }
      if (heard.wrongSounds.length > 0) {
        const muted = path.join(orderDir, `sfx_picture_${hash}.muted.wav`);
        const windows = heard.wrongSounds.map((w) => `between(t,${Math.max(0, w.atSec - 0.6).toFixed(2)},${(w.atSec + 0.6).toFixed(2)})`).join("+");
        await execFileAsync("ffmpeg", ["-y", "-v", "error", "-i", guarded.path, "-af", `volume=enable='${windows}':volume=0`, muted]);
        await fs.rename(muted, guarded.path);
        appendVisualLog(id, {
          level: "warn",
          category: "sound",
          source: "gemini",
          message: `Звук: приглушены чужие звуки — ${heard.wrongSounds.map((w) => `${w.atSec.toFixed(1)} с: «${w.heard}» вместо «${w.expected}»`).join("; ")}.`,
        });
      }
    }
    return guarded.path;
  } catch (err) {
    appendVisualLog(id, {
      level: "warn",
      category: "sound",
      source: "wavespeed",
      message: `Звук: шумы по видеоряду не получены (${err instanceof Error ? err.message.slice(0, 200) : "ошибка"}); берём звуки библиотеки по сценарию.`,
    });
    return undefined;
  }
}

/**
 * Background music: the musician writes the brief from the script and the
 * real timing of the edit, ACE-Step (or Sonilo) plays it. Kept per brief and
 * length, so a re-render does not buy it again.
 */
async function generateEpisodeMusic(params: {
  id: string;
  orderDir: string;
  order: VideoOrder;
  sceneDurations: number[];
}): Promise<{ path: string; brief: MusicBrief; model: string } | undefined> {
  const { id, orderDir, order, sceneDurations } = params;
  try {
    const total = sceneDurations.reduce((a, b) => a + b, 0);
    const brief = await composeMusicBrief({
      title: order.titleRu,
      coreMessage: order.coreMessage || order.topic,
      scenes: order.scenes,
      sceneDurations,
    });
    if (brief.costUsd) addOrderThinkingCost(id, brief.costUsd, brief.author);
    const key = crypto.createHash("sha256").update(`${brief.tags}|${Math.ceil(total)}`).digest("hex").slice(0, 10);
    const res = await defaultWaveSpeedVisualService.generateMusic({
      orderId: id,
      reservationKey: `${id}:music_${key}`,
      destPath: path.join(orderDir, `music_${key}.wav`),
      durationSec: total + 1,
      tags: brief.tags,
      prompt: brief.prompt,
      onLog: (m, l = "info") => appendVisualLog(id, { level: l, category: "sound", source: "wavespeed", message: m }),
    });
    appendVisualLog(id, {
      level: "info",
      category: "sound",
      source: "wavespeed",
      message: `Музыка (${res.model}, $${toWaveSpeedCostUsd(res.priceMicros).toFixed(3)}): ${brief.moodRu} Запрос: ${brief.tags}.`,
    });
    // Music with singing or words would fight the dialogue: an episode goes without it.
    const heard = await listenToTrack({ audioPath: res.path, kind: "music", moodRu: brief.moodRu });
    if (heard?.voices) {
      appendVisualLog(id, {
        level: "warn",
        category: "sound",
        source: "gemini",
        message: `Музыка: слышен вокал (${heard.notes}); выпуск без музыки.`,
      });
      return undefined;
    }
    return { path: res.path, brief, model: res.model };
  } catch (err) {
    appendVisualLog(id, {
      level: "warn",
      category: "sound",
      source: "wavespeed",
      message: `Музыка не получена (${err instanceof Error ? err.message.slice(0, 200) : "ошибка"}); выпуск без музыки.`,
    });
    return undefined;
  }
}

async function generateEpisodeFoley(params: {
  id: string;
  orderDir: string;
  visualPath: string;
  scenes: SceneItem[];
  locationDescription: string;
  totalSec: number;
}): Promise<string | undefined> {
  const { id, orderDir, visualPath, scenes, totalSec } = params;
  const out = path.join(orderDir, "foley.wav");
  if (await fileExists(out)) return out;
  const actions = scenes
    .map((s) => s.shotPlan?.observableAction)
    .filter(Boolean)
    .join("; ");
  const prompt = `Natural foley for ${soundMedium()} in ${params.locationDescription || "a room"}: ${actions}. Close, realistic sounds of hands, objects and footsteps that match the picture, quiet room tone. No speech, no music.`;
  const chunkSec = 30;
  const chunks = Math.max(1, Math.ceil(totalSec / chunkSec));
  const parts: string[] = [];
  for (let c = 0; c < chunks; c++) {
    const start = c * chunkSec;
    const len = Math.min(chunkSec, totalSec - start);
    const chunkVideo = path.join(orderDir, `foley_src_${c}.mp4`);
    await execFileAsync("ffmpeg", [
      "-y", "-v", "error",
      "-ss", start.toFixed(3), "-t", len.toFixed(3),
      "-i", visualPath,
      "-an", "-vf", "scale=540:-2",
      "-c:v", "libx264", "-preset", "veryfast",
      chunkVideo,
    ]);
    const res = await defaultWaveSpeedVisualService.generateFoley({
      orderId: id,
      reservationKey: `${id}:foley_${c}`,
      videoPath: chunkVideo,
      destPath: path.join(orderDir, `foley_${c}.wav`),
      prompt,
      durationSec: len,
    });
    parts.push(res.path);
    appendVisualLog(id, {
      level: "info",
      category: "sound",
      source: "wavespeed",
      message: `Шумы по изображению, часть ${c + 1}/${chunks}: MMAudio, $${(res.priceMicros / 1e6).toFixed(3)}.`,
    });
  }
  if (parts.length === 1) {
    await fs.copyFile(parts[0], out);
  } else {
    const list = path.join(orderDir, "foley_concat.txt");
    await fs.writeFile(list, parts.map((p) => `file '${p}'`).join("\n"), "utf8");
    await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", out]);
  }
  return out;
}

/**
 * Every sync sound the script asks for must be in sound/library before the
 * mix. A missing one is generated once (~$0.004 for a 2-second sound) and kept
 * for all later episodes; it is never silently dropped.
 */
async function ensureSfxInLibrary(id: string, scenes: SceneItem[]): Promise<string[]> {
  return ensureSfxTags(id, requiredSoundTags(scenes, "none"));
}

/** Library sounds by tag: each missing one is generated once (~$0.04) and kept for every later episode. */
async function ensureSfxTags(id: string, tags: string[]): Promise<string[]> {
  const libraryDir = soundLibraryDir();
  await fs.mkdir(libraryDir, { recursive: true });
  const failed: string[] = [];
  for (const tag of tags) {
    if (await resolveSoundFile(tag)) continue;
    const spec = SFX_PROMPTS[tag as keyof typeof SFX_PROMPTS];
    if (!spec || process.env.WAVESPEED_GENERATE_SFX === "off") {
      failed.push(tag);
      continue;
    }
    try {
      const res = await defaultWaveSpeedVisualService.generateSoundEffect({
        orderId: id,
        reservationKey: `library:sfx_${tag}`,
        destPath: path.join(libraryDir, `${tag}.wav`),
        prompt: spec.prompt,
        durationSec: spec.seconds,
      });
      await fs.appendFile(
        path.join(libraryDir, "SOURCES.md"),
        `| ${tag}.wav | WaveSpeed elevenlabs/sound-effects-v3, заказ ${id}, ${new Date().toISOString().slice(0, 10)} | сгенерировано, условия WaveSpeed/ElevenLabs |\n`,
        "utf8"
      );
      appendVisualLog(id, {
        level: "info",
        category: "sound",
        source: "wavespeed",
        message: `Звук «${tag}» создан для библиотеки ($${(res.priceMicros / 1e6).toFixed(3)}).`,
      });
    } catch (err) {
      failed.push(tag);
      appendVisualLog(id, {
        level: "warn",
        category: "sound",
        source: "wavespeed",
        message: `Звук «${tag}» не создан: ${err instanceof Error ? err.message.slice(0, 160) : "ошибка"}.`,
      });
    }
  }
  return failed;
}

/** Ambience of every shot: its place's (scene map), else the episode's. */
export function ambienceByShotOf(order: Pick<VideoOrder, "scenes" | "sceneMaps" | "ambience">): string[] {
  return order.scenes.map((s) => {
    // Illustrated edit: each panel names its place's sound.
    if (s.editorialPanel?.ambience) return normalizeAmbience(s.editorialPanel.ambience);
    const own = order.sceneMaps?.find((m) => m.locationId && m.locationId === s.shotPlan?.locationId)?.ambience;
    return normalizeAmbience(own || order.ambience);
  });
}

/** Generates a loopable ambience for the location once and keeps it in sound/library. */
async function ensureAmbienceInLibrary(id: string, ambience?: string): Promise<void> {
  const tag = normalizeAmbience(ambience);
  if (tag === "none") return;
  if (await resolveSoundFile(`ambience_${tag}`)) return;
  if (process.env.WAVESPEED_GENERATE_AMBIENCE === "off") return;
  const libraryDir = soundLibraryDir();
  await fs.mkdir(libraryDir, { recursive: true });
  const dest = path.join(libraryDir, `ambience_${tag}.wav`);
  const res = await defaultWaveSpeedVisualService.generateAmbienceLoop({
    orderId: id,
    reservationKey: `library:ambience_${tag}`,
    destPath: dest,
    prompt: AMBIENCE_PROMPTS[tag],
    durationSec: 20,
  });
  await fs.appendFile(
    path.join(libraryDir, "SOURCES.md"),
    `| ambience_${tag}.wav | WaveSpeed elevenlabs/sound-effects-v3, заказ ${id}, ${new Date().toISOString().slice(0, 10)} | сгенерировано, условия WaveSpeed/ElevenLabs |\n`,
    "utf8"
  );
  appendVisualLog(id, {
    level: "info",
    category: "sound",
    source: "wavespeed",
    message: `Фон локации «${tag}» сгенерирован один раз и сохранён в sound/library ($${(res.priceMicros / 1e6).toFixed(3)}).`,
  });
}

/**
 * WaveSpeed path with first-last-frame clips and shot-to-shot continuity.
 * For every shot: start frame (inherited, reframed from the previous end frame,
 * or drawn fresh) -> art-director check -> end frame edited from the start
 * frame -> check -> clip between the two frames. The end frame of shot N is the
 * start of shot N+1 when the framing continues, so the prop, its pattern and
 * the hands carry over.
 */
async function generateOrderVisuals(id: string, order: VideoOrder, spaceService: VisualGenerationService) {
  if (order.visualProvider === "wavespeed") return generateWaveSpeedVisuals(id);
  if (order.productionFormat !== "illustrated") return generateVisualsForOrder(id, spaceService);
  try {
    return await generateEditorialVisuals(id, spaceService);
  } catch (err) {
    if (err instanceof GradioSpaceError && (err.kind === "quota_exhausted" || err.kind === "auth_secret_required")) {
      return handleQuotaPause(id, "editorial_art", err);
    }
    throw err;
  }
}

async function generateEditorialVisuals(id: string, service: Pick<WaveSpeedVisualService, "generateKeyframe" | "generateMotionClip">) {
  const order = ordersMap.get(id)!;
  const scenes = [...order.scenes];
  const dir = getOrderVisualsDir(id);
  await fs.mkdir(dir, { recursive: true });
  const inserts = scenes.filter(s => s.editorialPanel?.cut === "motion");
  if (inserts.length > (order.allowMotionInsert ? 1 : 0)) throw Error("Превышено число анимированных вставок.");
  const model = resolveWaveSpeedVideoModel(order.videoModel);
  if (inserts.length && order.visualProvider === "wavespeed" && (model.needsLayoutVideo || model.requiresLastImage))
    throw Error("Для вставки выберите видеомодель, работающую с одним исходным рисунком.");
  // Budget guard (owner: the upper bound protects the bill, it is not a script defect):
  // more art than one picture per 2.5 s stops before the first paid image.
  const cap = illustrationCap(scenes);
  if (scenes.some((s) => s.editorialPanel?.beat) && paidIllustrations(scenes) > cap)
    throw Error(`Предохранитель сметы: ${paidIllustrations(scenes)} иллюстраций при пределе ${cap} (одна на 2,5 с; STUDIO_MAX_ILLUSTRATIONS). Ничего не оплачено — сократите пары или поднимите предел.`);
  const style = await getPeopleFreeStyleReference("study");
  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    if (!scene.editorialPanel) throw Error(`План ${i + 1}: отсутствует схема монтажа.`);
    // The loop panel replays the first illustration: nothing is bought for it.
    if (scene.editorialPanel.loop && i > 0 && scenes[0].visualAssets?.startFrame) {
      if (scene.visualAssets?.startFrame?.localPath !== scenes[0].visualAssets.startFrame.localPath) {
        scenes[i] = { ...scene, visualAssets: { ...scene.visualAssets, startFrame: scenes[0].visualAssets.startFrame } };
        updateOrder(id, { scenes: [...scenes] });
      }
      continue;
    }
    const prompt = illustrationPrompt(scene);
    const key = artContentKey(scene, "main", order.imageModel);
    const name = `editorial_${i}_${key}.png`;
    const destPath = path.join(dir, name);
    if (await keptArt(scene.visualAssets?.startFrame, key, scene)) {
      if (!scene.visualAssets!.startFrame!.contentKey) {
        scenes[i] = { ...scene, visualAssets: { ...scene.visualAssets, startFrame: { ...scene.visualAssets!.startFrame!, contentKey: key } } };
        updateOrder(id, { scenes: [...scenes] });
      }
      continue;
    }
    updateOrder(id, { status: "visual_generating", stageMessage: `Иллюстрация ${i+1} из ${scenes.length}`, progressPercent: 70 + Math.round(i / scenes.length * 12) });
    const frame = await service.generateKeyframe({ kind: "start_frame", destPath, orderId: id,
      imageModelId: order.imageModel, reservationKey: `${id}:${name}`, previewUrl: `/api/orders/${id}/visuals/${name}`,
      inputImages: [{ path: style.path }], prompt, negativePrompt: scene.editorialPanel.beat ? EDITORIAL_NEGATIVE_EN : "watermark, text, people, faces, portraits, cartoon mascots",
      // The camera canvas (1.5× the frame): pushes and drifts never enlarge a small picture.
      width: EDITORIAL_CANVAS.w, height: EDITORIAL_CANVAS.h });
    scenes[i] = { ...scene, visualAssets: { ...scene.visualAssets, startFrame: { ...frame, contentKey: key } } };
    updateOrder(id, { scenes: [...scenes] });
    if (order.visualProvider === "wavespeed") await syncWaveSpeedCost(id);
  }
  // The macro close-ups of wide/detail pairs: generations of their own (counted in the quote by paidIllustrations).
  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    if (!scene.editorialPanel?.detailEn || scene.editorialPanel.loop) continue;
    const prompt = macroPrompt(scene);
    const key = artContentKey(scene, "macro", order.imageModel);
    const name = `editorial_${i}_macro_${key}.png`;
    const destPath = path.join(dir, name);
    if (await keptArt(scene.visualAssets?.detailFrame, key, scene)) {
      if (!scene.visualAssets!.detailFrame!.contentKey) {
        scenes[i] = { ...scene, visualAssets: { ...scene.visualAssets, detailFrame: { ...scene.visualAssets!.detailFrame!, contentKey: key } } };
        updateOrder(id, { scenes: [...scenes] });
      }
      continue;
    }
    updateOrder(id, { status: "visual_generating", stageMessage: `Крупный план ${i+1} из ${scenes.length}`, progressPercent: 82 });
    const frame = await service.generateKeyframe({ kind: "start_frame", destPath, orderId: id,
      imageModelId: order.imageModel, reservationKey: `${id}:${name}`, previewUrl: `/api/orders/${id}/visuals/${name}`,
      inputImages: [{ path: style.path }], prompt, negativePrompt: `${EDITORIAL_NEGATIVE_EN}, people, wide shot, cluttered background`,
      width: EDITORIAL_CANVAS.w, height: EDITORIAL_CANVAS.h });
    scenes[i] = { ...scene, visualAssets: { ...scene.visualAssets, detailFrame: { ...frame, contentKey: key } } };
    updateOrder(id, { scenes: [...scenes] });
    if (order.visualProvider === "wavespeed") await syncWaveSpeedCost(id);
  }
  if (!order.storyboardApproved) {
    updateOrder(id, { status: "storyboard_ready", progressPercent: 82,
      stageMessage: "Проверьте, читается ли история по рисункам. После утверждения студия соберёт оба языка." });
    await persistOrders();
    return "paused_storyboard" as const;
  }
  for (const scene of scenes.filter(s => s.editorialPanel?.cut === "motion")) {
    const assets = scene.visualAssets!;
    if (assets.clip && await fileExists(assets.clip.localPath)) continue;
    const name = `insert_${scene.index}_${assets.startFrame!.sha256.slice(0,16)}_${model.id.replace(/[^a-z0-9]/gi,"_")}.mp4`;
    const clip = await service.generateMotionClip({
      orderId: id, reservationKey: `${id}:${name}`, mode: "wan_fast", videoModelId: model.id,
      startFramePath: assets.startFrame!.localPath, destPath: path.join(dir, name),
      previewUrl: `/api/orders/${id}/visuals/${name}`, durationSeconds: clipSecondsFor(model, scene.shotSeconds ?? scene.targetSeconds),
      prompt: `Animate only the depicted object's action. Keep framing and lighting stable. Do not add people, faces or characters. ${scene.visualDirection}`,
      withAudio: false, negativePrompt: "morphing, talking faces, lettering",
    });
    scenes[scene.index] = { ...scene, visualAssets: { ...assets, clip } };
    updateOrder(id, { scenes: [...scenes] });
    if (order.visualProvider === "wavespeed") await syncWaveSpeedCost(id);
  }
  await persistOrders();
  return "ready" as const;
}

export async function generateWaveSpeedVisuals(
  id: string,
  service: WaveSpeedVisualService = defaultWaveSpeedVisualService
): Promise<"ready" | "paused_review" | "paused_storyboard"> {
  if (ordersMap.get(id)?.productionFormat === "illustrated") return generateEditorialVisuals(id, service);
  // Every prompt and reference of this order follows its look (look.ts).
  return withLook(ordersMap.get(id)?.look, () => generateWaveSpeedVisualsInLook(id, service));
}

/**
 * 3D look: the 3D twins of the approved portraits and place sheets the
 * episode needs. Made once from the 2D ones and kept for every later order.
 * Nothing to do for a 2D order.
 */
export async function ensureLookAssets(
  id: string,
  service: WaveSpeedVisualService = defaultWaveSpeedVisualService
): Promise<void> {
  return withLook(ordersMap.get(id)?.look, () => ensureLookAssetsInLook(id, service));
}

async function ensureLookAssetsInLook(id: string, service: WaveSpeedVisualService): Promise<void> {
  const order = ordersMap.get(id);
  if (!order || currentLook() !== "3d") return;
  const visualsDir = getOrderVisualsDir(id);
  await fs.mkdir(visualsDir, { recursive: true });
  const log = (message: string, level: "info" | "warn" | "error" = "info") =>
    appendVisualLog(id, { level, category: "space", source: "wavespeed", message });
  const usedIds = new Set(order.scenes.flatMap((s) => [s.characterId, ...(s.visibleIds ?? [])]));
  const extras = order.extras ?? [];
  const heroes = new Set<string>();
  for (const cid of usedIds) if (!extras.some((e) => e.id === cid)) heroes.add(cid);
  for (const e of extras) if (usedIds.has(e.id) && !e.portraitPath) heroes.add(stylePortraitIdFor(e.ageYears));
  for (const cid of heroes) {
    const dest = portrait3dPath(cid);
    if (fileReady(dest)) continue;
    const card = getCharacterById(cid);
    const original = getCharacter2dPortraitPath(card.id);
    const appearance = describeCharacterAppearanceForPrompt(card.id);
    // Drawn once, checked for likeness against the approved drawing, redrawn
    // once with the check's correction; a twin that still is not him stops
    // the order before any 3D frame is drawn from it.
    let fixEn: string | undefined;
    let accepted: { path: string; qa?: KeyframeQaReport } | undefined;
    let lastNotes = "";
    for (let attempt = 0; attempt < 2 && !accepted; attempt++) {
      const tmp = path.join(visualsDir, `look3d_portrait_${card.id}${attempt ? `_r${attempt}` : ""}.png`);
      updateOrder(id, {
        stageMessage: `3D-портрет: ${card.nameRu}${attempt ? " (вторая попытка)" : ""} — один раз для всех выпусков`,
        progressPercent: 68,
      });
      await service.generateKeyframe({
        kind: "backdrop",
        orderId: id,
        reservationKey: `look3d:portrait:${card.id}:v1${attempt ? `_r${attempt}` : ""}`,
        destPath: tmp,
        previewUrl: `/api/orders/${id}/visuals/${path.basename(tmp)}`,
        inputImages: [{ path: original, caption: card.id }],
        ...buildPortrait3dPrompt(card.nameUz, { appearance, fixEn }),
        onLog: (m, l = "info") => log(m, l),
        imageModelId: order.imageModel,
      });
      let qa: KeyframeQaReport | undefined;
      try {
        qa = await inspectTwinPortrait({ original2dPath: original, twinPath: tmp, name: `${card.nameRu} (${card.nameUz})`, appearance });
      } catch (err) {
        throw new Error(`3D-портрет ${card.nameRu}: проверка сходства не выполнилась (${err instanceof Error ? err.message.slice(0, 160) : "ошибка"}). Портрет сохранён в ${path.basename(tmp)}; дальше ничего не оплачивалось.`);
      }
      if (qa) {
        addOrderThinkingCost(id, qa.costUsd, qa.model);
        log(`3D-портрет ${card.nameRu}: сходство ${qa.passed ? "подтверждено" : "НЕ подтверждено"} (${qa.model}). ${qa.notes}`, qa.passed ? "info" : "warn");
      } else {
        log(`3D-портрет ${card.nameRu}: проверка сходства не настроена (нет ключа Claude); принят без проверки.`, "warn");
      }
      if (!qa || qa.passed) accepted = { path: tmp, qa };
      else {
        lastNotes = qa.notes;
        fixEn = qa.fixEn || "Keep exactly the face, age, hair, headwear and clothes of image 1.";
      }
    }
    if (!accepted) {
      throw new Error(`3D-портрет ${card.nameRu} не похож на нашего героя и после перерисовки: ${lastNotes.trim().replace(/[.\s]*$/, ".")} Обе попытки лежат в папке заказа; 3D-кадры по нему не рисовались.`);
    }
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(accepted.path, dest);
    // Why this twin was accepted: kept next to it for every later order.
    await fs.writeFile(
      dest.replace(/\.png$/, ".qa.json"),
      JSON.stringify({ characterId: card.id, source: path.relative(process.cwd(), original), orderId: id, qa: accepted.qa ?? null }, null, 2)
    );
    log(`3D-портрет ${card.nameRu} готов: ${path.relative(process.cwd(), dest)}.`);
  }
  const sheets = new Set(order.scenes.map((s) => environmentSheetFor(s.settingSheet)));
  for (const sheet of sheets) {
    const dest = placeSample3dPath(sheet);
    if (fileReady(dest)) continue;
    const crop = await withLook("2d", () => getPeopleFreeStyleReference(sheet));
    const tmp = path.join(visualsDir, `look3d_place_${sheet}.png`);
    updateOrder(id, { stageMessage: `3D-образец места: ${sheet} (один раз для всех выпусков)`, progressPercent: 68 });
    await service.generateKeyframe({
      kind: "backdrop",
      orderId: id,
      reservationKey: `look3d:place:${sheet}:v1`,
      destPath: tmp,
      previewUrl: `/api/orders/${id}/visuals/${path.basename(tmp)}`,
      inputImages: [{ path: crop.path, caption: "style_only" }],
      ...buildPlaceSample3dPrompt(),
      onLog: (m, l = "info") => log(m, l),
      imageModelId: order.imageModel,
    });
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(tmp, dest);
    log(`3D-образец места «${sheet}» готов: ${path.relative(process.cwd(), dest)}.`);
  }
}

/**
 * The 2D/3D comparison: re-renders every drawn frame of the source order's
 * storyboard (line-up, empty place and master frame of every place, start
 * and end frames) in the target order's look, composition kept one to one,
 * so both looks animate the same frames. The target then checks each frame
 * in its own look (frame checks, storyboard review) like one it drew itself.
 * Frames already re-rendered are kept: a second run continues.
 */
export async function restyleStoryboard(
  sourceId: string,
  targetId: string,
  service: WaveSpeedVisualService = defaultWaveSpeedVisualService
): Promise<VideoOrder> {
  await initOrderStore();
  const target = ordersMap.get(targetId);
  if (!target) throw new Error("Заказ не найден");
  return withLook(target.look, () => restyleStoryboardInLook(sourceId, targetId, service));
}

async function restyleStoryboardInLook(
  sourceId: string,
  targetId: string,
  service: WaveSpeedVisualService
): Promise<VideoOrder> {
  const src = ordersMap.get(sourceId);
  const target = ordersMap.get(targetId)!;
  if (!src) throw new Error("Исходный заказ не найден");
  if (currentLook() !== "3d") throw new Error("Раскадровку перерисовываем только в 3D.");
  if (src.scenes.length !== target.scenes.length) throw new Error("У заказов разные сценарии.");
  const srcBible = src.episodeVisualBible;
  if (!srcBible?.masterAsset?.localPath || src.scenes.some((s) => !s.visualAssets?.startFrame?.localPath)) {
    throw new Error("У исходного заказа ещё нет готовой раскадровки.");
  }
  await ensureLookAssetsInLook(targetId, service);
  const visualsDir = getOrderVisualsDir(targetId);
  await fs.mkdir(visualsDir, { recursive: true });
  const log = (message: string, level: "info" | "warn" | "error" = "info") =>
    appendVisualLog(targetId, { level, category: "space", source: "wavespeed", message });
  const done = async (a?: VisualAssetRecord) => Boolean(a?.operation?.startsWith("restyle:") && (await fileExists(a.localPath)));
  let count = 0;
  const restyle = async (
    key: string,
    from: VisualAssetRecord,
    people: string[],
    sheet: SceneItem["settingSheet"] | undefined,
    kind: "backdrop" | "start_frame" | "end_frame",
    label: string
  ): Promise<VisualAssetRecord> => {
    const dest = path.join(visualsDir, path.basename(from.localPath));
    const inputImages: Array<{ path: string; caption?: string }> = [{ path: from.localPath, caption: "storyboard_2d" }];
    const roles: Array<{ imageIndex: number; name: string }> = [];
    for (const cid of people.slice(0, 4)) {
      inputImages.push({ path: getCharacterImageDiskPath(cid), caption: cid });
      roles.push({ imageIndex: inputImages.length, name: getCharacterById(cid).nameUz });
    }
    const sample = placeSample3dPath(environmentSheetFor(sheet ?? "courtyard"));
    const hasPlaceSample = fileReady(sample);
    if (hasPlaceSample) inputImages.push({ path: sample, caption: "style_only" });
    const { prompt, negativePrompt } = buildRestyleFramePrompt({
      people: roles,
      hasPlaceSample,
      placeSampleIndex: hasPlaceSample ? inputImages.length : undefined,
    });
    updateOrder(targetId, { status: "visual_generating", stageMessage: `3D-раскадровка из 2D: ${label}`, progressPercent: 70 });
    const rec = await service.generateKeyframe({
      kind,
      orderId: targetId,
      reservationKey: `${targetId}:restyle_${key}`,
      destPath: dest,
      previewUrl: `/api/orders/${targetId}/visuals/${path.basename(dest)}`,
      inputImages,
      prompt,
      negativePrompt,
      onLog: (m, l = "info") => log(m, l),
      imageModelId: target.imageModel,
    });
    count += 1;
    return { ...rec, operation: `restyle:${sourceId}/${path.basename(from.localPath)}` };
  };

  const locOf = (s: SceneItem) => buildDefaultShotPlan(s, target.topic).locationId;
  const usedIds = Array.from(new Set(target.scenes.flatMap((s) => [s.characterId, ...(s.visibleIds ?? [])])));
  const prior = target.episodeVisualBible;
  const bible: EpisodeVisualBible = {
    ...srcBible,
    backdropAsset: prior?.backdropAsset,
    masterAsset: prior?.masterAsset,
    lineupAsset: prior?.lineupAsset,
    masterQa: undefined,
    masterAttempts: undefined,
    masterRejectNote: undefined,
    locations: undefined,
  };
  const saveBible = () => updateOrder(targetId, { episodeVisualBible: { ...bible, ...(bible.locations ? { locations: { ...bible.locations } } : {}) } });
  const firstSheet = target.scenes[0]?.settingSheet;
  if (srcBible.lineupAsset?.localPath && !(await done(bible.lineupAsset))) {
    bible.lineupAsset = await restyle("lineup", srcBible.lineupAsset, usedIds, firstSheet, "backdrop", "лист роста");
    saveBible();
  }
  const places = [srcBible.locationId, ...Object.keys(srcBible.locations ?? {})];
  for (const loc of places) {
    const from: LocationPlates | undefined = loc === srcBible.locationId ? srcBible : srcBible.locations?.[loc];
    if (!from) continue;
    const here = target.scenes.filter((s) => locOf(s) === loc);
    const sheet = here[0]?.settingSheet ?? firstSheet;
    const safeLoc = loc.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40) || "place";
    const plates: LocationPlates =
      loc === srcBible.locationId
        ? bible
        : { ...from, backdropAsset: prior?.locations?.[loc]?.backdropAsset, masterAsset: prior?.locations?.[loc]?.masterAsset, masterQa: undefined, masterAttempts: undefined, masterRejectNote: undefined };
    if (loc !== srcBible.locationId) bible.locations = { ...(bible.locations ?? {}), [loc]: plates };
    if (from.backdropAsset?.localPath && !(await done(plates.backdropAsset))) {
      plates.backdropAsset = await restyle(`backdrop_${safeLoc}`, from.backdropAsset, [], sheet, "backdrop", `пустая локация (${loc})`);
      saveBible();
    }
    if (from.masterAsset?.localPath && !(await done(plates.masterAsset))) {
      const map = target.sceneMaps?.find((m) => m.locationId === loc) ?? (loc === srcBible.locationId ? target.sceneMap : undefined);
      plates.masterAsset = await restyle(`master_${safeLoc}`, from.masterAsset, sceneCastIds(map, here), sheet, "backdrop", `мастер-кадр (${loc})`);
      saveBible();
    }
  }

  const scenes = target.scenes.map((s) => ({ ...s, visualAssets: { ...(s.visualAssets ?? {}) } }));
  const saveScenes = () => updateOrder(targetId, { scenes: scenes.map((s) => ({ ...s, visualAssets: { ...s.visualAssets } })) });
  for (let i = 0; i < scenes.length; i++) {
    const fromAssets = src.scenes[i].visualAssets!;
    const a = scenes[i].visualAssets;
    const people = Array.from(new Set([scenes[i].characterId, ...(scenes[i].visibleIds ?? [])]));
    const inherited = fromAssets.startFrame!.operation?.startsWith("inherit:");
    const prevEnd = i > 0 ? scenes[i - 1].visualAssets.endFrame : undefined;
    if (inherited && prevEnd && (await fileExists(prevEnd.localPath))) {
      // A continuous shot starts where the previous one ended, as in 2D.
      const startPath = path.join(visualsDir, `scene_${i}_start.png`);
      if (a.startFrame?.operation !== fromAssets.startFrame!.operation || !(await fileExists(startPath))) {
        await fs.copyFile(prevEnd.localPath, startPath);
        a.startFrame = {
          ...prevEnd,
          kind: "start_frame",
          localPath: startPath,
          previewUrl: `/api/orders/${targetId}/visuals/scene_${i}_start.png`,
          operation: fromAssets.startFrame!.operation,
          costNote: "Унаследован от конечного кадра предыдущего плана ($0)",
          createdAt: new Date().toISOString(),
        };
        a.keyframeQa = undefined;
        saveScenes();
      }
    } else if (!(await done(a.startFrame))) {
      a.startFrame = await restyle(`scene_${i}_start`, fromAssets.startFrame!, people, scenes[i].settingSheet, "start_frame", `план ${i + 1}, начальный кадр`);
      a.keyframeQa = undefined;
      saveScenes();
    }
    if (fromAssets.endFrame?.localPath && !(await done(a.endFrame))) {
      a.endFrame = await restyle(`scene_${i}_end`, fromAssets.endFrame, people, scenes[i].settingSheet, "end_frame", `план ${i + 1}, конечный кадр`);
      a.endFrameQa = undefined;
      saveScenes();
    }
    a.continuity = fromAssets.continuity;
    // The same motion task as the 2D version: only the look differs.
    if (fromAssets.motionPrompt) a.motionPrompt = { ...fromAssets.motionPrompt };
  }
  saveScenes();
  log(`3D-раскадровка: перерисовано из 2D-заказа ${sourceId} кадров: ${count}. Каждый кадр проверяется заново в 3D.`);
  return updateOrder(targetId, {
    status: "queued",
    storyboardReview: undefined,
    stageMessage: "3D-раскадровка перерисована из 2D: проверяем каждый кадр",
  })!;
}

async function generateWaveSpeedVisualsInLook(
  id: string,
  service: WaveSpeedVisualService
): Promise<"ready" | "paused_review" | "paused_storyboard"> {
  const order = ordersMap.get(id);
  if (!order) return "ready";
  // Storyboard gate: every frame is drawn and checked first, then Claude
  // looks at the whole sequence and the owner approves it; clips are paid
  // only after that. Orders whose clips all exist (older episodes, edits
  // after release) skip the gate.
  const framesOnly = !order.storyboardApproved && !order.scenes.every((s) => s.visualAssets?.clip?.localPath);
  const visualsDir = getOrderVisualsDir(id);
  await fs.mkdir(visualsDir, { recursive: true });
  const model = resolveWaveSpeedVideoModel(order.videoModel);
  const bible = buildVisualBibleFromOrder(order);
  const log = (message: string, level: "info" | "warn" | "error" = "info", category: VisualLogEntry["category"] = "space") =>
    appendVisualLog(id, { level, category, source: "wavespeed", message });

  updateOrder(id, {
    styleProfileVersion: STYLE_PROFILE_VERSION,
    episodeVisualBible: bible,
    videoModel: model.id,
    status: "visual_generating",
    stageMessage: `Кадры и анимация: ${model.label}`,
    progressPercent: 68,
  });

  const imageModelSpec = resolveWaveSpeedImageModel(order.imageModel);
  const locOf = (s: SceneItem) => buildDefaultShotPlan(s, order.topic).locationId;
  const scenesAt = (loc: string) => order.scenes.filter((s) => locOf(s) === loc);
  // The bible's own fields are the plates of its first place; every other
  // place of the episode gets its own plates in bible.locations.
  const platesOf = (loc: string): LocationPlates => {
    if (loc === bible.locationId) return bible;
    bible.locations = bible.locations ?? {};
    if (!bible.locations[loc]) {
      const first = scenesAt(loc)[0];
      const plan = first ? buildDefaultShotPlan(first, order.topic) : undefined;
      bible.locations[loc] = {
        locationId: loc,
        locationDescription: plan?.locationDescription || bible.locationDescription,
        timeOfDay: plan?.timeOfDay || bible.timeOfDay,
        lightingDirection: plan?.lightingDirection || bible.lightingDirection,
        patternScaleNote: plan?.patternScaleNote || bible.patternScaleNote,
      };
    }
    return bible.locations[loc];
  };
  const mapOf = (loc: string) =>
    order.sceneMaps?.find((m) => m.locationId === loc) ?? (loc === bible.locationId ? order.sceneMap : undefined);
  const castOf = (loc: string) => sceneCastIds(mapOf(loc), scenesAt(loc));
  const masterOf = async (loc: string) => {
    const m = platesOf(loc).masterAsset;
    return m?.localPath && (await fileExists(m.localPath)) ? m : undefined;
  };
  const saveBible = () =>
    updateOrder(id, { episodeVisualBible: { ...bible, ...(bible.locations ? { locations: { ...bible.locations } } : {}) } });

  // Blender blockout (free, server/previs.ts): a location file per place, a
  // shot file per shot. The master frame and every start and end frame are
  // drawn over it, checked against it before a clip is paid, and the
  // animation director reads its blocking. Without Blender: as before.
  const previsOn = previsEnabled();
  if (!previsOn)
    process.env.STUDIO_PREVIS?.trim().toLowerCase() === "off"
      ? log("Болванка Blender выключена (STUDIO_PREVIS=off): кадры рисуются без неё.", "info", "qa")
      : log("Blender не установлен на этой машине: кадры рисуются без болванки и без сверки расстановки. Поставить: apt-get install blender libegl1 libegl-mesa0 libgl1-mesa-dri.", "warn", "qa");
  const previsSetOf = (loc: string) =>
    chooseSet([loc, platesOf(loc).locationDescription, scenesAt(loc)[0]?.settingSheet, mapOf(loc)?.roomLayout].filter(Boolean).join(" "));
  const previsPeople = (ids: string[]): PrevisPerson[] =>
    ids.map((cid) => {
      let names: string[] = [cid];
      try {
        const c = getCharacterById(cid);
        names = [c.nameUz, c.nameRu, c.nameUz.split(/\s+/)[0], c.nameRu.split(/\s+/)[0], cid];
      } catch {
        // an extra without a card: the id is the name
      }
      return { id: cid, names: Array.from(new Set(names.filter((n) => n && n.length >= 3))), heightM: castHeightM(cid) };
    });
  const previsDirOf = (name: string) => path.join(visualsDir, "previs", name);
  // People stay where the previous shot of the same place left them (who came
  // in through the gate is inside in the next shot); a jump in time starts
  // from the scene map again.
  // The place's start positions are the master frame's, after its geometry
  // audit moved anyone who stood in another's line or inside furniture:
  // every shot then starts from what the master frame shows.
  const masterPositions = (set: NonNullable<ReturnType<typeof previsSetOf>>, loc: string) => {
    const ids = castOf(loc);
    const first = scenesAt(loc)[0];
    const placed = placeCast(set, ids, mapOf(loc));
    if (!first) return placed;
    return buildBlockoutShot({
      set,
      scene: { ...first, shotPlan: first.shotPlan ?? buildDefaultShotPlan(first, order.topic) },
      positions: placed,
      people: previsPeople(ids),
      seconds: 1,
      master: true,
    }).end;
  };
  const positionsBefore = (set: NonNullable<ReturnType<typeof previsSetOf>>, loc: string, scene: SceneItem) => {
    let positions = masterPositions(set, loc);
    const ids = castOf(loc);
    for (const prev of order.scenes) {
      if (prev.index >= scene.index) break;
      if (locOf(prev) !== loc) continue;
      if (prev.cutReason === "time_jump") {
        const plan = prev.shotPlan ?? buildDefaultShotPlan(prev, order.topic);
        positions = statedPositions(set, { ...prev, shotPlan: plan }, previsPeople(Array.from(new Set([...ids, prev.characterId, ...(prev.visibleIds ?? [])]))), masterPositions(set, loc));
      }
      positions = buildBlockoutShot({
        set,
        scene: { ...prev, shotPlan: prev.shotPlan ?? buildDefaultShotPlan(prev, order.topic) },
        positions,
        people: previsPeople(Array.from(new Set([...ids, prev.characterId, ...(prev.visibleIds ?? [])]))),
        seconds: Math.max(2, prev.shotSeconds ?? prev.targetSeconds ?? 4),
      }).end;
    }
    if (scene.cutReason === "time_jump") {
      const plan = scene.shotPlan ?? buildDefaultShotPlan(scene, order.topic);
      positions = statedPositions(set, { ...scene, shotPlan: plan }, previsPeople(Array.from(new Set([...ids, scene.characterId, ...(scene.visibleIds ?? [])]))), masterPositions(set, loc));
    }
    return positions;
  };
  const renderPrevis = async (
    name: string,
    loc: string,
    scene: SceneItem,
    opts: { master?: boolean; video?: boolean; seconds: number; preview?: string }
  ): Promise<PrevisAsset | undefined> => {
    if (!previsOn) return undefined;
    const set = previsSetOf(loc);
    if (!set) return undefined;
    const castIds = castOf(loc);
    const ids = Array.from(new Set([...castIds, scene.characterId, ...(scene.visibleIds ?? [])]));
    try {
      const { shot, note, audit } = buildBlockoutShot({
        set,
        scene: { ...scene, shotPlan: scene.shotPlan ?? buildDefaultShotPlan(scene, order.topic) },
        positions: opts.master ? placeCast(set, castIds, mapOf(loc)) : positionsBefore(set, loc, scene),
        people: previsPeople(ids),
        seconds: opts.seconds,
        fps: opts.video ? 24 : 12,
        master: opts.master,
      });
      if (audit.fixed.length) log(`Болванка «${name}»: исправлено до рендера — ${audit.fixed.join("; ")}.`, "info", "qa");
      if (audit.left.length) {
        log(`Болванка «${name}»: не удалось исправить — ${audit.left.map((x) => x.text).join("; ")}.`, "warn", "qa");
        void recordDefect({ orderId: id, stage: "previs", note: audit.left.map((x) => x.text).join("; ") });
      }
      const r = await renderBlockout(shot, previsDirOf(name), { video: opts.video });
      // A copy next to the frames, so the storyboard can show it.
      if (opts.preview) await fs.copyFile(r.firstPng, path.join(visualsDir, opts.preview));
      return { setId: set.id, dir: r.dir, firstPng: r.firstPng, lastPng: r.lastPng, layoutJson: r.layoutJson, ...(r.mp4 ? { mp4: r.mp4 } : {}), sig: r.sig, note };
    } catch (err) {
      log(`Болванка Blender «${name}» не построилась (${err instanceof Error ? err.message.slice(0, 200) : "ошибка"}); кадр рисуется без неё.`, "warn", "qa");
      return undefined;
    }
  };
  // Who is where and how big, and (end frames) the background, against the
  // blockout. A miss turns a passed frame check into a failed one, so the
  // usual redraw and pause follow; nothing is paid for a clip before that.
  const withBlockoutCheck = async (p: {
    ids: string[];
    framePath: string;
    previs: PrevisAsset;
    which: "start" | "end";
    qa: KeyframeQaReport;
    label: string;
    assets?: SceneVisualAssets;
  }): Promise<KeyframeQaReport> => {
    const cast = p.ids.map((cid) => ({ name: cid, look: describeCharacterAppearanceForPrompt(cid).slice(0, 200) }));
    const v = await checkFrameAgainstBlockout({ framePath: p.framePath, previs: p.previs, which: p.which, cast });
    if (v.skipped) {
      log(`${p.label}: расстановка по болванке не сверялась — ${v.skipped}.`, "info", "qa");
      if (p.assets) p.assets.previsCheckSkipped = v.skipped;
      return p.qa;
    }
    if (p.assets) delete p.assets.previsCheckSkipped;
    for (const w of v.warnings) log(`${p.label}: заметка по болванке: ${w}`, "info", "qa");
    let issues = v.issues;
    let fix = v.fixHint;
    if (p.which === "start" && p.assets) p.assets.startPeopleBoxes = v.people;
    if (p.which === "end" && v.ok && p.assets?.startFrame) {
      let startPeople = p.assets.startPeopleBoxes;
      if (!startPeople) {
        // An inherited start frame was never checked: find its people now (free).
        const s0 = await checkFrameAgainstBlockout({ framePath: p.assets.startFrame.localPath, previs: p.previs, which: "start", cast });
        startPeople = s0.people;
      }
      const bg = await checkEndBackground({ startPath: p.assets.startFrame.localPath, endPath: p.framePath, startPeople, endPeople: v.people, previs: p.previs });
      if (bg.skipped) log(`${p.label}: ${bg.skipped}.`, "info", "qa");
      else if (!bg.ok) {
        issues = bg.issues;
        fix = bg.fixHint;
      }
    }
    if (!issues.length) {
      log(`${p.label}: расстановка совпала с болванкой Blender${p.which === "end" ? ", фон не изменился" : ""}.`, "info", "qa");
      return p.qa;
    }
    log(`${p.label}: НЕ совпало с болванкой Blender: ${issues.join("; ")}`, "warn", "qa");
    return {
      ...p.qa,
      passed: false,
      notes: `Не совпало с болванкой Blender: ${issues.join("; ")}. ${p.qa.notes}`,
      fixEn: [fix, p.qa.fixEn].filter(Boolean).join(" "),
    };
  };

  // 0. Portraits of the episode's extras — only those the script uses, as
  // many as it uses. Each is drawn once and then used like a hero's card.
  const usedIds = new Set(order.scenes.flatMap((s) => [s.characterId, ...(s.visibleIds ?? [])]));
  const extras = (order.extras ?? []).map((e) => ({ ...e }));

  // 0a. 3D look: the 3D twins of the approved portraits and place sheets
  // the episode needs (once for all orders).
  if (currentLook() === "3d") await ensureLookAssetsInLook(id, service);
  let extrasChanged = false;
  for (const extra of extras) {
    if (!usedIds.has(extra.id)) continue;
    if (extra.portraitPath && (await fileExists(extra.portraitPath))) continue;
    const dest = path.join(visualsDir, `extra_${extra.id}.png`);
    const { prompt, negativePrompt } = buildExtraPortraitPrompt(extra);
    updateOrder(id, { stageMessage: `Портрет эпизодического персонажа: ${extra.nameRu}`, progressPercent: 69 });
    await service.generateKeyframe({
      kind: "backdrop",
      orderId: id,
      reservationKey: `${id}:extra_${extra.id}`,
      destPath: dest,
      previewUrl: `/api/orders/${id}/visuals/${path.basename(dest)}`,
      inputImages: [{ path: getCharacterImageDiskPath(stylePortraitIdFor(extra.ageYears)), caption: "style_only" }],
      prompt,
      negativePrompt,
      onLog: (m, l = "info") => log(m, l),
      imageModelId: order.imageModel,
    });
    extra.portraitPath = dest;
    extrasChanged = true;
  }
  if (extrasChanged) {
    registerEpisodeExtras(extras);
    updateOrder(id, { extras });
  }

  // 0b. Line-up: everybody of the episode side by side at one scale — the
  // size reference for the master frame of every place.
  const episodeCast = Array.from(usedIds);
  if (episodeCast.length >= 2 && (!bible.lineupAsset?.localPath || !(await fileExists(bible.lineupAsset.localPath)))) {
    const ids = episodeCast.slice(0, imageModelSpec.maxImages);
    const { prompt, negativePrompt } = buildLineupPrompt({
      referenceRoles: ids.map((cid, k) => ({ imageIndex: k + 1, characterId: cid })),
    });
    const dest = path.join(visualsDir, "lineup.png");
    updateOrder(id, { stageMessage: "Лист роста: все герои выпуска в одном масштабе", progressPercent: 69 });
    bible.lineupAsset = await service.generateKeyframe({
      kind: "backdrop",
      orderId: id,
      reservationKey: `${id}:lineup`,
      destPath: dest,
      previewUrl: `/api/orders/${id}/visuals/${path.basename(dest)}`,
      inputImages: ids.map((cid) => ({ path: getCharacterImageDiskPath(cid), caption: cid })),
      prompt,
      negativePrompt,
      onLog: (m, l = "info") => log(m, l),
      imageModelId: order.imageModel,
    });
    saveBible();
  }

  // 1. Every place of the episode, in order of appearance: the empty plate,
  // then the master frame with everybody of that place at their spot and
  // scale (checked, redrawn once, then a pause). Every shot of the place is
  // drawn from it, so nobody vanishes and nobody grows.
  const places = Array.from(new Set([bible.locationId, ...order.scenes.map(locOf)])).filter((loc) => scenesAt(loc).length > 0);
  for (const loc of places) {
    const plates = platesOf(loc);
    const primary = loc === bible.locationId;
    const where = primary ? "" : ` места «${loc}»`;
    // Place ids come from the writers: file names and keys use a safe form.
    const safeLoc = loc.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40) || "place";
    if (!plates.backdropAsset?.localPath || !(await fileExists(plates.backdropAsset.localPath))) {
      const styleRef = await getPeopleFreeStyleReference(scenesAt(loc)[0]?.settingSheet ?? order.scenes[0]?.settingSheet ?? "courtyard");
      const backdropPath = path.join(visualsDir, `backdrop_${safeLoc}_${STYLE_REFERENCE_VERSION}.png`);
      const { prompt, negativePrompt } = buildEpisodeVisualBiblePrompt(plates as EpisodeVisualBible);
      updateOrder(id, { stageMessage: `Рисуем пустую локацию (${loc})`, progressPercent: 70 });
      plates.backdropAsset = await service.generateKeyframe({
        kind: "backdrop",
        orderId: id,
        reservationKey: primary ? `${id}:backdrop_${STYLE_REFERENCE_VERSION}` : `${id}:backdrop_${safeLoc}_${STYLE_REFERENCE_VERSION}`,
        destPath: backdropPath,
        previewUrl: `/api/orders/${id}/visuals/${path.basename(backdropPath)}`,
        inputImages: [{ path: styleRef.path, caption: "style_only" }],
        prompt,
        negativePrompt,
        onLog: (m, l = "info") => log(m, l),
        imageModelId: order.imageModel,
      });
      saveBible();
    }

    const castIds = castOf(loc);
    const map = mapOf(loc);
    if (previsOn) {
      const firstHere = scenesAt(loc)[0];
      const pv = firstHere ? await renderPrevis(`master_${safeLoc}`, loc, firstHere, { master: true, seconds: 1, preview: `master_${safeLoc}_previs.png` }) : undefined;
      if (pv?.sig !== plates.previsMaster?.sig) {
        plates.previsMaster = pv;
        saveBible();
        if (pv) log(`Болванка места «${loc}» (${pv.setId}): ${pv.note}`, "info", "qa");
      }
    }
    if (!plates.masterAsset?.localPath || !(await fileExists(plates.masterAsset.localPath))) {
      const inputImages: Array<{ path: string; caption?: string }> = [
        { path: plates.backdropAsset!.localPath, caption: "empty_room" },
      ];
      let lineupImageIndex: number | undefined;
      if (bible.lineupAsset?.localPath && (await fileExists(bible.lineupAsset.localPath))) {
        inputImages.push({ path: bible.lineupAsset.localPath, caption: "lineup" });
        lineupImageIndex = inputImages.length;
      }
      // The approved sheet of this kind of place: brightness and palette by example.
      const paletteSheet = path.resolve(process.cwd(), paletteSheetFor(scenesAt(loc)[0]?.settingSheet));
      let paletteImageIndex: number | undefined;
      if (imageModelSpec.maxImages - inputImages.length >= 2 && (await fileExists(paletteSheet))) {
        inputImages.push({ path: paletteSheet, caption: "style_palette" });
        paletteImageIndex = inputImages.length;
      }
      const roles: Array<{ imageIndex: number; characterId: string }> = [];
      for (const cid of castIds.slice(0, Math.max(1, imageModelSpec.maxImages - inputImages.length - (plates.previsMaster ? 1 : 0)))) {
        inputImages.push({ path: getCharacterImageDiskPath(cid), caption: cid });
        roles.push({ imageIndex: inputImages.length, characterId: cid });
      }
      let masterBlockoutIndex: number | undefined;
      if (plates.previsMaster && inputImages.length < imageModelSpec.maxImages) {
        inputImages.push({ path: plates.previsMaster.firstPng, caption: "layout_blockout" });
        masterBlockoutIndex = inputImages.length;
      }
      const { prompt, negativePrompt } = buildMasterFramePrompt({
        bible: plates as EpisodeVisualBible,
        map,
        castIds,
        referenceRoles: roles,
        rejectNote: plates.masterRejectNote,
        lineupImageIndex,
        paletteImageIndex,
      });
      const masterPath = path.join(visualsDir, `master_${safeLoc}.png`);
      const r = plates.masterAttempts ? `_r${plates.masterAttempts}` : "";
      updateOrder(id, { stageMessage: `Мастер-кадр${where}: все герои на своих местах`, progressPercent: 71 });
      plates.masterAsset = await service.generateKeyframe({
        kind: "backdrop",
        orderId: id,
        reservationKey: primary ? `${id}:master_frame${r}` : `${id}:master_${safeLoc}${r}`,
        destPath: masterPath,
        previewUrl: `/api/orders/${id}/visuals/${path.basename(masterPath)}`,
        inputImages,
        prompt: masterBlockoutIndex ? `${prompt}\n${blockoutImageLine(masterBlockoutIndex, "master")}` : prompt,
        negativePrompt,
        onLog: (m, l = "info") => log(m, l),
        imageModelId: order.imageModel,
      });
      plates.masterQa = undefined;
      saveBible();
    }
    if (plates.masterAsset && !plates.masterQa) {
      let qa: KeyframeQaReport | undefined;
      try {
        qa = await inspectMasterFrame({
          framePath: plates.masterAsset.localPath,
          map,
          castIds,
          lineupPath: bible.lineupAsset?.localPath,
        });
        // A dull master would make every shot dull: measured, free, redrawn once.
        const tone = await measureImageTone(plates.masterAsset.localPath);
        const gated = applyToneGate(qa, tone, scenesAt(loc)[0]?.shotPlan?.timeOfDay);
        qa = gated ? { ...gated, passed: gated.passed && (qa?.passed ?? true) } : qa;
        if (qa?.passed && plates.previsMaster)
          qa = await withBlockoutCheck({ ids: castIds, framePath: plates.masterAsset.localPath, previs: plates.previsMaster, which: "start", qa, label: `Мастер-кадр${where}` });
      } catch (err) {
        log(`Мастер-кадр${where}: проверка не выполнена (${err instanceof Error ? err.message.slice(0, 160) : "ошибка"}).`, "warn", "qa");
        updateOrder(id, {
          status: "waiting_visual_review",
          visualReviewPending: true,
          visualReviewSceneIndex: 0,
          stageMessage: `Мастер-кадр${where}: проверка не выполнилась (Claude недоступен). Ничего, кроме кадров, не оплачивалось. «Продолжить» — повторить проверку.`,
        });
        return "paused_review";
      }
      if (qa) {
        addOrderThinkingCost(id, qa.costUsd, qa.model);
        log(`Мастер-кадр${where}: проверка ${qa.passed ? "пройдена" : "НЕ пройдена"} (${qa.model}). ${qa.notes}`, qa.passed ? "info" : "warn", "qa");
        if (!qa.passed) void recordDefect({ orderId: id, stage: "master", note: qa.notes });
        plates.masterQa = qa;
        saveBible();
        if (!qa.passed && (plates.masterAttempts ?? 0) < 1) {
          plates.masterAttempts = (plates.masterAttempts ?? 0) + 1;
          plates.masterRejectNote = qa.fixEn || qa.notes;
          const rejected = plates.masterAsset;
          plates.masterAsset = undefined;
          plates.masterQa = undefined;
          saveBible();
          await fs.rename(rejected.localPath, `${rejected.localPath}.rejected_${Date.now()}.png`).catch(() => undefined);
          log(`Мастер-кадр${where} перерисовывается (попытка 2).`, "warn", "qa");
          return generateWaveSpeedVisuals(id, service);
        }
        if (!qa.passed) {
          updateOrder(id, {
            status: "waiting_visual_review",
            visualReviewPending: true,
            visualReviewSceneIndex: Math.max(0, order.scenes.findIndex((s) => locOf(s) === loc)),
            stageMessage: `Мастер-кадр${where} не прошёл проверку и после повтора: ${qa.notes} От него зависят все планы. «Продолжить» — взять его всё равно.`,
          });
          return "paused_review";
        }
      }
    }
  }

  // undefined = no Claude key configured; "unavailable" = the check could not run.
  const runQa = async (
    scene: SceneItem,
    framePath: string,
    label: string,
    which: "start" | "end" = "start"
  ): Promise<KeyframeQaReport | "unavailable" | undefined> => {
    try {
      const refs = Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])]))
        .slice(0, 4)
        .map((cid) => ({ path: getCharacterImageDiskPath(cid), characterId: cid }));
      let qa = await inspectKeyframe({
        keyframePath: framePath,
        referencePaths: refs,
        scene,
        which,
        startFramePath: which === "end" ? scene.visualAssets?.startFrame?.localPath : undefined,
        sceneCastIds: castOf(locOf(scene)),
        masterFramePath: (await masterOf(locOf(scene)))?.localPath,
        setElements: mapOf(locOf(scene))?.keyProps,
        ...(await qaPackRefs(scene, which)),
      }).then(async (r) => applyToneGate(r, await measureImageTone(framePath), scene.shotPlan?.timeOfDay));
      if (qa) addOrderThinkingCost(id, qa.costUsd, qa.model);
      const previs = scene.visualAssets?.previs;
      if (qa?.passed && previs)
        qa = await withBlockoutCheck({
          ids: Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])])),
          framePath,
          previs,
          which,
          qa,
          label,
          assets: scene.visualAssets,
        });
      if (qa) {
        log(`${label}: проверка ${qa.passed ? "пройдена" : "НЕ пройдена"} (${qa.model}). ${qa.notes}`, qa.passed ? "info" : "warn", "qa");
        if (!qa.passed) void recordDefect({ orderId: id, stage: which === "end" ? "end_frame" : "start_frame", note: qa.notes });
      }
      return qa;
    } catch (err) {
      log(`${label}: проверка не выполнена (${err instanceof Error ? err.message.slice(0, 160) : "ошибка"}).`, "warn", "qa");
      return "unavailable";
    }
  };
  const pauseQaUnavailable = (i: number, label: string) => {
    updateOrder(id, {
      status: "waiting_visual_review",
      visualReviewPending: true,
      visualReviewSceneIndex: i,
      stageMessage: `${label}: проверка кадра не выполнилась (Claude недоступен). Анимация не оплачивалась. «Продолжить» — повторить проверку.`,
    });
    return "paused_review" as const;
  };

  const updatedScenes: SceneItem[] = [...order.scenes];
  // Frames are cheap: the storyboard always covers every shot.
  const lastIndex = order.visualReviewPending && !framesOnly
    ? Math.min(order.visualReviewSceneIndex ?? 0, updatedScenes.length - 1)
    : updatedScenes.length - 1;

  for (let i = 0; i <= lastIndex; i++) {
    const scene: SceneItem = { ...updatedScenes[i] };
    scene.shotPlan = buildDefaultShotPlan(scene, order.topic);
    scene.visualAssets = { ...(scene.visualAssets ?? {}) };
    const assets = scene.visualAssets;
    const prev = i > 0 ? updatedScenes[i - 1] : undefined;
    const continuity = decideShotContinuity(prev, scene);
    const prevEnd = prev?.visualAssets?.endFrame;
    assets.continuity = continuity;
    const save = () => {
      updatedScenes[i] = { ...scene, visualAssets: { ...assets } };
      updateOrder(id, { scenes: [...updatedScenes] });
    };
    const label = `План ${i + 1}`;
    const pct = (k: number) => 72 + Math.round(((i + k) / updatedScenes.length) * 10);

    // 1b. Blender blockout of the shot (free): the frames are drawn over it,
    // checked against it, and the director reads its blocking. A model that
    // animates the blockout itself also gets the layout video.
    {
      const pv = await renderPrevis(`scene_${i}`, locOf(scene), scene, {
        video: Boolean(model.needsLayoutVideo),
        seconds: model.needsLayoutVideo ? clipSecondsFor(model, scene.shotSeconds ?? scene.targetSeconds) : Math.max(2, scene.shotSeconds ?? scene.targetSeconds ?? 4),
        preview: `scene_${i}_previs.png`,
      });
      if (pv?.sig !== assets.previs?.sig) {
        assets.previs = pv;
        save();
        if (pv) log(`${label}: болванка Blender (${pv.setId}) — ${pv.note}`, "info", "qa");
      }
    }

    // 2. Start frame
    const startPath = path.join(visualsDir, `scene_${i}_start.png`);
    if (!assets.startFrame?.localPath || !(await fileExists(assets.startFrame.localPath))) {
      if (continuity === "continuous" && prevEnd?.localPath && (await fileExists(prevEnd.localPath))) {
        await fs.copyFile(prevEnd.localPath, startPath);
        assets.startFrame = {
          ...prevEnd,
          kind: "start_frame",
          localPath: startPath,
          previewUrl: `/api/orders/${id}/visuals/${path.basename(startPath)}`,
          operation: `inherit:scene_${i - 1}_end`,
          costNote: "Унаследован от конечного кадра предыдущего плана ($0)",
          createdAt: new Date().toISOString(),
        };
        log(`${label}: начинается с последнего кадра плана ${i} (непрерывное действие, $0).`);
      } else {
        // Every visible hero gets a reference portrait (up to 4, the most a
        // shot may hold, within the image model's input limit, one slot kept
        // for the backdrop or the previous frame). Without one, a person was
        // invented by the model and looked different in every shot.
        const maxRefs = Math.max(1, Math.min(4, resolveWaveSpeedImageModel(order.imageModel).maxImages - 1));
        const charIds = Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])])).slice(0, maxRefs);
        const inputImages: Array<{ path: string; caption?: string }> = [];
        const roles: ReferenceRole[] = [];
        // Each person: the portrait, or the same person from the turnaround
        // when the shot turns them away; then, if a slot is left, the face of
        // the shot's expression from the emotion sheet (2D look only).
        const pushHeroes = async (ids: string[], slots: number) => {
          const refs = await heroReferences({
            ids,
            mainId: scene.characterId,
            slots,
            portraitOf: getCharacterImageDiskPath,
            look: currentLook(),
            expression: scene.shotPlan?.expressionStart,
            stagingText: [scene.shotPlan?.observableAction, scene.shotPlan?.handsAndProps, scene.shotPlan?.motionBeats?.[0], scene.stagingRu].filter(Boolean).join(" "),
            namesOf: (cid) => [getCharacterById(cid).nameRu, getCharacterById(cid).nameUz],
          });
          for (const r of refs) {
            inputImages.push({ path: r.path, caption: r.kind === "portrait" ? r.characterId : `${r.characterId}_${r.kind === "identity" ? "front" : r.view ?? r.emotion}` });
            roles.push({ imageIndex: inputImages.length, characterId: r.characterId, kind: r.kind, view: r.view, emotion: r.emotion });
          }
        };
        let prompt: string;
        let negativePrompt: string;
        // The master frame of the shot's own place (each place has one).
        const plates = platesOf(scene.shotPlan.locationId);
        const master = await masterOf(scene.shotPlan.locationId);
        // After a jump in time the moment before is not this moment.
        const prevSameRoom =
          prev && prevEnd?.localPath && scene.cutReason !== "time_jump" && buildDefaultShotPlan(prev).locationId === scene.shotPlan.locationId && (await fileExists(prevEnd.localPath))
            ? prevEnd
            : undefined;
        if (master) {
          // Same room, same places, same sizes: the master shot, the moment
          // before (state of people and objects), then the visible heroes.
          inputImages.push({ path: master.localPath, caption: "master_shot" });
          if (prevSameRoom) inputImages.push({ path: prevSameRoom.localPath, caption: "previous_moment" });
          const slots = Math.max(1, Math.min(4, imageModelSpec.maxImages - inputImages.length));
          await pushHeroes(charIds.slice(0, slots), Math.min(slots + 1, imageModelSpec.maxImages - inputImages.length));
          ({ prompt, negativePrompt } = buildShotFromMasterPrompt({
            scene,
            bible: plates as EpisodeVisualBible,
            previousRole: prevSameRoom ? (continuity === "reframe" ? "same_moment" : "moment_before") : undefined,
            referenceRoles: roles,
            rejectNote: assets.startRejectNote,
            castIds: castOf(locOf(scene)),
          }));
        } else if (continuity === "reframe" && prevEnd?.localPath && (await fileExists(prevEnd.localPath))) {
          inputImages.push({ path: prevEnd.localPath, caption: "previous_moment" });
          await pushHeroes(charIds, Math.min(charIds.length + 1, imageModelSpec.maxImages - inputImages.length));
          ({ prompt, negativePrompt } = buildContinuityKeyframePrompt({
            scene,
            previous: prev!,
            bible,
            referenceRoles: roles,
            rejectNote: assets.startRejectNote,
          }));
        } else {
          // One slot stays for the backdrop.
          await pushHeroes(charIds, Math.min(charIds.length + 1, imageModelSpec.maxImages - 1));
          inputImages.push({ path: (plates.backdropAsset ?? bible.backdropAsset)!.localPath, caption: "fixed_location_backdrop" });
          ({ prompt, negativePrompt } = buildStartKeyframePrompt({
            scene,
            bible: plates as EpisodeVisualBible,
            hasBackdropImage: true,
            hasStyleSheetImage: false,
            referenceRoles: roles,
            rejectNote: assets.startRejectNote,
          }));
        }
        // The shot's blockout: camera, places, sizes and facing.
        if (assets.previs && inputImages.length < imageModelSpec.maxImages) {
          inputImages.push({ path: assets.previs.firstPng, caption: "layout_blockout" });
          prompt = `${prompt}\n${blockoutImageLine(inputImages.length, "start")}`;
        }
        updateOrder(id, { stageMessage: `${label}: начальный кадр (${continuity === "reframe" ? "новый ракурс того же момента" : "новый план"})`, progressPercent: pct(0.1) });
        assets.startFrame = await service.generateKeyframe({
          kind: "start_frame",
          orderId: id,
          reservationKey: `${id}:scene_${i}_start_frame${assets.startAttempts ? `_r${assets.startAttempts}` : ""}`,
          destPath: startPath,
          previewUrl: `/api/orders/${id}/visuals/${path.basename(startPath)}`,
          inputImages,
          prompt,
          negativePrompt,
          onLog: (m, l = "info") => log(m, l),
          imageModelId: order.imageModel,
        });
      }
      save();
    }
    if (!assets.keyframeQa && assets.startFrame && !assets.startFrame.operation?.startsWith("inherit:")) {
      const qa = await runQa(scene, assets.startFrame.localPath, `${label}, начальный кадр`);
      if (qa === "unavailable") return pauseQaUnavailable(i, label);
      assets.keyframeQa = qa;
      save();
      if (assets.keyframeQa && !assets.keyframeQa.passed && (assets.startAttempts ?? 0) < 1) {
        // One automatic redraw with a new seed ($0.02), then pause for the owner.
        assets.startAttempts = (assets.startAttempts ?? 0) + 1;
        assets.startRejectNote = assets.keyframeQa.fixEn || assets.keyframeQa.notes;
        log(`${label}: начальный кадр перерисовывается (попытка ${assets.startAttempts + 1}).`, "warn", "qa");
        const prevFrame = assets.startFrame;
        assets.startFrame = undefined;
        assets.keyframeQa = undefined;
        save();
        await fs.rm(prevFrame.localPath, { force: true });
        i -= 1;
        continue;
      }
      if (assets.keyframeQa && !assets.keyframeQa.passed) {
        updateOrder(id, {
          status: "waiting_visual_review",
          visualReviewPending: true,
          visualReviewSceneIndex: i,
          stageMessage: `${label}: начальный кадр не прошёл проверку: ${assets.keyframeQa.notes} Анимация не оплачивалась. «Продолжить» — использовать кадр всё равно.`,
          progressPercent: pct(0.2),
        });
        return "paused_review";
      }
    }

    // 3. End frame (edited from the start frame) — only where the plan needs
    // a pose or a prop state at the end; elsewhere the model moves freely.
    if (model.supportsLastImage && needsEndFrame(scene)) {
      const endPath = path.join(visualsDir, `scene_${i}_end.png`);
      if (!assets.endFrame?.localPath || !(await fileExists(assets.endFrame.localPath))) {
        // The face of the last moment from the emotion sheet (2D, when the model takes a third image).
        const endFace =
          currentLook() === "2d" && imageModelSpec.maxImages >= 3 && scene.shotPlan.expressionEnd
            ? emotionFor(scene.shotPlan.expressionEnd)
            : undefined;
        const endFacePath = endFace ? await packCrop(scene.characterId, "emotion", endFace) : undefined;
        const { prompt, negativePrompt } = buildEndKeyframePrompt({
          scene,
          bible: platesOf(scene.shotPlan.locationId) as EpisodeVisualBible,
          hasIdentityReference: true,
          endFace: endFacePath ? endFace : undefined,
          rejectNote: assets.endRejectNote,
        });
        const endImages: Array<{ path: string; caption?: string }> = [
          { path: assets.startFrame!.localPath, caption: "start_frame" },
          { path: getCharacterImageDiskPath(scene.characterId), caption: scene.characterId },
          ...(endFacePath ? [{ path: endFacePath, caption: `${scene.characterId}_${endFace}` }] : []),
        ];
        let endPrompt = prompt;
        // Where everybody is at the end of the shot, from the blockout.
        if (assets.previs && endImages.length < imageModelSpec.maxImages) {
          endImages.push({ path: assets.previs.lastPng, caption: "layout_blockout_end" });
          endPrompt = `${prompt}\n${blockoutImageLine(endImages.length, "end")}`;
        }
        updateOrder(id, { stageMessage: `${label}: конечный кадр действия`, progressPercent: pct(0.4) });
        assets.endFrame = await service.generateKeyframe({
          kind: "end_frame",
          orderId: id,
          reservationKey: `${id}:scene_${i}_end_frame${assets.endAttempts ? `_r${assets.endAttempts}` : ""}`,
          destPath: endPath,
          previewUrl: `/api/orders/${id}/visuals/${path.basename(endPath)}`,
          inputImages: endImages,
          prompt: endPrompt,
          negativePrompt,
          onLog: (m, l = "info") => log(m, l),
          imageModelId: order.imageModel,
        });
        save();
      }
      if (!assets.endFrameQa && assets.endFrame) {
        const qa = await runQa(scene, assets.endFrame.localPath, `${label}, конечный кадр`, "end");
        if (qa === "unavailable") return pauseQaUnavailable(i, label);
        assets.endFrameQa = qa;
        save();
        if (assets.endFrameQa && !assets.endFrameQa.passed && (assets.endAttempts ?? 0) < 1) {
          assets.endAttempts = (assets.endAttempts ?? 0) + 1;
          assets.endRejectNote = assets.endFrameQa.fixEn || assets.endFrameQa.notes;
          log(`${label}: конечный кадр перерисовывается (попытка ${assets.endAttempts + 1}).`, "warn", "qa");
          const prevFrame = assets.endFrame;
          assets.endFrame = undefined;
          assets.endFrameQa = undefined;
          save();
          await fs.rm(prevFrame.localPath, { force: true });
          i -= 1;
          continue;
        }
        if (assets.endFrameQa && !assets.endFrameQa.passed) {
          updateOrder(id, {
            status: "waiting_visual_review",
            visualReviewPending: true,
            visualReviewSceneIndex: i,
            stageMessage: `${label}: конечный кадр не прошёл проверку: ${assets.endFrameQa.notes} Анимация не оплачивалась. «Продолжить» — использовать кадр всё равно.`,
            progressPercent: pct(0.5),
          });
          return "paused_review";
        }
      }
    }

    // 4a. The animation director (Claude) writes the motion task from the
    // drawn frames — already for the storyboard, so the owner sees it there.
    const onScreenSec = scene.shotSeconds ?? scene.targetSeconds;
    const clipSeconds = clipSecondsFor(model, onScreenSec);
    if (assets.startFrame && (!assets.motionPrompt || (assets.clipRejectNote && assets.motionPrompt.rejectNote !== assets.clipRejectNote))) {
      updateOrder(id, { stageMessage: `${label}: режиссёр анимации пишет задание`, progressPercent: pct(0.6) });
      try {
        const d = await directMotion({
          scene,
          startFramePath: assets.startFrame.localPath,
          endFramePath: assets.endFrame?.localPath,
          clipSeconds,
          onScreenSeconds: onScreenSec,
          rejectNote: assets.clipRejectNote,
          blockingNote: assets.previs?.note,
        });
        if (d) {
          addOrderThinkingCost(id, d.costUsd, d.model);
          assets.motionPrompt = {
            text: d.prompt,
            model: d.model,
            createdAt: d.createdAt,
            ...(d.warnings.length ? { warnings: d.warnings } : {}),
            ...(assets.clipRejectNote ? { rejectNote: assets.clipRejectNote } : {}),
          };
          log(`${label}: задание режиссёра анимации (${d.model}): ${d.prompt}`, "info", "qa");
          if (d.warnings.length) log(`${label}: замечания к заданию: ${d.warnings.join("; ")}`, "warn", "qa");
          save();
        }
      } catch (err) {
        log(`${label}: режиссёр анимации не сработал (${err instanceof Error ? err.message.slice(0, 160) : "ошибка"}); задание по шаблону студии.`, "warn", "qa");
      }
    }

    // 4. Clips — only once the storyboard is approved. An action or speech
    // shot gets several takes; Claude keeps the best one and its best part.
    if (framesOnly) continue;
    const wholeClip = Boolean(assets.endFrame);
    // The clip is current when it is one of this model's takes (or, for older
    // orders, its record names this model) and is still on disk.
    const clipOfModel =
      assets.clip?.model === model.id ||
      Boolean(assets.clipTakes?.some((t) => t.videoModel === model.id && t.clip.localPath === assets.clip?.localPath));
    const clipValid = Boolean(assets.clip?.localPath && clipOfModel && (await fileExists(assets.clip.localPath)));
    if (!clipValid) {
      const mode = model.supportsLastImage && assets.endFrame ? "wan_first_last" : "wan_fast";
      // Reference images for models that take them: the master shot of the
      // room first (places and sizes), then every visible hero's portrait.
      const clipRefs: string[] = [];
      const clipRefPaths: string[] = [];
      if (model.maxReferenceImages) {
        const clipMaster = await masterOf(scene.shotPlan.locationId);
        if (clipMaster) {
          clipRefs.push("master");
          clipRefPaths.push(clipMaster.localPath);
        }
        for (const cid of Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])]))) {
          if (clipRefs.length >= model.maxReferenceImages) break;
          clipRefs.push(cid);
          clipRefPaths.push(getCharacterImageDiskPath(cid));
        }
        // Spare slots: the main hero from the turnaround (3/4, then side), so
        // the face and outfit hold when he or she turns during the clip.
        if (currentLook() === "2d") {
          for (const view of ["three_quarter", "side"] as const) {
            if (clipRefs.length >= model.maxReferenceImages) break;
            const crop = await packCrop(scene.characterId, "view", view);
            if (!crop) break;
            clipRefs.push(`${scene.characterId}@${view}`);
            clipRefPaths.push(crop);
          }
        }
      }
      // A continuous shot starts from the real frame where the part of the
      // previous clip that went on screen ends, not from a drawn guess.
      let startFramePath = assets.startFrame!.localPath;
      const prevClip = prev?.visualAssets?.clip;
      if (continuity === "continuous" && prevClip?.localPath && (await fileExists(prevClip.localPath))) {
        const prevSeg = prev?.visualAssets?.clipSegment;
        const tag = `real:${path.basename(prevClip.localPath)}@${prevSeg?.endSec ?? "end"}`;
        const realPath = path.join(visualsDir, `scene_${i}_start_real.png`);
        if (assets.realStartFrame?.operation !== tag || !(await fileExists(realPath))) {
          const prevDur = (await probeMedia(prevClip.localPath)).durationSec;
          const at = Math.max(0.05, Math.min(prevDur, prevSeg?.endSec ?? prevDur));
          // The last frame shown: decode the last 0.4 s before the cut and
          // keep overwriting one picture (a seek to the very end finds none).
          const from = Math.max(0, at - 0.4);
          await fs.rm(realPath, { force: true });
          await execFileAsync("ffmpeg", [
            "-y", "-v", "error", "-ss", from.toFixed(3), "-i", prevClip.localPath, "-t", (at - from).toFixed(3), "-update", "1", realPath,
          ]).catch(() => undefined);
        }
        if (assets.realStartFrame?.operation !== tag && (await fileExists(realPath))) {
          const info = await probeMedia(realPath);
          assets.realStartFrame = {
            kind: "start_frame",
            localPath: realPath,
            previewUrl: `/api/orders/${id}/visuals/${path.basename(realPath)}`,
            sha256: info.sha256,
            width: info.width,
            height: info.height,
            model: prevClip.model,
            operation: tag,
            costNote: "Настоящий кадр предыдущего клипа ($0)",
            source: prevClip.source,
            createdAt: new Date().toISOString(),
          };
          log(`${label}: начинается с настоящего последнего кадра плана ${i}, показанного на экране.`);
          save();
        }
        if (assets.realStartFrame?.operation === tag && (await fileExists(realPath))) startFramePath = realPath;
        else log(`${label}: настоящий кадр плана ${i} не извлечён; начало — кадр раскадровки.`, "warn");
      }
      const template = buildWanMotionPrompt({
        scene,
        mode,
        rejectNote: assets.clipRejectNote,
        references: clipRefs,
      });
      const prompt = assets.motionPrompt?.text
        ? composeDirectedPrompt({ motion: assets.motionPrompt.text, hasEndFrame: mode === "wan_first_last", references: clipRefs })
        : template.prompt;
      // Lips from the real line (PRUNA_VOICE_REF=on) when people speak on camera.
      const voiceAudioPath =
        voiceReferenceEnabled() && model.supportsVoiceAudio && speaksOnCamera(scene)
          ? await writeVoiceReference(path.join(path.dirname(visualsDir), `voice_ru_${i}.wav`), clipSeconds, path.join(visualsDir, `scene_${i}_voice_ref.wav`))
          : undefined;
      const gen = assets.clipGeneration ?? 0;
      const nTakes = takesFor(scene, order);
      let takes: ClipTake[] = (assets.clipTakes ?? []).filter((t) => t.videoModel === model.id);
      for (let k = 1; k <= nTakes; k++) {
        const have = takes.find((t) => t.take === k);
        if (have && (await fileExists(have.clip.localPath))) continue;
        const suffix = `${gen ? `_g${gen}` : ""}${k > 1 ? `_t${k}` : ""}`;
        const takePath = path.join(visualsDir, `scene_${i}_${model.id.replace(/[^a-z0-9]+/gi, "_")}${suffix}.mp4`);
        updateOrder(id, {
          stageMessage: `${label}: анимация${nTakes > 1 ? `, дубль ${k} из ${nTakes}` : ""} (${model.label})`,
          progressPercent: pct(0.7),
        });
        // One take that WaveSpeed failed is a missing take, not the end of the
        // episode: the shot goes on with the others (hard simulation: one
        // failed clip stopped the whole order, and «Продолжить» hit it again).
        // Its reservation stays, so it is never paid twice.
        // With a single take (draft quality) a failed generation would leave
        // the shot empty and stop the episode, so it gets one more attempt
        // under its own reservation. WaveSpeed does not charge a failed task.
        let clip: Awaited<ReturnType<typeof service.generateMotionClip>> | undefined;
        for (let attempt = 0; !clip && attempt < (nTakes === 1 ? 2 : 1); attempt++) {
        const tryPath = attempt ? takePath.replace(/\.mp4$/, `_r${attempt}.mp4`) : takePath;
        try {
          clip = await service.generateMotionClip({
          mode,
          orderId: id,
          reservationKey: `${id}:scene_${i}_clip:${model.id}${suffix}${attempt ? `_r${attempt}` : ""}`,
          destPath: tryPath,
          previewUrl: `/api/orders/${id}/visuals/${path.basename(tryPath)}`,
          startFramePath,
          endFramePath: assets.endFrame?.localPath,
          prompt,
          negativePrompt: template.negativePrompt,
          durationSeconds: clipSeconds,
          referenceImagePaths: clipRefPaths,
          voiceAudioPath,
          layoutVideoPath: assets.previs?.mp4,
          videoModelId: model.id,
          cameraFixed: /locked|static|fixed|неподвиж/i.test(scene.shotPlan?.cameraMotion ?? ""),
          withAudio: false,
          onLog: (m, l = "info") => log(m, l),
        });
        } catch (err) {
          if (!(err instanceof WaveSpeedError && err.kind === "failed")) throw err;
          if (nTakes === 1 && attempt === 0) {
            log(`${label}: клип не получился у WaveSpeed (${err.message}); одна повторная попытка.`, "warn");
            continue;
          }
          if (nTakes === 1) throw err;
          log(`${label}: дубль ${k} не получился у WaveSpeed (${err.message}); выбираем из остальных.`, "warn");
        }
        }
        if (!clip) continue;
        takes = [...takes.filter((t) => t.take !== k), { take: k, videoModel: model.id, clip }].sort((a, b) => a.take - b.take);
        assets.clipTakes = takes;
        scene.visualMode = mode;
        save();
      }
      assets.clip = undefined;
      assets.clipQa = undefined;
      assets.clipSegment = undefined;
    }

    // 5. Choice: Claude looks at a dense frame sequence of every take.
    if (!clipValid || !assets.clipQa) {
      const takes: ClipTake[] = assets.clipTakes?.some((t) => t.videoModel === model.id)
        ? assets.clipTakes.filter((t) => t.videoModel === model.id)
        : assets.clip
          ? [{ take: 1, videoModel: model.id, clip: assets.clip }]
          : [];
      if (!takes.length) throw new Error(`${label}: нет ни одного клипа для выбора.`);
      const durOf = async (t: ClipTake) => t.clip.durationSec ?? (await probeMedia(t.clip.localPath)).durationSec;
      // Free meter of every take (server/mediaMeter.ts): a frozen picture, a
      // cut inside the clip, black frames. Claude sees a few stills and can
      // miss these; a take with one is never used.
      const meterDefects = new Map<number, string[]>();
      const meterMotion = new Map<number, { note: string; smooth: boolean }>();
      for (const t of takes) {
        try {
          const m = await measureVideo(t.clip.localPath);
          meterMotion.set(t.take, { note: motionNote(m), smooth: measuredSmooth(m) });
          const d = clipDefects(m);
          if (d.length) {
            meterDefects.set(t.take, d);
            log(`${label}: дубль ${t.take} — замер: ${d.join("; ")}.`, "warn", "qa");
          }
          for (const n of clipNotes(m)) log(`${label}: дубль ${t.take} — замер: ${n}.`, "info", "qa");
        } catch (err) {
          log(`${label}: замер дубля ${t.take} не выполнен (${err instanceof Error ? err.message.slice(0, 120) : "ошибка"}).`, "info", "qa");
        }
      }
      updateOrder(id, { stageMessage: `${label}: Claude выбирает лучший дубль`, progressPercent: pct(0.85) });
      let judged: Awaited<ReturnType<typeof judgeTakes>>;
      try {
        const takeFrames = [];
        for (const t of takes) {
          const durationSec = await durOf(t);
          const frames = await extractClipFrames({
            clipPath: t.clip.localPath,
            outDir: path.join(visualsDir, `qa_clip_${i}_g${assets.clipGeneration ?? 0}_t${t.take}`),
            count: Math.max(8, Math.min(12, Math.round(durationSec * 2))),
          });
          if (frames.length < 3) throw new Error(`дубль ${t.take}: не удалось взять кадры`);
          const mm = meterMotion.get(t.take);
          takeFrames.push({ take: t.take, durationSec, frames, ...(mm?.note ? { meterNote: mm.note, meterSmooth: mm.smooth } : {}) });
        }
        judged = await judgeTakes({ scene, takes: takeFrames, onScreenSeconds: onScreenSec, wholeClip, look: currentLook() });
      } catch (err) {
        log(`${label}: выбор дубля не выполнен (${err instanceof Error ? err.message.slice(0, 160) : "ошибка"}).`, "warn", "qa");
        updateOrder(id, {
          status: "waiting_visual_review",
          visualReviewPending: true,
          visualReviewSceneIndex: i,
          stageMessage: `${label}: выбор лучшего дубля не выполнился (Claude недоступен). Клипы сохранены. «Продолжить» — повторить выбор.`,
        });
        return "paused_review";
      }
      if (!judged) {
        // No Claude key (tests, simulation): the first take the meter passed, from its start.
        const first = takes.find((t) => !meterDefects.has(t.take)) ?? takes[0];
        if (meterDefects.has(first.take)) void recordDefect({ orderId: id, stage: "clip_meter", note: meterDefects.get(first.take)!.join("; ") });
        const dur = await durOf(first);
        assets.clip = first.clip;
        assets.clipSegment = wholeClip ? { startSec: 0, endSec: Number(dur.toFixed(2)) } : clampSegment(0, onScreenSec, dur);
        save();
      } else {
        const j = judged;
        // The meter overrules the judge: a measured defect makes a take unusable.
        if (meterDefects.size) {
          j.verdicts = j.verdicts.map((v) =>
            meterDefects.has(v.take) ? { ...v, usable: false, defects: [v.defects, ...meterDefects.get(v.take)!].filter(Boolean).join("; ") } : v
          );
          if (meterDefects.has(j.bestTake)) {
            const alt = j.verdicts.filter((v) => v.usable).sort((a, b) => b.score - a.score)[0];
            if (alt) {
              const dur = await durOf(takes.find((t) => t.take === alt.take)!);
              j.bestTake = alt.take;
              j.segment = wholeClip ? { startSec: 0, endSec: Number(dur.toFixed(2)) } : clampSegment(0, onScreenSec, dur);
            } else {
              const d = meterDefects.get(j.bestTake)!;
              j.report = { ...j.report, passed: false, notes: `Замер: ${d.join("; ")}. ${j.report.notes}`.trim(), fixEn: [clipDefectFixEn(d), j.report.fixEn].filter(Boolean).join(" ") };
            }
          }
        }
        addOrderThinkingCost(id, j.report.costUsd, j.report.model);
        assets.clipTakes = takes.map((t) => {
          const v = j.verdicts.find((x) => x.take === t.take);
          return v ? { ...t, usable: v.usable, score: v.score, ...(v.defects ? { defects: v.defects } : {}), checks: v.checks } : t;
        });
        const best = takes.find((t) => t.take === j.bestTake) ?? takes[0];
        assets.clip = best.clip;
        assets.clipSegment = j.segment;
        assets.clipQa = j.report;
        const usableCount = j.verdicts.filter((v) => v.usable).length;
        log(
          `${label}: годных дублей ${usableCount} из ${takes.length}; в монтаж — дубль ${best.take}, ${j.segment.startSec.toFixed(1)}–${j.segment.endSec.toFixed(1)} с (${j.report.model}). ${j.report.notes}`,
          j.report.passed ? "info" : "warn",
          "qa"
        );
        if (!j.report.passed) void recordDefect({ orderId: id, stage: "clip", note: j.report.notes });
        save();
        // A redo costs about what this take cost. With less money left under
        // the limit the redo cannot run: keep the take and ask the owner
        // instead of throwing it away (live: the only take of plan 8 was
        // moved to the rejected files, the redo was refused, the order failed).
        const takeCostUsd = takeCostFromNote(best.clip.costNote);
        const leftUsd = await budgetLeftUsd();
        // Paid redos only with STUDIO_AUTO_RETAKES=on (owner, 2026-12-14): one take, the owner reshoots by hand.
        const redoAffordable = autoRetakesOn() && canAffordRedo(takeCostUsd, leftUsd);
        if (!j.report.passed && takes.length === 1 && !autoRetakesOn()) log(`${label}: клип с замечанием сохранён; автоматическая переделка выключена — переснимите сцену вручную, если нужно.`, "warn", "qa");
        if (!j.report.passed && takes.length === 1 && (assets.clipAttempts ?? 0) < 1 && autoRetakesOn() && !redoAffordable) {
          log(`${label}: переделка не запускается — остаток лимита WaveSpeed $${Math.max(0, leftUsd ?? 0).toFixed(2)} меньше цены клипа $${takeCostUsd.toFixed(2)}; дубль сохранён.`, "warn", "qa");
        }
        if (!j.report.passed && takes.length === 1 && (assets.clipAttempts ?? 0) < 1 && redoAffordable) {
          // A single take: one automatic redo, as before.
          assets.clipAttempts = (assets.clipAttempts ?? 0) + 1;
          assets.clipGeneration = (assets.clipGeneration ?? 0) + 1;
          assets.clipRejectNote = j.report.fixEn || j.report.notes;
          log(`${label}: клип переделывается (попытка ${assets.clipAttempts + 1}): ${j.report.notes}`, "warn", "qa");
          for (const t of takes) await fs.rename(t.clip.localPath, `${t.clip.localPath}.rejected_${Date.now()}.mp4`).catch(() => undefined);
          assets.clip = undefined;
          assets.clipQa = undefined;
          assets.clipSegment = undefined;
          assets.clipTakes = undefined;
          save();
          i -= 1;
          continue;
        }
        if (!j.report.passed) {
          updateOrder(id, {
            status: "waiting_visual_review",
            visualReviewPending: true,
            visualReviewSceneIndex: i,
            stageMessage: `${label}: ${takes.length > 1 ? `ни один из ${takes.length} дублей не прошёл проверку` : "клип не прошёл проверку и после повтора"}: ${j.report.notes} «Продолжить» — взять дубль ${best.take} всё равно; или перерисуйте кадры плана.`,
            progressPercent: pct(0.9),
          });
          return "paused_review";
        }
      }
    }
  }

  if (framesOnly) return storyboardGate(id, service, bible);

  if (order.visualReviewPending) {
    updateOrder(id, {
      status: "waiting_visual_review",
      stageMessage: `Клип плана ${lastIndex + 1} сохранён. Проверьте его и нажмите «Продолжить»; остальные платные планы не запускались.`,
      progressPercent: 79,
    });
    return "paused_review";
  }
  return "ready";
}

/** What a paid take cost, from its ledger note («резерв $0.155000»); 0 when unknown. */
export function takeCostFromNote(note: string | undefined): number {
  return Number(note?.match(/\$([0-9.]+)/)?.[1] ?? 0);
}

/** A redo of a take runs only when the money left under the limit covers its price. */
export function canAffordRedo(takeCostUsd: number, leftUsd: number | undefined): boolean {
  return leftUsd === undefined || leftUsd + 1e-6 >= takeCostUsd;
}

/**
 * Which frames the storyboard check sends back: the start of a shot with a
 * broken junction or a problem inside it (its end frame follows), or the end
 * frame when the start continues the previous shot as is. At most four
 * shots, so one bad check cannot spend much.
 */
export function storyboardRedrawTargets(
  report: StoryboardReport,
  scenes: SceneItem[]
): Array<{ index: number; which: "start" | "end"; note: string }> {
  const byIndex = new Map<number, { which: "start" | "end"; notes: string[] }>();
  const add = (index: number, which: "start" | "end", note: string) => {
    if (index < 0 || index >= scenes.length) return;
    const cur = byIndex.get(index);
    if (cur) {
      if (which === "start") cur.which = "start";
      if (note) cur.notes.push(note);
    } else byIndex.set(index, { which, notes: note ? [note] : [] });
  };
  const inherited = (i: number) => Boolean(scenes[i]?.visualAssets?.startFrame?.operation?.startsWith("inherit:"));
  for (const j of report.junctions) {
    // An inherited start IS the previous end frame: that junction cannot break.
    if (!j.ok && j.blocking !== false && !inherited(j.shot - 1)) add(j.shot - 1, "start", j.problem);
  }
  for (const s of report.shots) {
    if (!s.ok && s.blocking !== false) add(s.shot - 1, inherited(s.shot - 1) ? "end" : "start", s.problem);
  }
  return Array.from(byIndex.entries())
    .sort((a, b) => a[0] - b[0])
    .slice(0, 4)
    .map(([index, v]) => ({ index, which: v.which, note: v.notes.join(" ") }));
}

/**
 * Clears a frame of a shot so the next run draws it again (new reservation
 * key, the reason goes into the prompt). A new start also clears the end
 * frame; a new end frame also clears every following shot that continued
 * from it frame-for-frame. Clips derived from them are dropped.
 */
async function resetShotFrames(
  scenes: SceneItem[],
  index: number,
  which: "start" | "end",
  note?: string
): Promise<SceneItem[]> {
  const next = [...scenes];
  const archive = async (p?: string) => {
    if (p && (await fileExists(p))) await fs.rename(p, `${p}.rejected_${Date.now()}.png`).catch(() => undefined);
  };
  let i = index;
  let mode: "start" | "end" = which;
  while (i < next.length) {
    const assets = { ...(next[i].visualAssets ?? {}) };
    if (mode === "start") {
      await archive(assets.startFrame?.localPath);
      assets.startRejectNote = note || assets.keyframeQa?.fixEn || assets.keyframeQa?.notes || assets.startRejectNote;
      assets.startFrame = undefined;
      assets.keyframeQa = undefined;
      assets.startAttempts = (assets.startAttempts ?? 0) + 1;
    } else {
      assets.endRejectNote = note || assets.endFrameQa?.fixEn || assets.endFrameQa?.notes || assets.endRejectNote;
    }
    // The end frame is drawn from the start: it goes too, under a new
    // reservation key — the ledger returns the earlier task's picture for a
    // key it has seen, which was drawn from the rejected start.
    await archive(assets.endFrame?.localPath);
    assets.endFrame = undefined;
    assets.endFrameQa = undefined;
    assets.endAttempts = (assets.endAttempts ?? 0) + 1;
    if (assets.clip?.localPath) await fs.rename(assets.clip.localPath, `${assets.clip.localPath}.rejected_${Date.now()}.mp4`).catch(() => undefined);
    for (const t of assets.clipTakes ?? []) {
      if (t.clip.localPath !== assets.clip?.localPath) await fs.rename(t.clip.localPath, `${t.clip.localPath}.rejected_${Date.now()}.mp4`).catch(() => undefined);
    }
    // A new clip gets a new reservation key, or the ledger would return the old one.
    assets.clip = undefined;
    assets.clipTakes = undefined;
    assets.clipSegment = undefined;
    assets.realStartFrame = undefined;
    // The director wrote for the old frames.
    assets.motionPrompt = undefined;
    assets.clipQa = undefined;
    assets.clipAttempts = 0;
    assets.clipRejectNote = undefined;
    assets.clipGeneration = (assets.clipGeneration ?? 0) + 1;
    next[i] = { ...next[i], visualAssets: assets };
    const following = next[i + 1]?.visualAssets?.startFrame?.operation;
    if (following !== `inherit:scene_${i}_end`) break;
    // The next shot started from the end frame that is being redrawn.
    i += 1;
    mode = "start";
    note = undefined;
  }
  return next;
}

/**
 * After every frame is drawn: Claude looks at the storyboard as one sequence;
 * on problems the named shots are redrawn once automatically and checked
 * again; then the owner approves the storyboard before any clip is paid.
 */
async function storyboardGate(
  id: string,
  service: WaveSpeedVisualService,
  bible: EpisodeVisualBible
): Promise<"paused_review" | "paused_storyboard"> {
  const latest = ordersMap.get(id)!;
  const log = (message: string, level: "info" | "warn" = "info") =>
    appendVisualLog(id, { level, category: "qa", source: "wavespeed", message });
  if (!latest.storyboardReview) {
    updateOrder(id, { stageMessage: "Раскадровка: Claude смотрит все кадры подряд, как зритель", progressPercent: 80 });
    let report: StoryboardReport | undefined;
    try {
      report = await inspectStoryboard({
        scenes: latest.scenes,
        coreMessage: latest.coreMessage || latest.topic,
        masterFramePath: bible.masterAsset?.localPath,
        lineupPath: bible.lineupAsset?.localPath,
        map: latest.sceneMap,
        places: (latest.sceneMaps?.length ? latest.sceneMaps : latest.sceneMap ? [latest.sceneMap] : []).map((m) => {
          const id = m.locationId ?? bible.locationId;
          const plates = bible.locations?.[id] ?? (id === bible.locationId ? bible : undefined);
          return { locationId: id, map: m, masterFramePath: plates?.masterAsset?.localPath };
        }),
      });
    } catch (err) {
      log(`Раскадровка: проверка не выполнена (${err instanceof Error ? err.message.slice(0, 160) : "ошибка"}).`, "warn");
      updateOrder(id, {
        status: "waiting_visual_review",
        visualReviewPending: true,
        visualReviewSceneIndex: latest.scenes.length - 1,
        stageMessage: "Раскадровка: проверка не выполнилась (Claude недоступен). Анимация не оплачивалась. «Продолжить» — повторить проверку.",
      });
      return "paused_review";
    }
    if (report) {
      addOrderThinkingCost(id, report.costUsd, report.model);
      log(`Раскадровка: ${report.passed ? "замечаний нет" : "есть замечания"} (${report.model}). ${report.notes}`, report.passed ? "info" : "warn");
      for (const j of report.junctions) if (!j.ok) void recordDefect({ orderId: id, stage: "storyboard", note: `стык: ${j.problem}` });
      for (const sh of report.shots) if (!sh.ok) void recordDefect({ orderId: id, stage: "storyboard", note: sh.problem });
      if (!report.storyReadable && report.storyNotes) void recordDefect({ orderId: id, stage: "storyboard", note: `история не читается: ${report.storyNotes}` });
      if (!report.passed && (latest.storyboardAttempts ?? 0) < 1) {
        const targets = storyboardRedrawTargets(report, latest.scenes);
        if (targets.length) {
          let scenes = latest.scenes;
          for (const t of targets) scenes = await resetShotFrames(scenes, t.index, t.which, t.note);
          updateOrder(id, {
            scenes,
            storyboardAttempts: (latest.storyboardAttempts ?? 0) + 1,
            storyboardAutoRedrawn: targets.map((t) => ({ shot: t.index + 1, reason: t.note })),
            storyboardReview: undefined,
          });
          log(`Раскадровка: автоматически перерисовываются планы ${targets.map((t) => t.index + 1).join(", ")}.`, "warn");
          return generateWaveSpeedVisuals(id, service) as Promise<"paused_review" | "paused_storyboard">;
        }
      }
      updateOrder(id, { storyboardReview: report });
    }
  }
  const r = ordersMap.get(id)!.storyboardReview;
  const issues = r ? r.junctions.filter((j) => !j.ok).length + r.shots.filter((s) => !s.ok).length : 0;
  updateOrder(id, {
    status: "storyboard_ready",
    visualReviewPending: false,
    progressPercent: 80,
    stageMessage: !r
      ? "Раскадровка готова (проверка Claude не настроена). Посмотрите все кадры и утвердите — после этого оплачивается анимация."
      : r.passed
        ? "Раскадровка готова и проверена. Посмотрите все кадры и утвердите — после этого оплачивается анимация."
        : `Раскадровка готова, у проверки замечаний: ${issues}${r.storyReadable ? "" : ", история не читается"}. Перерисуйте отмеченные кадры или утвердите как есть.`,
  });
  return "paused_storyboard";
}

/**
 * Checks that failed and were let through anyway (the owner pressed
 * «Продолжить» or approved the storyboard with remarks). They go into the
 * final report, so nobody mistakes an accepted defect for a passed check.
 */
export function collectQaOverrides(order: VideoOrder): string[] {
  const out: string[] = [];
  const m = order.episodeVisualBible?.masterQa;
  if (m && !m.passed) out.push(`Мастер-кадр принят несмотря на проверку: ${m.notes}`);
  order.scenes.forEach((s, i) => {
    const a = s.visualAssets;
    if (a?.keyframeQa && !a.keyframeQa.passed) out.push(`План ${i + 1}: начальный кадр принят несмотря на проверку: ${a.keyframeQa.notes}`);
    if (a?.endFrameQa && !a.endFrameQa.passed) out.push(`План ${i + 1}: конечный кадр принят несмотря на проверку: ${a.endFrameQa.notes}`);
    if (a?.clipQa && !a.clipQa.passed) out.push(`План ${i + 1}: клип принят несмотря на проверку: ${a.clipQa.notes}`);
  });
  const r = order.storyboardReview;
  if (order.storyboardApproved && r && !r.passed) {
    for (const j of r.junctions) if (!j.ok) out.push(`Стык перед планом ${j.shot} утверждён с замечанием: ${j.problem}`);
    for (const s of r.shots) if (!s.ok) out.push(`План ${s.shot} утверждён с замечанием раскадровки: ${s.problem}`);
    if (!r.storyReadable) out.push(`Раскадровка утверждена, хотя история по ней не читалась: ${r.storyNotes}`);
  }
  return out;
}

async function handleQuotaPause(
  id: string,
  stepName: string,
  err: GradioSpaceError
): Promise<"paused_quota"> {
  const hasToken = Boolean(getConfiguredHfToken());
  const acct = await inspectHfAccount().catch(() => null);
  const resetInfo = err.resetAt
    ? ` до ${new Date(err.resetAt).toLocaleString("ru-RU", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}`
    : "";

  const stageMessage =
    !hasToken || (acct?.configured && acct.valid === false)
      ? `Ожидает квоты ZeroGPU: требуется действующий HF_TOKEN в Settings > Secrets (шаг: ${stepName})`
      : acct?.isPro
        ? `Ожидает квоты ZeroGPU (подписка HF PRO${acct.username ? ` @${acct.username}` : ""})${resetInfo} (шаг: ${stepName})`
        : `Ожидает квоты ZeroGPU (${acct?.username ? `@${acct.username}` : "бесплатная квота"})${resetInfo} (шаг: ${stepName})`;

  appendVisualLog(id, {
    level: "warn",
    category: "quota",
    source: "live_space",
    message: `${stageMessage}. Ответ HF: ${err.message}`,
  });

  const current = ordersMap.get(id);
  const gpuCostNote = await getHfQuotaCostNote();

  updateOrder(id, {
    status: "waiting_quota",
    stageMessage,
    quotaResetAt: err.resetAt,
    quotaPauseStep: stepName,
    quotaErrorMessage: err.message,
    errorMessage: undefined,
    cost: current
      ? {
          ...current.cost,
          gpuCostNote,
        }
      : undefined,
  });

  if (err.resetAt) {
    scheduleQuotaResume(id, err.resetAt);
  }

  return "paused_quota";
}

/** The order store's side of a hybrid run: state, voice, money and the services. */
function hybridCtx(id: string, spaceService: VisualGenerationService): HybridCtx {
  const order = ordersMap.get(id)!;
  const wavespeed = (order.visualProvider ?? "gradio") === "wavespeed";
  const log = (message: string, level: "info" | "warn" = "warn") => appendVisualLog(id, { level, category: "qa", source: "wavespeed", message });
  return {
    get: () => ordersMap.get(id)!,
    update: (patch) => void updateOrder(id, patch),
    log,
    orderDir: getOrderDir(id),
    visualsDir: getOrderVisualsDir(id),
    visual: wavespeed ? defaultWaveSpeedVisualService : (spaceService as unknown as HybridCtx["visual"]),
    addThinking: (usage, model) => {
      const cur = ordersMap.get(id)!;
      updateOrder(id, { cost: withThinkingCost(cur.cost, usage, model) });
    },
    voice: async (scene, outPath) => {
      const res = await writeVoiceOrSilence({ text: scene.ruNarration, speakerId: scene.speakerRuId, language: "ru", targetSeconds: scene.targetSeconds, outPath });
      const words = await wordTimesOf(outPath, scene.ruNarration).catch(() => [] as WordTime[]);
      const dur = await getAudioDuration(outPath).catch(() => 0);
      const fit = words.length && dur > 0 && wordTimesIssues(words, dur).length === 0 ? words : undefined;
      const cur = ordersMap.get(id)!;
      const usd = (res.chars / 1_000_000) * azureTtsUsdPerMChars();
      updateOrder(id, { cost: withThinkingCost(cur.cost, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, usd }, res.engines[0]) });
      return { words: fit, chars: res.chars, engines: res.engines };
    },
    durationOf: async (file) => (/\.wav$/i.test(file) ? getAudioDuration(file) : (await probeMedia(file)).durationSec),
    padAudio: async (inPath, outPath, seconds) => {
      await execFileAsync("ffmpeg", ["-y", "-v", "error", "-i", inPath, "-af", `aresample=24000,apad=whole_dur=${seconds}`, "-t", String(seconds), outPath]);
    },
    styleRef: async (scene) => (await getPeopleFreeStyleReference(scene ? hybridStyleSheet(scene) : "courtyard")).path,
    screenClip: async (file) => clipDefects(await measureVideo(file)),
    music: wavespeed && process.env.WAVESPEED_MUSIC !== "off"
      ? async (sceneDurations) => (await generateEpisodeMusic({ id, orderDir: getOrderDir(id), order: ordersMap.get(id)!, sceneDurations }))?.path
      : undefined,
    checkImageRoom: wavespeed
      ? async (needed) => {
          const room = await imageCallRoom(id);
          const short = callsShortfall({ needCalls: needed, doneByOrder: room.done, leftCalls: room.left });
          if (short) throw Error(`Нужно ещё ${short.needCalls} кадров, а лимит WAVESPEED_MAX_QWEN_CALLS позволяет ${short.leftCalls}. Кадры не заказывались; поднимите лимит и продолжите.`);
        }
      : undefined,
    syncCost: () => syncWaveSpeedCost(id),
    probe: async (file) => probeMedia(file),
    ensureSounds: wavespeed && process.env.WAVESPEED_SOUND !== "off"
      ? async (ambience, sfx) => {
          const missing: string[] = [];
          for (const tag of ambience) {
            await ensureAmbienceInLibrary(id, tag).catch(() => undefined);
            if (!(await resolveSoundFile(`ambience_${tag}`))) missing.push(`ambience_${tag}`);
          }
          return [...missing, ...(await ensureSfxTags(id, sfx))];
        }
      : async (ambience, sfx) => {
          const out: string[] = [];
          for (const t of ambience) if (!(await resolveSoundFile(`ambience_${t}`))) out.push(`ambience_${t}`);
          for (const t of sfx) if (!(await resolveSoundFile(t))) out.push(t);
          return out;
        },
  };
}

/**
 * Owner's edit at checkpoint 1 of a hybrid order: the RU line and/or the
 * start frame's description of one scene. Free; the issues are counted again.
 */
/**
 * Live check of the owner's unsaved edits at checkpoint 1: the same studio
 * checks as approval, run on the draft. Free, nothing is saved.
 */
export async function checkHybridDraft(id: string, patches: Array<HybridScenePatch & { index: number }>): Promise<ReturnType<typeof hybridCheckpointVerdict> & { ownerEdits: number }> {
  await initOrderStore();
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (current.productionFormat !== "hybrid") throw new Error("Это не гибридный заказ");
  const scenes = [...current.scenes];
  let drafted = 0;
  for (const p of patches) {
    if (!Number.isInteger(p.index) || !scenes[p.index]?.hybrid) continue;
    if (hybridPatchChanges(scenes[p.index], p)) drafted++;
    scenes[p.index] = applyHybridPatch(scenes[p.index], p);
  }
  const ownerEdits = (current.hybridMeta?.ownerEdits ?? 0) + drafted;
  return { ...hybridCheckpointVerdict(hybridIssues(scenes, current.hybridMeta), ownerEdits), ownerEdits };
}

export async function editHybridScene(id: string, index: number, patch: HybridScenePatch): Promise<VideoOrder> {
  await initOrderStore();
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (current.productionFormat !== "hybrid") throw new Error("Это не гибридный заказ");
  const atStoryboard = current.status === "storyboard_ready";
  if (current.status !== "script_ready" && !atStoryboard) throw new Error("Сцены правятся до утверждения сценария или на раскадровке");
  if (atStoryboard && activeRuns.has(id)) throw new Error("Заказ сейчас обрабатывается");
  if (atStoryboard && (typeof patch.visualPromptEn === "string" || typeof patch.motionPromptEn === "string" || typeof patch.badgeText === "string"))
    throw new Error("На раскадровке меняется только реплика; кадр — перерисовкой с пометкой");
  const scenes = [...current.scenes];
  const s = scenes[index];
  if (!s?.hybrid) throw new Error("Нет такой сцены");
  const changed = hybridPatchChanges(s, patch);
  scenes[index] = applyHybridPatch(s, patch);
  const issues = hybridIssues(scenes, current.hybridMeta);
  const est = hybridEstimate(scenes, current.imageModel);
  if (atStoryboard) {
    // A shorter line is voiced again (Azure, cents); frames stay, no clip is paid yet.
    const blocking = hybridBlockingIssues(issues);
    if (blocking.length) throw Error(blocking.join(" "));
    updateOrder(id, { scenes, hookRu: scenes[0].ruNarration, status: "queued", stageMessage: `Переозвучиваем сцену №${index + 1}` });
    void runOrderFromCheckpoint(id);
    return ordersMap.get(id)!;
  }
  return updateOrder(id, {
    scenes, hookRu: scenes[0].ruNarration,
    hybridMeta: current.hybridMeta && changed ? { ...current.hybridMeta, ownerEdits: (current.hybridMeta.ownerEdits ?? 0) + 1 } : current.hybridMeta,
    errorMessage: hybridBlockingIssues(issues).join(" ") || undefined,
    costEstimate: current.costEstimate && { ...current.costEstimate, baseUsd: est.totalUsd, withReserveUsd: Number((est.totalUsd * 1.15).toFixed(2)) },
  })!;
}

/** Owner redraws start frames of a hybrid storyboard (one image job each), with their notes. */
export async function redrawHybridFrames(id: string, items: Array<{ sceneIndex: number; note?: string }>): Promise<VideoOrder> {
  await initOrderStore();
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (activeRuns.has(id)) throw new Error("Заказ сейчас обрабатывается");
  if (current.productionFormat !== "hybrid") throw new Error("Это не гибридный заказ");
  if (current.status !== "storyboard_ready" && current.status !== "failed") throw new Error("Кадры перерисовываются на раскадровке");
  const scenes = [...current.scenes];
  for (const it of items) {
    const s = scenes[it.sceneIndex];
    if (!s?.hybrid) throw new Error("Нет такой сцены");
    scenes[it.sceneIndex] = { ...s, hybrid: { ...s.hybrid, redraws: (s.hybrid.redraws ?? 0) + 1, redrawNote: it.note?.trim().slice(0, 600) || s.hybrid.redrawNote } };
  }
  updateOrder(id, { scenes, status: "queued", stageMessage: "Перерисовываем выбранные кадры", errorMessage: undefined });
  void runOrderFromCheckpoint(id);
  return ordersMap.get(id)!;
}

/**
 * «Переснять сцену №X»: one new clip for that scene (one paid job at the
 * route's price), then only RU.mp4 is rebuilt; every other clip is kept.
 */
export async function reshootHybridScene(id: string, index: number): Promise<VideoOrder> {
  await initOrderStore();
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (activeRuns.has(id)) throw new Error("Заказ сейчас обрабатывается");
  if (current.productionFormat !== "hybrid") throw new Error("Это не гибридный заказ");
  if (current.status !== "completed" && current.status !== "failed") throw new Error("Переснять сцену можно после сборки ролика");
  const scenes = [...current.scenes];
  const s = scenes[index];
  if (!s?.hybrid || !s.visualAssets?.startFrame) throw new Error("Нет такой сцены или у неё нет кадра");
  scenes[index] = { ...s, hybrid: { ...s.hybrid, reshoots: (s.hybrid.reshoots ?? 0) + 1, clipWarnings: undefined }, visualAssets: { ...s.visualAssets, clip: undefined } };
  updateOrder(id, { scenes, status: "queued", stageMessage: `Переснимаем сцену №${index + 1}; остальные клипы сохраняются`, errorMessage: undefined });
  void runOrderFromCheckpoint(id);
  return ordersMap.get(id)!;
}

export async function runOrderFromCheckpoint(
  id: string,
  spaceService: VisualGenerationService = defaultSpaceVisualService
): Promise<void> {
  return withLook(ordersMap.get(id)?.look, () => runOrderFromCheckpointInLook(id, spaceService));
}

async function runOrderFromCheckpointInLook(
  id: string,
  spaceService: VisualGenerationService
): Promise<void> {
  if (activeRuns.has(id)) {
    pendingReruns.set(id, spaceService);
    return;
  }
  activeRuns.add(id);

  const startTime = Date.now();
  const orderDir = getOrderDir(id);
  await fs.mkdir(orderDir, { recursive: true });

  try {
    const initial = ordersMap.get(id);
    if (!initial) return;
    const visualProvider = initial.visualProvider ?? "gradio";

    // 1. Fact check
    // A fact check that could not search (no money or access at the time) is
    // done again on resume, not kept as the order's facts.
    const factsMissing = initial.verifiedFacts.length === 0 || initial.verifiedFacts.every((f) => /^НЕ ПРОВЕРЕНО: поиск недоступен \((на счёте|нет доступа)/.test(f));
    if (factsMissing && !factCheckOn()) {
      // Fact desk off (owner): the writer works from the owner's theses, nothing is searched or paid.
      updateOrder(id, { verifiedFacts: thesesAsNotes(initial.theses, initial.coreMessage), sources: [] });
    } else if (factsMissing) {
      updateOrder(id, {
        status: "fact_checking",
        stageMessage: "Проверяем факты по Узбекистану и подбираем источники",
        progressPercent: 18,
      });

      const factRes = await factCheckTopic(initial.topic, initial.theses, initial.coreMessage);
      const afterFacts = ordersMap.get(id)!;
      updateOrder(id, {
        verifiedFacts: factRes.facts,
        sources: factRes.sources,
        cost: withThinkingCost(afterFacts.cost, factRes.usage, factRes.model),
      });
    }

    // Hybrid RU (owner, 2026-12-14): its own short pipeline, see hybridPipeline.ts.
    if (ordersMap.get(id)!.productionFormat === "hybrid") {
      await runHybridOrder(hybridCtx(id, spaceService));
      return;
    }

    // 2a. Story pitches: the owner chooses a story; nothing else needs them.
    let current = ordersMap.get(id)!;
    const brief = {
      topic: current.topic,
      theses: current.theses,
      coreMessage: current.coreMessage,
      facts: current.verifiedFacts,
      durationMode: current.durationMode,
      audience: current.audience,
      editorialMode: current.editorialMode,
      viewerGoal: current.viewerGoal,
      clipRange: clipRangeOf(current),
      extrasNamespace: id,
    };
    if (current.scenes.length === 0 && current.pitchFirst && current.chosenPitchIndex === undefined) {
      if (!current.storyPitches?.length) {
        updateOrder(id, {
          status: "scripting",
          stageMessage: "Команда сценаристов придумывает сюжеты, критик отбирает и улучшает лучшие",
          progressPercent: 28,
        });
        const res = await generatePitches(brief, {
          ownerNote: current.pitchRequestNote,
          previousTitles: current.previousPitchTitles,
        });
        const afterPitches = ordersMap.get(id)!;
        updateOrder(id, {
          storyPitches: res.pitches,
          cost: withThinkingCost(afterPitches.cost, res.usage, res.model),
        });
      }
      updateOrder(id, {
        status: "concepts_ready",
        stageMessage: "Сюжеты готовы. Выберите один — сценарий, его проверка, озвучка и раскадровка соберутся сами.",
        progressPercent: 32,
      });
      return;
    }

    if (current.productionFormat === "illustrated" && current.scenes.length === 0) {
      updateOrder(id, { status: "scripting", stageMessage: "Пишем дикторский текст и монтажный план", progressPercent: 36 });
      const { board, spent } = await writeCheckedBoard(current, undefined, writeEditorialBoard, (round, n) =>
        updateOrder(id, { stageMessage: `Сценарист исправляет замечания проверок: ${n}, круг ${round} из ${EDITORIAL_FIX_ROUNDS}` }));
      saveEditorialBoard(id, board, undefined, spent);
    }

    // 2. Script
    current = ordersMap.get(id)!;
    if (current.scenes.length === 0) {
      updateOrder(id, {
        status: "scripting",
        stageMessage: current.storyPitches?.length
          ? "Сценарист пишет сценарий выбранного сюжета, критик проверяет его до трёх кругов"
          : "Комната сценаристов: три замысла, сценарий по лучшему, проверка критиком",
        progressPercent: 36,
      });

      const chosenPitch =
        current.chosenPitchIndex !== undefined ? current.storyPitches?.[current.chosenPitchIndex] : undefined;
      const scriptRes = await generateScriptAndCast(brief, { pitch: chosenPitch, ownerNote: current.pitchChoiceNote });

      const afterScript = ordersMap.get(id)!;
      updateOrder(id, {
        titleRu: scriptRes.titleRu,
        titleUz: scriptRes.titleUz,
        hookRu: scriptRes.hookRu,
        hookUz: scriptRes.hookUz,
        openingOptions: scriptRes.openingOptions,
        selectedCharacterIds: scriptRes.selectedCharacterIds,
        scenes: scriptRes.scenes,
        storyConcepts: scriptRes.storyConcepts,
        chosenConceptIndex: scriptRes.chosenConceptIndex,
        conceptChoiceReason: scriptRes.conceptChoiceReason,
        scriptCritique: scriptRes.scriptCritique,
        scriptModel: scriptRes.scriptModel,
        ambience: scriptRes.ambience,
        sceneMap: scriptRes.sceneMap,
        sceneMaps: scriptRes.sceneMaps,
        extras: scriptRes.extras,
        scriptConverged: scriptRes.converged,
        cost: withThinkingCost(afterScript.cost, scriptRes.usage, scriptRes.scriptModel),
      });
    }

    // 2b. Script-first: the owner reads and corrects the script before
    // voice, keyframes or clips are produced. Nothing paid has run yet.
    const gateOrder = ordersMap.get(id)!;
    const gate = scriptGate(gateOrder);
    const unconverged = gate === "owner_unconverged";
    if (gate !== "auto" && gate !== "approved") {
      if (gateOrder.productionFormat === "illustrated") {
        if (gateOrder.status !== "script_ready") updateOrder(id, { status: "script_ready", progressPercent: 45 });
        return;
      }
      updateOrder(id, {
        status: "script_ready",
        stageMessage: unconverged
          ? "Сценаристы и критик не закрыли все замечания за три круга — остались пункты ниже. Поправьте словами или нажмите «Создать видео». До этого деньги не тратятся."
          : "Сценарий готов. Прочитайте его, при необходимости поправьте и нажмите «Создать видео». До этого деньги не тратятся.",
        progressPercent: 45,
        costEstimate: estimateOrderCost(gateOrder),
      });
      return;
    }
    if (!gateOrder.scriptApproved) {
      updateOrder(id, { scriptApproved: true, costEstimate: estimateOrderCost(gateOrder) });
    }

    // 3. Voicing (reusing any already-written WAV files on disk)
    current = ordersMap.get(id)!;
    updateOrder(id, {
      status: "voicing",
      stageMessage: current.visualOnly
        ? "Готовим немую звуковую дорожку визуального пилота"
        : "Озвучиваем сцены голосами Маши, Мадины и актёров студии",
      progressPercent: 52,
    });

    const ruWavPaths: string[] = [];
    const uzWavPaths: string[] = [];
    const sharedDurations: number[] = [];
    let ttsCharsRu = 0;
    let ttsCharsUz = 0;
    const scenesCopy = [...current.scenes];
    const voices = {
      ru: episodeVoicesFor(scenesCopy, "ru", current.episodeVoices?.ru),
      uz: episodeVoicesFor(scenesCopy, "uz", current.episodeVoices?.uz),
    };
    updateOrder(id, { episodeVoices: voices });
    const speechEngines = new Set<string>();

    for (let i = 0; i < scenesCopy.length; i++) {
      const scene = { ...scenesCopy[i] };
      const ruPath = voiceFile(orderDir, scene, "ru", i);
      const uzPath = voiceFile(orderDir, scene, "uz", i);

      if (!(await fileExists(ruPath))) {
        updateOrder(id, {
          stageMessage: `Озвучка RU сцены ${i + 1} из ${scenesCopy.length} (${scene.characterNameRu})`,
          progressPercent: 52 + Math.round(((i + 0.3) / scenesCopy.length) * 14),
        });
        ttsCharsRu += await voiceScene(scene, "ru", ruPath, voices.ru, speechEngines);
        if (scene.editorialPanel) await tightenSpeechPauses(ruPath);
        if (scene.ruNarration.trim()) await new Promise((r) => setTimeout(r, 400));
      }

      if (!(await fileExists(uzPath))) {
        updateOrder(id, {
          stageMessage: `Озвучка UZ сцены ${i + 1} из ${scenesCopy.length} (${scene.characterNameUz})`,
          progressPercent: 52 + Math.round(((i + 0.7) / scenesCopy.length) * 14),
        });
        ttsCharsUz += await voiceScene(scene, "uz", uzPath, voices.uz, speechEngines);
        if (scene.editorialPanel) await tightenSpeechPauses(uzPath);
        if (scene.uzNarration.trim()) await new Promise((r) => setTimeout(r, 400));
      }

      const [ruDur, uzDur] = await Promise.all([
        getAudioDuration(ruPath),
        getAudioDuration(uzPath),
      ]);

      let sharedDur = computeSharedShotDuration({
        ruSeconds: ruDur,
        uzSeconds: uzDur,
        targetSeconds: scene.targetSeconds,
        ruHasSpeech: Boolean(scene.ruNarration.trim()),
        uzHasSpeech: Boolean(scene.uzNarration.trim()),
        minSeconds: slotMinSeconds(current, scene),
      });
      // A shot that ends on a drawn end frame takes the whole clip (whole
      // seconds), so the motion arrives at it on screen. Any other shot stays
      // short: the judge puts the best part of the clip on screen.
      const videoModelSpec = resolveWaveSpeedVideoModel(current.videoModel);
      if ((current.visualProvider ?? "gradio") === "wavespeed" && !scene.editorialPanel && videoModelSpec.durationRange && needsEndFrame(scene)) {
        sharedDur = clipSecondsFor(videoModelSpec, sharedDur);
      }
      scene.shotSeconds = sharedDur;
      scene.actualRuSeconds = Number(ruDur.toFixed(2));
      scene.actualUzSeconds = Number(uzDur.toFixed(2));
      await attachWordTimes(scene, ruPath, uzPath);
      scenesCopy[i] = scene;

      ruWavPaths.push(ruPath);
      uzWavPaths.push(uzPath);
      sharedDurations.push(sharedDur);
    }

    const afterVoice = ordersMap.get(id)!;
    updateOrder(id, {
      scenes: scenesCopy,
      cost: {
        ...afterVoice.cost,
        ttsCharactersRu: afterVoice.cost.ttsCharactersRu + ttsCharsRu,
        ttsCharactersUz: afterVoice.cost.ttsCharactersUz + ttsCharsUz,
        // The engines that really voiced the lines, not an assumed one.
        modelsUsed: Array.from(new Set([...afterVoice.cost.modelsUsed, ...speechEngines])),
      },
    });

    // Each language's own cut (illustrated): the same drawings, but every shot
    // lasts as long as that language's line, so both hear 100–150 ms pauses.
    const langDurations: Record<"ru" | "uz", number[]> = { ru: sharedDurations, uz: sharedDurations };
    if (current.productionFormat === "illustrated") {
      // Shot length follows the speech: 100–150 ms between lines, one dramatic pause.
      const voiced = scenesCopy.map(s => ({ ru: s.actualRuSeconds ?? 0, uz: s.actualUzSeconds ?? 0 }));
      const tight = editorialShotSeconds(scenesCopy, voiced);
      tight.forEach((d, k) => { sharedDurations[k] = d; scenesCopy[k] = { ...scenesCopy[k], shotSeconds: d }; });
      langDurations.ru = editorialShotSeconds(scenesCopy, voiced, "ru");
      langDurations.uz = editorialShotSeconds(scenesCopy, voiced, "uz");
      updateOrder(id, { scenes: [...scenesCopy] });
      const over = scenesCopy.filter((s, k) => {
        const single = s.editorialPanel?.cut === "hold" || s.editorialPanel?.cut === "motion";
        const pause = scenesCopy[k + 1]?.editorialPanel?.pauseBefore ? DRAMATIC_PAUSE_SEC : 0;
        return (s.shotSeconds ?? 0) - pause > (single ? 3.7 : 6.7);
      });
      const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
      const total = Math.min(sum(langDurations.ru), sum(langDurations.uz));
      const longest = Math.max(sum(langDurations.ru), sum(langDurations.uz));
      // Lines that stretch a view: the studio sends them back to the writer
      // itself (once), then voices again; unchanged lines come from the cache.
      if (over.length && longest <= EPISODE_MAX_SEC + 1 && total >= EPISODE_MIN_SEC && (current.voicePaceFixes ?? 0) < VOICE_PACE_FIX_ROUNDS) {
        const instruction = voicePaceInstruction(over);
        updateOrder(id, { status: "scripting", progressPercent: 46, voicePaceFixes: (current.voicePaceFixes ?? 0) + 1,
          stageMessage: `Голос растянул планы ${over.map(s => s.index + 1).join(", ")}: сценарист сокращает реплики` });
        const { board, spent } = await writeCheckedBoard(ordersMap.get(id)!, { scenes: scenesCopy, instruction });
        saveEditorialBoard(id, board, instruction, spent);
        if (ordersMap.get(id)!.scriptConverged) {
          updateOrder(id, { scriptApproved: true, status: "queued", progressPercent: 50, errorMessage: undefined,
            stageMessage: "Студия сократила реплики по голосу: озвучиваем заново" });
          pendingReruns.set(id, spaceService);
        } else {
          updateOrder(id, { scriptApproved: false, stageMessage: "Сократите реплики, которые растянули монтаж: правка студии не прошла проверки." });
        }
        return;
      }
      if (over.length || longest > EPISODE_MAX_SEC + 1 || total < EPISODE_MIN_SEC) {
        const where = over.length ? ` Планы, где голос держит картинку дольше 3 с на ракурс: ${over.map(s => s.index + 1).join(", ")}.` : "";
        const why = total < EPISODE_MIN_SEC ? ` Это короче ${EPISODE_MIN_SEC} с: добавьте мысль или расчёт.` : longest > EPISODE_MAX_SEC + 1 ? ` Это длиннее ${EPISODE_MAX_SEC} с: сократите.` : "";
        updateOrder(id, { status: "script_ready", scriptApproved: false, progressPercent: 45,
          stageMessage: over.length ? "Сократите реплики, которые растянули монтаж." : "Длина выпуска по голосу вне 45–115 с.",
          errorMessage: `По готовым голосам выпуск занимает ${sum(langDurations.ru).toFixed(1)} с по-русски и ${sum(langDurations.uz).toFixed(1)} с по-узбекски.${why}${where} Иллюстрации ещё не заказаны.` });
        return;
      }
    }
    // 4. Visual Generation
    // Before any paid picture or clip: is there money to finish the episode?
    if (visualProvider === "wavespeed") {
      const est = estimateOrderCost(ordersMap.get(id)!);
      const short = budgetShortfall({
        estimateUsd: current.productionFormat === "illustrated" ? paidIllustrations(current.scenes) * illustrationPriceUsd(current.imageModel) + editorialInsertCost(current) : est.baseUsd,
        spentByOrderUsd: (await getWaveSpeedOrderCostMicros(id)) / 1_000_000,
        leftUsd: await budgetLeftUsd(),
      });
      if (short) {
        const need = short.needUsd.toFixed(2);
        const left = short.leftUsd.toFixed(2);
        updateOrder(id, {
          status: "failed",
          costEstimate: est,
          stageMessage: "Не хватает бюджета WaveSpeed на весь ролик: оплата не начиналась",
          errorMessage: `Чтобы закончить ролик, нужно около ${need} USD, а в лимите WAVESPEED_BUDGET_USD осталось ${left} USD. Поднимите лимит и нажмите «Продолжить сборку»: уже сделанное не оплачивается заново.`,
        });
        return;
      }
    }
    // The job cap, like the money: all pictures fit, or none is bought.
    if (visualProvider === "wavespeed" && current.productionFormat === "illustrated") {
      const room = await imageCallRoom(id);
      const shortCalls = callsShortfall({ needCalls: paidIllustrations(current.scenes), doneByOrder: room.done, leftCalls: room.left });
      if (shortCalls) {
        updateOrder(id, {
          status: "failed",
          stageMessage: "Не хватает лимита заданий WaveSpeed на все иллюстрации: новые не заказывались",
          errorMessage: `Нужно ещё ${shortCalls.needCalls} иллюстраций, а лимит WAVESPEED_MAX_QWEN_CALLS позволяет ${shortCalls.leftCalls}. Поднимите лимит и нажмите «Продолжить сборку»: готовые иллюстрации не оплачиваются заново.`,
        });
        return;
      }
    }
    const visualStatus = await generateOrderVisuals(id, current, spaceService);
    if (visualStatus === "paused_quota" || visualStatus === "paused_review" || visualStatus === "paused_storyboard") {
      return;
    }

    // 5. Render 1080x1920 RU + UZ MP4
    const readyOrder = ordersMap.get(id)!;
    if (visualProvider === "wavespeed" && readyOrder.productionFormat !== "illustrated") {
      for (let i = 0; i < readyOrder.scenes.length; i++) {
        const clip = readyOrder.scenes[i].visualAssets?.clip;
        if (
          !clip ||
          clip.source !== "wavespeed" ||
          !isWaveSpeedVideoModel(clip.model) ||
          !(await fileExists(clip.localPath))
        ) {
          throw new Error(
            `Финальный монтаж остановлен: у плана ${i + 1} нет сохранённого клипа WaveSpeed.`
          );
        }
      }
    }
    updateOrder(id, {
      status: "rendering",
      stageMessage:
        "Собираем общий видеоряд 1080×1920 и две языковые версии MP4 (RU + UZ)",
      progressPercent: 84,
    });

    // Picture first: foley is generated from the edited picture itself.
    const perLanguage = readyOrder.productionFormat === "illustrated";
    /** The scenes as one language hears them: the other language's word times do not move this cut. */
    const heardIn = (lang: "ru" | "uz") => perLanguage
      ? readyOrder.scenes.map((s) => ({ ...s, ...(lang === "ru" ? { uzWords: undefined } : { ruWords: undefined }) }))
      : readyOrder.scenes;
    const sharedVisual = await renderSharedVisualTrack({
      orderDir,
      scenes: heardIn("ru"),
      sceneDurations: langDurations.ru,
      ...(perLanguage ? { tag: "ru" } : {}),
    });
    const uzVisual = perLanguage
      ? await renderSharedVisualTrack({ orderDir, scenes: heardIn("uz"), sceneDurations: langDurations.uz, tag: "uz" })
      : sharedVisual;

    let foleyPath: string | undefined;
    let pictureSfxPath: string | undefined;
    let music: { path: string; brief: MusicBrief; model: string } | undefined;
    if (readyOrder.productionFormat !== "illustrated" && visualProvider === "wavespeed" && process.env.WAVESPEED_SOUND !== "off") {
      // Effects from the edited picture: the model sees each action and puts
      // its sound there, so nothing depends on planned seconds. Voices are
      // removed before the track reaches the mix.
      if (pictureSfxEnabled()) {
        updateOrder(id, { stageMessage: "Звук: шумы по готовому видеоряду", progressPercent: 85 });
        pictureSfxPath = await generateEpisodeSfx({
          id,
          orderDir,
          visualPath: sharedVisual.visualPath,
          scenes: readyOrder.scenes,
          // Every place of the episode, not only the first one.
          locationDescription:
            // One description per place, in order (shots of one place word it differently: «kitchen; then kitchen»).
            Array.from(
              readyOrder.scenes
                .reduce((m, s) => {
                  const id = s.shotPlan?.locationId ?? "";
                  if (s.shotPlan?.locationDescription && !m.has(id)) m.set(id, s.shotPlan.locationDescription);
                  return m;
                }, new Map<string, string>())
                .values()
            ).join("; then ") ||
            (readyOrder.episodeVisualBible?.locationDescription ?? ""),
          sceneDurations: sharedDurations,
        });
      }
      if (process.env.WAVESPEED_MUSIC !== "off") {
        updateOrder(id, { stageMessage: "Звук: фоновая музыка под монтаж", progressPercent: 86 });
        music = await generateEpisodeMusic({ id, orderDir, order: readyOrder, sceneDurations: sharedDurations });
      }
      try {
        updateOrder(id, { stageMessage: "Звук: фон локации", progressPercent: 86 });
        // MMAudio (sound from the picture) invents speech whenever a mouth
        // moves on screen: in «Первая пиала» it laid babble louder than the
        // dialogue. Off unless explicitly enabled for scenes without faces.
        if (process.env.WAVESPEED_FOLEY === "on") {
          foleyPath = await generateEpisodeFoley({
            id,
            orderDir,
            visualPath: sharedVisual.visualPath,
            scenes: readyOrder.scenes,
            locationDescription: readyOrder.episodeVisualBible?.locationDescription ?? "",
            totalSec: sharedDurations.reduce((acc, d) => acc + d, 0),
          });
        }
        for (const tag of new Set(ambienceByShotOf(readyOrder))) await ensureAmbienceInLibrary(id, tag);
        // Library sounds at planned seconds only when the picture gave none.
        if (!pictureSfxPath) await ensureSfxInLibrary(id, readyOrder.scenes);
      } catch (err) {
        appendVisualLog(id, {
          level: "warn",
          category: "sound",
          source: "wavespeed",
          message: `Звук WaveSpeed не получен: ${err instanceof Error ? err.message.slice(0, 200) : "ошибка"}. Выпуск собирается без него.`,
        });
      }
    }

    // Illustrated edit: no effects from the picture, but the narration needs a bed (ACE-Step ≈ $0.02).
    if (readyOrder.productionFormat === "illustrated" && visualProvider === "wavespeed" && process.env.WAVESPEED_SOUND !== "off" && process.env.WAVESPEED_MUSIC !== "off") {
      try {
        updateOrder(id, { stageMessage: "Звук: фоновая музыка под монтаж", progressPercent: 86 });
        music = await generateEpisodeMusic({ id, orderDir, order: readyOrder, sceneDurations: sharedDurations });
      } catch (err) {
        appendVisualLog(id, { level: "warn", category: "sound", source: "wavespeed",
          message: `Музыка не получена: ${err instanceof Error ? err.message.slice(0, 200) : "ошибка"}. Выпуск собирается без неё.` });
      }
    }

    const bedParams = {
      orderDir,
      scenes: heardIn("ru"),
      sceneDurations: langDurations.ru,
      ambience: readyOrder.ambience,
      ambienceByShot: ambienceByShotOf(readyOrder),
      foleyPath,
      sfxPath: pictureSfxPath,
      musicPath: music?.path,
    };
    // A second bed for the Uzbek cut: the same sounds, in the Uzbek pauses.
    const uzBedParams = perLanguage ? { ...bedParams, scenes: heardIn("uz"), sceneDurations: langDurations.uz, outName: "sound_bed_uz.wav" } : undefined;
    const uzBed = uzBedParams ? await renderSoundBed(uzBedParams).catch(() => undefined) : undefined;
    const soundBed = await renderSoundBed(bedParams).catch((err) => {
      appendVisualLog(id, {
        level: "warn",
        category: "sound",
        source: "animatic",
        message: `Шумовой слой не собран: ${err instanceof Error ? err.message.slice(0, 160) : "ошибка"}`,
      });
      return { path: undefined, usedTags: [] as string[], missingTags: [] as string[], cueCount: 0, cues: [] as Array<{ tag: string; scene: number; atSec: number }> };
    });
    if (soundBed.usedTags.length > 0 || soundBed.missingTags.length > 0) {
      appendVisualLog(id, {
        level: soundBed.missingTags.length > 0 ? "warn" : "info",
        category: "sound",
        source: "animatic",
        message: `Звук: использованы [${soundBed.usedTags.join(", ") || "—"}]; нет в sound/library: [${soundBed.missingTags.join(", ") || "—"}].`,
      });
    }
    // Gaps in the sound are part of the report, not only of a log line.
    const soundWarnings: string[] = [];
    if (soundBed.missingTags.length > 0) {
      soundWarnings.push(`Звук: не прозвучали ${soundBed.missingTags.join(", ")} — их нет в библиотеке.`);
    }
    // An explainer's bed is music (voice → effects → music); a room tone is not expected there.
    if (readyOrder.productionFormat !== "illustrated" && ambienceByShotOf(readyOrder).some((t) => t === "none")) {
      soundWarnings.push("Звук: у места выпуска нет фона — эти кадры будут звучать как вакуум.");
    }
    const expectedCues = readyOrder.scenes.reduce(
      (n, s) => n + normalizeSfxCues(s.sfxCues, s.sfxTags, s.shotPlan?.motionBeats ?? []).length,
      0
    );
    if (expectedCues === 0 && !pictureSfxPath) soundWarnings.push("Звук: в сценарии нет ни одного синхронного звука.");
    if (readyOrder.productionFormat !== "illustrated" && visualProvider === "wavespeed" && process.env.WAVESPEED_SOUND !== "off") {
      if (pictureSfxEnabled() && !pictureSfxPath) {
        soundWarnings.push("Звук: шумы по видеоряду не получены — использованы звуки библиотеки по сценарию.");
      }
      if (process.env.WAVESPEED_MUSIC !== "off" && !music) soundWarnings.push("Звук: фоновая музыка не получена.");
    }
    updateOrder(id, {
      soundReport: {
        usedTags: soundBed.usedTags,
        missingTags: soundBed.missingTags,
        cues: soundBed.cueCount ?? 0,
        foleyFromPicture: Boolean(foleyPath),
        sfxFromPicture: Boolean(pictureSfxPath),
        music: music ? { model: music.model, moodRu: music.brief.moodRu, tags: music.brief.tags, author: music.brief.author } : undefined,
        warnings: soundWarnings,
      },
    });

    // Each cue is measured against the voice after mixing: one that adds too little is not heard.
    const heard: Record<"ru" | "uz", number[]> = { ru: [], uz: [] };
    type Bed = { path?: string; cues?: Array<{ atSec: number }> };
    const mixBoth = (ruBed: Bed, uzBed: Bed) => Promise.all([
      renderMergedLanguageAudio({
        orderDir,
        language: "ru",
        wavPaths: ruWavPaths,
        sceneDurations: langDurations.ru,
        soundBedPath: ruBed.path,
        cueTimes: (ruBed.cues ?? []).map((c) => c.atSec),
        onCueAudibility: (db) => { heard.ru = db; },
      }),
      renderMergedLanguageAudio({
        orderDir,
        language: "uz",
        wavPaths: uzWavPaths,
        sceneDurations: langDurations.uz,
        soundBedPath: uzBed.path,
        cueTimes: (uzBed.cues ?? []).map((c) => c.atSec),
        onCueAudibility: (db) => { heard.uz = db; },
      }),
    ]);
    const uzBedNow: Bed = uzBedParams ? uzBed ?? {} : soundBed;
    let [mergedRuAudio, mergedUzAudio] = await mixBoth(soundBed, uzBedNow);
    let masked = inaudibleCues(soundBed.cues ?? [], heard);
    // The studio fixes a masked cue itself: raise just that cue, mix, measure
    // again — up to CUE_FIX_PASSES times, as a mixer would ($0, seconds each).
    const before = masked.length;
    const boost = (soundBed.cues ?? []).map(() => 0);
    for (let pass = 0; pass < CUE_FIX_PASSES && masked.length && soundBed.path; pass++) {
      const step = cueBoosts(soundBed.cues ?? [], heard);
      if (!step.some((b, i) => b > 0 && boost[i] < MAX_CUE_BOOST_DB)) break;
      step.forEach((b, i) => { boost[i] = Math.min(MAX_CUE_BOOST_DB, boost[i] + b); });
      const louder = await renderSoundBed({ ...bedParams, cueBoostDb: boost }).catch(() => undefined);
      const louderUz = uzBedParams ? await renderSoundBed({ ...uzBedParams, cueBoostDb: boost }).catch(() => undefined) : louder;
      if (!(louder?.path && louder.cues?.length === boost.length && louderUz?.path)) break;
      [mergedRuAudio, mergedUzAudio] = await mixBoth(louder, louderUz);
      masked = inaudibleCues(louder.cues ?? [], heard);
    }
    if (boost.some((b) => b > 0)) appendVisualLog(id, { level: "info", category: "sound", source: "wavespeed",
      message: `Звук: студия подняла ${boost.filter((b) => b > 0).length} тихих звука под голосом (до +${Math.max(...boost).toFixed(1)} дБ); не слышно осталось ${masked.length} из ${before}.` });
    if (masked.length) {
      const report = ordersMap.get(id)?.soundReport;
      if (report) updateOrder(id, { soundReport: { ...report, warnings: [...report.warnings, ...masked] } });
      for (const m of masked) appendVisualLog(id, { level: "warn", category: "sound", source: "wavespeed", message: m });
    }

    const [ruRender, uzRender] = await Promise.all([
      muxLanguageVideoWithSubtitles({
        orderDir,
        language: "ru",
        title: readyOrder.titleRu,
        scenes: readyOrder.scenes,
        sceneDurations: langDurations.ru,
        visualPath: sharedVisual.visualPath,
        mergedAudioPath: mergedRuAudio,
      }),
      muxLanguageVideoWithSubtitles({
        orderDir,
        language: "uz",
        title: readyOrder.titleUz,
        scenes: readyOrder.scenes,
        sceneDurations: langDurations.uz,
        visualPath: uzVisual.visualPath,
        mergedAudioPath: mergedUzAudio,
      }),
    ]);

    const usedVisualModels = Array.from(
      new Set(
        readyOrder.scenes.flatMap((s) =>
          [
            s.visualAssets?.startFrame?.model,
            s.visualAssets?.endFrame?.model,
            s.visualAssets?.clip?.model,
          ].filter((x): x is string => Boolean(x))
        )
      )
    );

    const visualModeLabel = readyOrder.productionFormat === "illustrated" ? "Иллюстрированный монтаж" :
      visualProvider === "wavespeed"
        ? `WaveSpeed · ${resolveWaveSpeedVideoModel(readyOrder.videoModel).label}`
        : sharedVisual.isAnimatic
          ? "аниматик"
          : sharedVisual.resolvedModes.includes("wan_first_last")
            ? "Wan First/Last"
            : "Wan Fast";

    updateOrder(id, {
      visualTrackHash: sharedVisual.visualHash,
      status: "auditing",
      stageMessage: "Проверяем факты, узбекскую речь и параметры 1080×1920 MP4",
      progressPercent: 93,
    });

    const latestForAudit = ordersMap.get(id)!;
    const auditRes = latestForAudit.visualOnly
      ? {
          report: {
            passed: false,
            checkedAt: new Date().toISOString(),
            factAlignmentNote:
              "Использован заранее заданный сюжет визуального пилота; фактчекинг Gemini не выполнялся.",
            uzbekNaturalnessNote:
              "Узбекская озвучка отсутствует: GEMINI_API_KEY не задан.",
            technicalCheckRu: `${ruRender.probe.width}×${ruRender.probe.height}, ${ruRender.probe.durationSec.toFixed(1)} с`,
            technicalCheckUz: `${uzRender.probe.width}×${uzRender.probe.height}, ${uzRender.probe.durationSec.toFixed(1)} с`,
            warnings: [
              "Визуальный пилот без озвучки и субтитров.",
              "Фактчекинг, сценарный и языковой аудит Gemini не выполнялись.",
            ],
          },
          inputTokens: 0,
          outputTokens: 0,
        }
      : await runAuditSafely(
          latestForAudit,
          ruRender.probe.durationSec,
          uzRender.probe.durationSec,
          ruRender.probe.sizeBytes,
          uzRender.probe.sizeBytes,
          `${ruRender.probe.width}×${ruRender.probe.height}`,
          await extractAuditFrames({
            mp4Path: ruRender.mp4Path,
            outDir: path.join(orderDir, "audit_frames"),
            sceneDurations: langDurations.ru,
          }).catch(() => [])
        );

    const elapsedSec = Math.max(1, Math.round((Date.now() - startTime) / 1000));
    const versionTag = Date.now();
    // The studio's own check of the finished order (blockout of every shot,
    // a clip in every shot, spending within the estimate): what it finds goes
    // to the audit warnings and the defect journal.
    const selfCheck = selfCheckOrder(
      { ...latestForAudit, status: "completed", outputs: { ru: { ready: true }, uz: { ready: true } } as VideoOrder["outputs"] },
      {
        previsOn: previsEnabled(),
        previsOff: process.env.STUDIO_PREVIS?.trim().toLowerCase() === "off",
        spentUsd: latestForAudit.visualProvider === "wavespeed" ? (await getWaveSpeedOrderCostMicros(id).catch(() => 0)) / 1_000_000 : undefined,
        final: true,
      }
    );
    for (const f of selfCheck) void recordDefect({ orderId: id, stage: `self_check_${f.kind}`, note: f.text });

    const log = (message: string, level: "info" | "warn" = "info", _c: "qa" = "qa") =>
      appendVisualLog(id, { level, category: "qa", source: "gemini", message });
    // Free technical meter of both finished files (server/mediaMeter.ts):
    // cuts the plan does not have, black frames, long silence, loudness.
    const cutsOf = (d: number[]) => d.slice(0, -1).map((_, i) => d.slice(0, i + 1).reduce((a, x) => a + x, 0));
    const meterWarnings: string[] = [];
    for (const [lang, file, durations] of [["RU", ruRender.mp4Path, langDurations.ru], ["UZ", uzRender.mp4Path, langDurations.uz]] as const) {
      try {
        const [v, a] = await Promise.all([measureVideo(file), measureAudio(file)]);
        for (const w of episodeWarnings(v, a, readyOrder.productionFormat === "illustrated" ? pictureTimeline(readyOrder.scenes, durations, lang === "RU" ? "ru" : "uz").cuts : cutsOf(durations))) meterWarnings.push(`Замер ${lang}: ${w}`);
        for (const w of await exportWarnings(file)) meterWarnings.push(`Экспорт ${lang}: ${w}`);
      } catch (err) {
        log(`Замер готового ролика ${lang} не выполнен: ${err instanceof Error ? err.message.slice(0, 120) : "ошибка"}.`, "info", "qa");
      }
    }
    if (latestForAudit.productionFormat === "illustrated") {
      // The brief's pause rule, measured on each language's own voice track.
      const dramatic = latestForAudit.scenes.filter((s) => s.editorialPanel?.pauseBefore).length;
      for (const lang of ["ru", "uz"] as const) {
        const voice = path.join(orderDir, `voice_only_${lang}.wav`);
        if (!(await fileExists(voice))) continue;
        meterWarnings.push(...await speechPauseWarnings(voice, lang === "ru" ? "RU" : "UZ", dramatic).catch(() => []));
        const episodeSec = await measureVideo(lang === "ru" ? ruRender.mp4Path : uzRender.mp4Path).then((v) => v.seconds).catch(() => Infinity);
        meterWarnings.push(...await voiceTailWarning(voice, episodeSec, lang === "ru" ? "RU" : "UZ").catch(() => []));
      }
    }
    // Gemini watches the episode with sound against the shot list (free tier).
    const watchLines: string[] = [];
    if (!latestForAudit.visualOnly && geminiWatchEnabled()) {
      updateOrder(id, { stageMessage: "Gemini смотрит готовый ролик со звуком", progressPercent: 97 });
      const watched = await Promise.all(
        ([["ru", ruRender.mp4Path], ["uz", uzRender.mp4Path]] as const).map(async ([language, mp4Path]) => {
          try {
            const r = await watchEpisode({ mp4Path, scenes: latestForAudit.scenes, durations: langDurations[language], language });
            log(`Просмотр Gemini ${language.toUpperCase()} (${r.model}): ${r.problems.length} замечаний. ${r.overall}`, "info", "qa");
            return watchWarnings(language, r);
          } catch (err) {
            log(`Просмотр Gemini ${language.toUpperCase()} не выполнен: ${err instanceof Error ? err.message.slice(0, 160) : "ошибка"}.`, "info", "qa");
            return [];
          }
        })
      );
      watchLines.push(...watched.flat());
    }
    for (const w of [...meterWarnings, ...watchLines.filter((l) => l.includes("серьёзно"))])
      void recordDefect({ orderId: id, stage: w.startsWith("Замер") ? "episode_meter" : "gemini_watch", note: w });

    updateOrder(id, {
      status: "completed",
      uzReview: { status: "pending", updatedAt: new Date().toISOString() },
      quotaResetAt: undefined,
      quotaPauseStep: undefined,
      quotaErrorMessage: undefined,
      stageMessage: latestForAudit.visualOnly
        ? `Готово · визуальный пилот без озвучки (${visualModeLabel})`
        : sharedVisual.isAnimatic
          ? "Готово (аниматик): оба вертикальных MP4 (1080×1920) собраны"
          : `Готово (${visualModeLabel}): оба вертикальных MP4 (1080×1920) собраны`,
      progressPercent: 100,
      audit: {
        ...auditRes.report,
        warnings: [
          ...selfCheck.map((f) => `Самопроверка студии: ${f.text}`),
          ...meterWarnings,
          ...watchLines,
          ...collectQaOverrides(latestForAudit),
          ...(latestForAudit.soundReport?.warnings ?? []),
          ...auditRes.report.warnings,
        ],
      },
      cost: {
        ...withThinkingCost(latestForAudit.cost, auditRes.usage),
        renderSeconds: latestForAudit.cost.renderSeconds + elapsedSec,
        modelsUsed: Array.from(
          new Set([...latestForAudit.cost.modelsUsed, ...usedVisualModels])
        ),
      },
      outputs: {
        ru: {
          language: "ru",
          ready: true,
          downloadUrl: `/api/orders/${id}/download/ru?v=${versionTag}`,
          subtitleUrl: `/api/orders/${id}/subtitles/ru?v=${versionTag}`,
          durationSec: Number(ruRender.probe.durationSec.toFixed(1)),
          width: ruRender.probe.width,
          height: ruRender.probe.height,
          sizeBytes: ruRender.probe.sizeBytes,
          sha256: ruRender.probe.sha256,
          visualModeLabel,
        },
        uz: {
          language: "uz",
          ready: true,
          downloadUrl: `/api/orders/${id}/download/uz?v=${versionTag}`,
          subtitleUrl: `/api/orders/${id}/subtitles/uz?v=${versionTag}`,
          durationSec: Number(uzRender.probe.durationSec.toFixed(1)),
          width: uzRender.probe.width,
          height: uzRender.probe.height,
          sizeBytes: uzRender.probe.sizeBytes,
          sha256: uzRender.probe.sha256,
          visualModeLabel,
        },
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Неизвестная ошибка сборки";
    updateOrder(id, {
      status: "failed",
      stageMessage: "Сборка остановлена",
      errorMessage: message,
    });
  } finally {
    try {
      await syncWaveSpeedCost(id);
    } catch (error) {
      const current = ordersMap.get(id);
      if (current) {
        updateOrder(id, {
          status: "failed",
          stageMessage: "Не удалось сверить резерв WaveSpeed",
          errorMessage:
            error instanceof Error
              ? error.message
              : "Не удалось прочитать журнал расходов WaveSpeed.",
        });
      }
    }
    activeRuns.delete(id);
    resumePendingRun(id);
  }
}

/** Запускает отложенный прогон, если заказ всё ещё ждёт в очереди. */
function resumePendingRun(id: string): void {
  const service = pendingReruns.get(id);
  if (!service) return;
  pendingReruns.delete(id);
  if (ordersMap.get(id)?.status !== "queued") return;
  void runOrderFromCheckpoint(id, service);
}

/**
 * The auditor runs after paid generation. If Gemini is unavailable at that
 * moment the finished videos must not be lost: the order completes with an
 * explicit "audit not performed" report instead of failing.
 */
async function runAuditSafely(
  ...args: Parameters<typeof auditEpisode>
): ReturnType<typeof auditEpisode> {
  try {
    return await auditEpisode(...args);
  } catch (err) {
    const [, ruDur, uzDur, ruSize, uzSize, dims = "1080×1920"] = args;
    const msg = err instanceof Error ? err.message.slice(0, 240) : "ошибка";
    return {
      report: {
        passed: false,
        checkedAt: new Date().toISOString(),
        factAlignmentNote: "Аудит не выполнен.",
        uzbekNaturalnessNote: "Аудит не выполнен.",
        technicalCheckRu: `${dims} MP4 · ${ruDur.toFixed(1)} с · ${Math.round(ruSize / 1024)} КБ`,
        technicalCheckUz: `${dims} MP4 · ${uzDur.toFixed(1)} с · ${Math.round(uzSize / 1024)} КБ`,
        warnings: [`Аудит не выполнен: ${msg} Видео собрано; посмотрите его сами или повторите правкой позже.`],
        framesChecked: 0,
      },
      inputTokens: 0,
      outputTokens: 0,
    };
  }
}

/**
 * One take of one shot, as the visual step will send it: the clip follows the
 * shot's length (the recorded voice), and every input image is paid for:
 * the portraits, the start frame, the end frame when the shot has one, the
 * voice when lips follow it. The order estimate and the style duel's plan
 * both price clips here, so a quote cannot count fewer inputs than the job
 * sends (the duel's first quote counted the start frame only, $0.005 short a
 * clip).
 */
export function estimateSceneClipUsd(video: WaveSpeedVideoModel, scene: SceneItem): number {
  const refs = video.maxReferenceImages
    ? Math.min(video.maxReferenceImages, 1 + new Set([scene.characterId, ...(scene.visibleIds ?? [])]).size)
    : 0;
  const frames = video.pricePerReferenceUsd ? (video.supportsLastImage && needsEndFrame(scene) ? 2 : 1) : 0;
  const voice = video.supportsVoiceAudio && voiceReferenceEnabled() && speaksOnCamera(scene) ? 1 : 0;
  return estimateClipPriceUsd(video, clipSecondsFor(video, scene.shotSeconds ?? scene.targetSeconds), refs + frames + voice);
}

/**
 * Approximate spend for an order before it runs. WaveSpeed only; the free
 * Gradio path costs $0. Continuity is predicted from the shot plans the same
 * way the visual step decides it, so inherited start frames are not counted.
 */
function editorialInsertCost(order: VideoOrder) {
  if (order.visualProvider !== "wavespeed") return 0;
  const model = resolveWaveSpeedVideoModel(order.videoModel);
  return order.scenes.filter(s => s.editorialPanel?.cut === "motion").reduce((sum,s) =>
    sum + estimateClipPriceUsd(model, clipSecondsFor(model, s.shotSeconds ?? s.targetSeconds), 1), 0);
}

export function estimateOrderCost(order: VideoOrder): NonNullable<VideoOrder["costEstimate"]> {
  const provider = order.visualProvider ?? "gradio";
  const shots = order.scenes.length;
  if (order.productionFormat === "illustrated") {
    const video = resolveWaveSpeedVideoModel(order.videoModel);
    const motionUsd = editorialInsertCost(order);
    const image = resolveWaveSpeedImageModel(order.imageModel);
    const artUsd = provider === "wavespeed" ? paidIllustrations(order.scenes) * illustrationPriceUsd(order.imageModel) : 0;
    const musicOn = provider === "wavespeed" && process.env.WAVESPEED_SOUND !== "off" && process.env.WAVESPEED_MUSIC !== "off";
    // Music: ACE-Step $0.0003/s plus its brief (≈ $0.02 of the studio model).
    const musicUsd = musicOn ? order.scenes.reduce((a, s) => a + s.targetSeconds, 0) * 0.0003 + 0.02 * THINKING_COST_FACTOR : 0;
    const auditUsd = 0.07 * THINKING_COST_FACTOR + musicUsd;
    const voiceUsd = voiceCharacters(order.scenes) / 1_000_000 * azureTtsUsdPerMChars();
    const total = artUsd + motionUsd + auditUsd + voiceUsd;
    const round = (v: number) => Math.round(v * 100) / 100;
    return { provider, shots, imageModel: provider === "wavespeed" ? image.id : undefined, videoModel: motionUsd ? video.id : undefined,
      baseUsd: round(total), withReserveUsd: round(total * 1.3),
      note: `${paidIllustrations(order.scenes)} иллюстраций (из них макро-кадров пар: ${order.scenes.filter((x) => x.editorialPanel?.detailEn && !x.editorialPanel.loop).length}; предохранитель — не больше ${illustrationCap(order.scenes)}) ≈ $${artUsd.toFixed(2)}; видеовставки ≈ $${motionUsd.toFixed(2)}. Дополнительных дублей нет: перерисовка по замечанию — из запаса 30%. Монтаж, звуки из библиотеки${musicOn ? `, фоновая музыка ≈ $${musicUsd.toFixed(2)}` : ""}. Финальный аудит ≈ $${(0.07 * THINKING_COST_FACTOR).toFixed(2)}. Уже учтённые расходы на фактчек и сценарий — $${(order.cost.thinkingUsd ?? 0).toFixed(2)} отдельно. Озвучка Azure ≈ $${voiceUsd.toFixed(2)} (${voiceCharacters(order.scenes)} знаков по $${azureTtsUsdPerMChars()} за 1M — оценка, сначала тратится пробный кредит Azure).` };
  }
  if (provider !== "wavespeed") {
    // No clip check on the free path; Sonnet-measured costs scaled to the studio model.
    const qaUsd = (shots * 0.05 + 0.07) * THINKING_COST_FACTOR;
    const qa = Math.round(qaUsd * 100) / 100;
    return {
      baseUsd: qa,
      withReserveUsd: Math.round(qa * 1.3 * 100) / 100,
      provider,
      shots,
      note: `Кадры и анимация — бесплатная квота Hugging Face ZeroGPU (возможны паузы). Проверки кадров и аудит ${THINKING_MODEL_LABEL} ≈ $${qaUsd.toFixed(2)}.`,
    };
  }
  const video = resolveWaveSpeedVideoModel(order.videoModel);
  const image = resolveWaveSpeedImageModel(order.imageModel);
  // Per place: empty plate + master frame (unless drawn); one line-up when two
  // or more people; one portrait per extra the script uses.
  const vb = order.episodeVisualBible;
  const places = Array.from(new Set(order.scenes.map((s) => buildDefaultShotPlan(s, order.topic).locationId)));
  const platesFor = (loc: string, k: number) => (vb && (loc === vb.locationId || (!vb.locations?.[loc] && k === 0)) ? vb : vb?.locations?.[loc]);
  let images = places.reduce((n, loc, k) => n + (platesFor(loc, k)?.backdropAsset ? 0 : 1) + (platesFor(loc, k)?.masterAsset ? 0 : 1), 0);
  const people = new Set(order.scenes.flatMap((s) => [s.characterId, ...(s.visibleIds ?? [])]));
  if (people.size >= 2 && !vb?.lineupAsset) images += 1;
  images += (order.extras ?? []).filter((e) => people.has(e.id) && !e.portraitPath).length;
  order.scenes.forEach((scene, i) => {
    if (decideShotContinuity(i > 0 ? order.scenes[i - 1] : undefined, scene) !== "continuous") images += 1;
    if (video.supportsLastImage && needsEndFrame(scene)) images += 1;
  });
  // 3D look: the 3D twins of portraits and place samples not made yet.
  if (order.look === "3d") {
    images += Array.from(people).filter((cid) => !(order.extras ?? []).some((e) => e.id === cid) && !fileReady(portrait3dPath(cid))).length;
    images += Array.from(new Set(order.scenes.map((s) => environmentSheetFor(s.settingSheet)))).filter((sh) => !fileReady(placeSample3dPath(sh))).length;
  }
  const seconds = order.scenes.reduce((acc, s) => acc + Math.max(3, s.targetSeconds), 0);
  const soundOn = process.env.WAVESPEED_SOUND !== "off";
  // Effects from the picture: Sonilo video-to-sfx $0.009/s + voice guard
  // (separation) $0.006/s. Music: ACE-Step $0.0003/s.
  const pictureSfx = soundOn && pictureSfxEnabled();
  const musicOn = soundOn && process.env.WAVESPEED_MUSIC !== "off";
  const soundUsd = (pictureSfx ? seconds * 0.015 : 0) + (musicOn ? seconds * 0.0003 : 0);
  // Sounds missing from sound/library are generated once: ambience $0.04, a
  // sync sound ~$0.004 (sync sounds only when they do not come from the picture).
  const missingSounds = missingLibraryTagsSync(requiredSoundTags(order.scenes, ambienceByShotOf(order))).filter(
    (tag) => !pictureSfx || tag.startsWith("ambience_")
  );
  const ambience = missingSounds.reduce((sum, tag) => sum + (tag.startsWith("ambience_") ? 0.04 : 0.004), 0);
  const foleySeconds = process.env.WAVESPEED_FOLEY === "on" ? seconds : 0;
  // Claude Sonnet 5.5 ($2 / $10 per 1M tokens): two keyframe checks per shot
  // (~3.5K input incl. three scaled images, ~2K output with thinking: ~$0.025
  // each), one clip check per shot (8 small frames, ~$0.02) and one audit
  // with three small frames per shot (~$0.07).
  // + master frame check $0.03 + storyboard check $0.10 + musician's brief $0.02
  // Measured on Sonnet 5.5; scaled to the studio model (Haiku 5.5 at high effort ≈ 0.075×).
  const claude =
    (shots * 0.07 + 0.07 + 0.03 * Math.max(1, places.length) + 0.1 + (musicOn ? 0.02 : 0)) * THINKING_COST_FACTOR;
  // Variable-length models are priced per second and per input image.
  const clips = order.scenes.reduce((sum, scene) => sum + estimateSceneClipUsd(video, scene) * takesFor(scene, order), 0);
  const takesTotal = order.scenes.reduce((n, scene) => n + takesFor(scene, order), 0);
  const base = images * image.approxPriceUsd + clips + foleySeconds * 0.001 + ambience + soundUsd + claude;
  const round = (v: number) => Math.round(v * 100) / 100;
  return {
    baseUsd: round(base),
    withReserveUsd: round(base * 1.3),
    provider,
    imageModel: image.id,
    videoModel: video.id,
    shots,
    note: `${qualityProfile().label}. ${shots} план(ов): кадры ${image.label}${order.look === "3d" ? " (3D)" : ""}, анимация ${video.label} — ${takesTotal} дубл(ей), лучший выбирает Claude, ${pictureSfx ? "шумы по видеоряду с очисткой от голосов" : ambience ? `новые звуки в библиотеку ($${ambience.toFixed(2)})` : "звуки из библиотеки"}${musicOn ? ", фоновая музыка" : ""} (звук ≈ $${(soundUsd + ambience).toFixed(2)}), проверки кадров и клипов, аудит ${THINKING_MODEL_LABEL} ≈ $${claude.toFixed(2)}. Запас 30% — на перерисовку забракованных кадров.`,
  };
}

/**
 * Who moves the script on: "approved" — already approved; "auto" — the
 * writer and the critic converged, production goes on by itself;
 * "owner_unconverged" — notes are left after three rounds, the owner looks;
 * "owner_requested" — the order asks for script approval explicitly.
 */
export function scriptGate(
  order: Pick<VideoOrder, "scriptApproved" | "pitchFirst" | "scriptConverged" | "approveScriptBeforeVisuals">
): "approved" | "auto" | "owner_unconverged" | "owner_requested" {
  if (order.scriptApproved) return "approved";
  // Notes left after the rounds: the owner looks before any picture is paid,
  // whether or not he chose the pitch (an unconverged script went to frames once).
  if (order.scriptConverged === false) return "owner_unconverged";
  if (order.approveScriptBeforeVisuals) return "owner_requested";
  return "auto";
}

/** Owner picks a story; the script, its critique and production run by themselves. */
export async function choosePitch(id: string, index: number, note?: string): Promise<VideoOrder> {
  await initOrderStore();
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (current.status !== "concepts_ready") throw new Error("Сюжеты сейчас не ждут выбора");
  if (!current.storyPitches?.[index]) throw new Error("Нет такого сюжета");
  const updated = updateOrder(id, {
    chosenPitchIndex: index,
    pitchChoiceNote: note?.trim().slice(0, 1500) || undefined,
    status: "queued",
    stageMessage: `Выбран сюжет «${current.storyPitches[index].titleRu}»: пишем и проверяем сценарий`,
    progressPercent: 34,
    errorMessage: undefined,
  })!;
  void runOrderFromCheckpoint(id);
  return updated;
}

/** Owner wants other stories, optionally saying what to change. */
export async function regeneratePitches(id: string, note?: string): Promise<VideoOrder> {
  await initOrderStore();
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (current.status !== "concepts_ready") throw new Error("Сюжеты сейчас не ждут выбора");
  const updated = updateOrder(id, {
    previousPitchTitles: Array.from(
      new Set([...(current.previousPitchTitles ?? []), ...(current.storyPitches ?? []).map((p) => p.titleRu)])
    ).slice(-12),
    storyPitches: undefined,
    pitchRequestNote: note?.trim().slice(0, 1500) || undefined,
    status: "queued",
    stageMessage: "Команда сценаристов придумывает новые сюжеты",
    progressPercent: 28,
  })!;
  void runOrderFromCheckpoint(id);
  return updated;
}

/** Owner approves the script: voice, keyframes, clips and edit run now. */
export async function approveScript(id: string, opts: { override?: boolean } = {}): Promise<VideoOrder> {
  await initOrderStore();
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (current.status !== "script_ready") {
    throw new Error("Сценарий не ждёт утверждения");
  }
  if (current.productionFormat === "illustrated") {
    const issues = [...editorialIssues(current, current.scenes, recentEpisodes(current)), ...loglineIssues(current.logline, current.scenes)];
    if (issues.length) throw Error(issues.join(" "));
  }
  if (current.productionFormat === "hybrid") {
    // Known waste is not paid for: prompts the models cannot read, lines no clip can cover.
    // The owner who rewrote the text may approve over soft blocks (their call, recorded); hard blocks always stop.
    const verdict = hybridCheckpointVerdict(hybridIssues(current.scenes, current.hybridMeta), current.hybridMeta?.ownerEdits ?? 0);
    if (verdict.blocking.length) {
      if (!opts.override) throw Error(verdict.blocking.join(" "));
      if (verdict.hard.length) throw Error(`Это не снимается утверждением вручную: ${verdict.hard.join(" ")}`);
      if (!verdict.overridable) throw Error("Утвердить вопреки замечаниям можно только после своей правки текста.");
      updateOrder(id, { hybridMeta: { ...current.hybridMeta!, overriddenIssues: verdict.blocking } });
      appendVisualLog(id, { level: "warn", category: "qa", source: "wavespeed", message: `Владелец утвердил сценарий вопреки замечаниям: ${verdict.blocking.join(" ")}` });
    }
  }
  const updated = updateOrder(id, {
    scriptApproved: true,
    status: "queued",
    stageMessage: "Сценарий утверждён: озвучиваем и рисуем",
    progressPercent: 50,
    errorMessage: undefined,
  })!;
  void runOrderFromCheckpoint(id);
  return updated;
}

/** Lines of the studio's earlier illustrated episodes, newest first: the writer must not repeat them. */
export function recentEpisodes(order: Pick<VideoOrder, "id" | "createdAt">, limit = 6): EpisodeLines[] {
  return [...ordersMap.values()]
    .filter((o) => o.id !== order.id && o.productionFormat === "illustrated" && o.createdAt < order.createdAt && o.scenes.some((s) => s.editorialPanel))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit)
    .map((o) => ({ ru: o.scenes.map((s) => s.ruNarration), uz: o.scenes.map((s) => s.uzNarration) }));
}

/** Times the studio itself shortens lines the voice stretched before asking the owner. */
export const VOICE_PACE_FIX_ROUNDS = 1;

/** The writer's task for plans whose voiced line holds one view too long. */
export function voicePaceInstruction(over: Array<Pick<SceneItem, "index" | "actualRuSeconds" | "actualUzSeconds">>): string {
  const list = over.map(s => `план ${s.index + 1} (RU ${(s.actualRuSeconds ?? 0).toFixed(1)} с, UZ ${(s.actualUzSeconds ?? 0).toFixed(1)} с)`).join("; ");
  return `Готовый голос растянул ракурс дольше 3 с: ${list}. Сократи реплики этих планов на обоих языках до 2,8 с голоса (6–7 слов), смысл и расчёт сохрани; либо сделай план парой wide_detail/detail_wide с detailEn. Остальные планы не меняй`;
}

type EditorialBoard = Awaited<ReturnType<typeof writeEditorialBoard>>;
/** Rounds the writer gets to fix the studio's own findings before the owner sees the script. */
export const EDITORIAL_FIX_ROUNDS = 2;

/**
 * The writer's board, then the studio's gates; findings go back to the writer
 * (up to EDITORIAL_FIX_ROUNDS) and the board with the fewest findings is kept.
 * The owner sees a script the studio already tried to fix, not a list of its
 * own rule breaks (live pilot 2026-12-13: one pass left 20 findings).
 */
export async function writeCheckedBoard(
  order: VideoOrder,
  revision: { scenes: SceneItem[]; instruction: string } | undefined,
  write: typeof writeEditorialBoard = writeEditorialBoard,
  onRound: (round: number, findings: number) => void = () => {}
): Promise<{ board: EditorialBoard; spent: EditorialBoard[] }> {
  const recent = recentEpisodes(order);
  const findings = (b: EditorialBoard) => [...editorialIssues(order, b.scenes, recent), ...loglineIssues(b.logline, b.scenes)];
  let best = await write(order, revision, recent);
  let bestIssues = findings(best);
  const spent: EditorialBoard[] = [];
  let last = best, lastIssues = bestIssues;
  for (let round = 1; round <= EDITORIAL_FIX_ROUNDS && lastIssues.length; round++) {
    onRound(round, lastIssues.length);
    const next = await write(order, {
      scenes: last.scenes,
      instruction: `${revision ? revision.instruction + ". " : ""}Проверки студии нашли замечания — исправь каждое, остальное сохрани: ${lastIssues.join(" ")}`,
    }, recent);
    const nextIssues = findings(next);
    if (nextIssues.length < bestIssues.length) { spent.push(best); best = next; bestIssues = nextIssues; }
    else spent.push(next);
    last = next; lastIssues = nextIssues;
  }
  return { board: best, spent };
}

function saveEditorialBoard(id: string, board: Awaited<ReturnType<typeof writeEditorialBoard>>, instruction?: string, spent: EditorialBoard[] = []) {
  const current = ordersMap.get(id)!;
  const issues = [...editorialIssues(current, board.scenes, recentEpisodes(current)), ...loglineIssues(board.logline, board.scenes)];
  const next = { ...current, scenes: board.scenes };
  // Every writer call is paid, the kept board and the ones it replaced.
  const cost = [...spent, board].reduce((c, b) => withThinkingCost(c, b.usage, b.model), current.cost);
  updateOrder(id, {
    titleRu: board.titleRu, titleUz: board.titleUz, logline: board.logline,
    hookRu: board.scenes[0].ruNarration, hookUz: board.scenes[0].uzNarration,
    scenes: board.scenes, selectedCharacterIds: [...new Set(board.scenes.map((s) => s.speakerRuId).filter(Boolean))] as string[],
    scriptConverged: !issues.length, scriptModel: board.model, costEstimate: estimateOrderCost(next),
    cost,
    ...(instruction ? { scriptRevisions: [...(current.scriptRevisions ?? []), {
      instruction, appliedAt: new Date().toISOString(), summary: "Обновлён монтажный план"
    }] } : {}),
    status: "script_ready", progressPercent: 45,
    stageMessage: "Проверьте текст, монтаж и смету до заказа иллюстраций.",
    errorMessage: issues.join(" ") || undefined,
  });
}

/** Owner asks for script changes in plain words (Claude; no video money is spent). */
export async function reviseScript(id: string, instruction: string): Promise<VideoOrder> {
  await initOrderStore();
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (current.status !== "script_ready") {
    throw new Error("Править словами можно сценарий, который ждёт утверждения");
  }
  if (activeRuns.has(id)) throw new Error("Сценарий уже переписывается");
  const text = instruction.trim();
  if (text.length < 3) throw new Error("Опишите правку");
  const updated = updateOrder(id, {
    status: "scripting",
    stageMessage: `Переписываем сценарий по правке: «${text.slice(0, 120)}»`,
    progressPercent: 40,
    errorMessage: undefined,
  })!;
  activeRuns.add(id);
  void (async () => {
    try {
      if (current.productionFormat === "hybrid") {
        // One more writer pass with the owner's words; checkpoint 1 shows the result.
        const res = await writeHybridBoard(current, { scenes: current.scenes, meta: current.hybridMeta, instruction: text });
        const scenes = toHybridScenes(res.board);
        const after = ordersMap.get(id)!;
        updateOrder(id, {
          scenes, titleRu: res.board.titleRu, hookRu: scenes[0]?.ruNarration ?? "",
          hybridMeta: hybridMetaOf(res.board, current.narrativeMode ?? current.hybridMeta?.narrativeMode),
          cost: withThinkingCost(after.cost, res.usage, res.model),
          scriptRevisions: [...(after.scriptRevisions ?? []), { instruction: text, appliedAt: new Date().toISOString(), summary: res.board.titleRu }],
          status: "queued",
        });
        activeRuns.delete(id);
        await runOrderFromCheckpoint(id);
        return;
      }
      if (current.productionFormat === "illustrated") {
        const { board, spent } = await writeCheckedBoard(current, { scenes: current.scenes, instruction: text }, writeEditorialBoard, (round, n) =>
          updateOrder(id, { stageMessage: `Сценарист исправляет замечания проверок: ${n}, круг ${round} из ${EDITORIAL_FIX_ROUNDS}` }));
        saveEditorialBoard(id, board, text, spent);
        return;
      }
      const concept =
        current.storyConcepts?.[current.chosenConceptIndex ?? 0] ?? {
          logline: current.titleRu,
          heroId: current.scenes[0]?.characterId ?? "MASHA",
          want: "",
          obstacle: "",
          choice: "",
          visibleTurn: "",
          howViewerGetsMessage: current.coreMessage ?? "",
          whyNotPreachy: "",
          locationIdea: current.episodeVisualBible?.locationDescription ?? "",
        };
      const res = await reviseScriptForOwner({
        brief: {
          topic: current.topic,
          theses: current.theses,
          coreMessage: current.coreMessage,
          facts: current.verifiedFacts,
          durationMode: current.durationMode,
          audience: current.audience,
          editorialMode: current.editorialMode,
          viewerGoal: current.viewerGoal,
          clipRange: clipRangeOf(current),
          extrasNamespace: id,
        },
        concept,
        currentScenes: current.scenes,
        titleRu: current.titleRu,
        titleUz: current.titleUz,
        hookRu: current.hookRu,
        hookUz: current.hookUz,
        ambience: current.ambience,
        sceneMap: current.sceneMap,
        sceneMaps: current.sceneMaps,
        extras: current.extras,
        instruction: text,
      });
      const latest = ordersMap.get(id)!;
      const next = {
        ...latest,
        scenes: res.scenes,
        titleRu: res.titleRu,
        titleUz: res.titleUz,
        hookRu: res.hookRu,
        hookUz: res.hookUz,
        ambience: res.ambience,
      };
      updateOrder(id, {
        scenes: res.scenes,
        titleRu: res.titleRu,
        titleUz: res.titleUz,
        hookRu: res.hookRu,
        hookUz: res.hookUz,
        ambience: res.ambience,
        sceneMap: res.sceneMap,
        sceneMaps: res.sceneMaps,
        extras: res.extras,
        scriptModel: res.scriptModel,
        scriptCritique: res.scriptCritique ?? latest.scriptCritique,
        selectedCharacterIds: Array.from(new Set(res.scenes.flatMap((s) => [s.characterId, ...s.visibleIds]))),
        scriptRevisions: [
          ...(latest.scriptRevisions ?? []),
          { instruction: text, appliedAt: new Date().toISOString(), summary: `${res.scenes.length} план(ов) после правки` },
        ],
        costEstimate: estimateOrderCost(next),
        cost: withThinkingCost(latest.cost, res.usage, res.scriptModel),
        status: "script_ready",
        stageMessage: "Сценарий переписан по вашей правке. Прочитайте и нажмите «Создать видео» или внесите ещё правку.",
        progressPercent: 45,
      });
    } catch (err) {
      updateOrder(id, {
        status: "script_ready",
        stageMessage: "Правка сценария не применилась; прежний сценарий сохранён.",
        errorMessage: err instanceof Error ? err.message.slice(0, 300) : "Ошибка правки сценария",
        progressPercent: 45,
      });
    } finally {
      activeRuns.delete(id);
    }
  })();
  return updated;
}

/** Direct edit of one spoken line (and its subtitle) while the script awaits approval. */
export async function editScriptLine(
  id: string,
  index: number,
  patch: { ruNarration?: string; uzNarration?: string }
): Promise<VideoOrder> {
  await initOrderStore();
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (current.status !== "script_ready") {
    throw new Error("Реплики правятся до утверждения сценария; после — через «Что исправить?»");
  }
  const scenes = [...current.scenes];
  const scene = scenes[index];
  if (!scene) throw new Error("Нет такого плана");
  const next = { ...scene };
  if (typeof patch.ruNarration === "string") {
    next.ruNarration = patch.ruNarration.trim().slice(0, 300);
    next.ruSubtitle = next.ruNarration;
  }
  if (typeof patch.uzNarration === "string") {
    next.uzNarration = patch.uzNarration.trim().slice(0, 300);
    next.uzSubtitle = next.uzNarration;
  }
  scenes[index] = next;
  return updateOrder(id, { scenes, ...(current.productionFormat === "illustrated" ? {
    errorMessage: editorialIssues(current, scenes, recentEpisodes(current)).join(" ") || undefined,
    hookRu: scenes[0].ruNarration, hookUz: scenes[0].uzNarration,
  } : {}) })!;
}

/**
 * Owner action at a keyframe check pause: draw the start or end frame of a
 * shot again with a new seed (one Qwen job, ~$0.02) and continue.
 */
export async function redrawKeyframe(
  id: string,
  sceneIndex: number,
  which: "start" | "end",
  /** The owner's words on what is wrong; they go into the drawing prompt. */
  note?: string
): Promise<VideoOrder> {
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (activeRuns.has(id)) throw new Error("Заказ сейчас обрабатывается");
  if (current.status !== "waiting_visual_review" && current.status !== "failed" && current.status !== "storyboard_ready") {
    throw new Error("Перерисовать кадр можно на раскадровке или на остановке проверки");
  }
  if (!current.scenes[sceneIndex]) throw new Error("Нет такого плана");
  if (current.productionFormat === "illustrated" && which !== "start") throw Error("В иллюстрированном плане перерисовывается исходный рисунок.");
  if (current.scenes[sceneIndex].editorialPanel?.loop) throw Error("Последний план повторяет первую иллюстрацию: перерисуйте план 1.");
  const ownerNote = note?.trim().slice(0, 600) || undefined;
  // A new start also redraws the end frame; following shots that continued
  // from a redrawn end frame are redrawn too; their clips get new keys.
  const scenes = await resetShotFrames(current.scenes, sceneIndex, which, ownerNote);
  updateOrder(id, {
    scenes,
    // The new frames are looked at again as a sequence before approval.
    storyboardReview: current.storyboardApproved ? current.storyboardReview : undefined,
    status: current.status === "storyboard_ready" ? "queued" : current.status,
  });
  return resumeOrder(id);
}

/**
 * Several shots of a storyboard sent back at once (the duel's «fix» step):
 * each listed start frame is drawn again with its note, in one run. A shot
 * whose frame the whole-storyboard review already reset keeps its note and is
 * simply drawn; a failed order resumes from its checkpoint.
 */
export async function redrawStartFrames(id: string, items: Array<{ sceneIndex: number; note?: string }>): Promise<VideoOrder> {
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (activeRuns.has(id)) throw new Error("Заказ сейчас обрабатывается");
  if (current.status !== "waiting_visual_review" && current.status !== "failed" && current.status !== "storyboard_ready") {
    throw new Error("Перерисовать кадр можно на раскадровке или на остановке проверки");
  }
  let scenes = current.scenes;
  for (const it of [...items].sort((a, b) => a.sceneIndex - b.sceneIndex)) {
    if (!scenes[it.sceneIndex]) throw new Error("Нет такого плана");
    if (!scenes[it.sceneIndex].visualAssets?.startFrame) continue;
    scenes = await resetShotFrames(scenes, it.sceneIndex, "start", it.note?.trim().slice(0, 600) || undefined);
  }
  updateOrder(id, {
    scenes,
    storyboardReview: current.storyboardApproved ? current.storyboardReview : undefined,
    status: current.status === "storyboard_ready" ? "queued" : current.status,
  });
  return resumeOrder(id);
}

/**
 * New recordings for an order whose frames stay (after a voice fix): the
 * voicing stage records every line again and sets each shot's length anew;
 * every clip made for the old lengths goes, under new reservation keys (the
 * ledger would return the old clip for a key it has seen), and the director
 * writes the motion again for the new length. The storyboard is reviewed and
 * approved again before any clip is paid.
 */
export async function revoiceOrder(id: string): Promise<VideoOrder> {
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (activeRuns.has(id)) throw new Error("Заказ сейчас обрабатывается");
  const dir = getOrderDir(id);
  const stamp = Date.now();
  for (let i = 0; i < current.scenes.length; i++) {
    for (const lang of ["ru", "uz"] as const) {
      const p = voiceFile(dir, current.scenes[i], lang, i);
      if (await fileExists(p)) await fs.rename(p, `${p}.old_${stamp}.wav`).catch(() => undefined);
    }
  }
  const scenes: SceneItem[] = [];
  for (const s of current.scenes) {
    const a = { ...(s.visualAssets ?? {}) };
    if (a.clip?.localPath) await fs.rename(a.clip.localPath, `${a.clip.localPath}.old_${stamp}.mp4`).catch(() => undefined);
    for (const t of a.clipTakes ?? []) {
      if (t.clip.localPath !== a.clip?.localPath) await fs.rename(t.clip.localPath, `${t.clip.localPath}.old_${stamp}.mp4`).catch(() => undefined);
    }
    const hadClip = Boolean(a.clip || a.clipTakes?.length);
    a.clip = undefined;
    a.clipTakes = undefined;
    a.clipSegment = undefined;
    a.clipQa = undefined;
    a.clipAttempts = 0;
    a.clipRejectNote = undefined;
    a.motionPrompt = undefined;
    a.realStartFrame = undefined;
    if (hadClip) a.clipGeneration = (a.clipGeneration ?? 0) + 1;
    scenes.push({ ...s, shotSeconds: undefined, actualRuSeconds: undefined, actualUzSeconds: undefined, ruWords: undefined, uzWords: undefined, visualAssets: a });
  }
  updateOrder(id, {
    scenes,
    storyboardApproved: false,
    storyboardReview: undefined,
    status: "queued",
    stageMessage: "Переозвучка: голоса записываются заново, длина планов пересчитывается",
  });
  return resumeOrder(id);
}

/** Owner approves the storyboard: clips are generated and paid now. */
export async function approveStoryboard(id: string): Promise<VideoOrder> {
  await initOrderStore();
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (current.status !== "storyboard_ready") throw new Error("Раскадровка не ждёт утверждения");
  const updated = updateOrder(id, {
    storyboardApproved: true,
    status: "queued",
    stageMessage: "Раскадровка утверждена: анимируем планы",
    errorMessage: undefined,
  })!;
  void runOrderFromCheckpoint(id);
  return updated;
}

/** Records the native speaker's verdict on the Uzbek version. */
export async function setUzReview(
  id: string,
  approved: boolean,
  note?: string
): Promise<VideoOrder> {
  const current = ordersMap.get(id);
  if (!current) throw new Error("Заказ не найден");
  if (current.status !== "completed") {
    throw new Error("Узбекскую версию проверяют после сборки выпуска");
  }
  const updated = updateOrder(id, {
    uzReview: {
      status: approved ? "approved" : "pending",
      note: note?.trim().slice(0, 1000) || undefined,
      updatedAt: new Date().toISOString(),
    },
  })!;
  await persistOrders();
  return updated;
}

export async function enqueuePartialEdit(
  id: string,
  instruction: string
): Promise<VideoOrder> {
  const existing = ordersMap.get(id);
  if (!existing) {
    throw new Error("Заказ не найден");
  }
  if (existing.status !== "completed" && existing.status !== "failed") {
    throw new Error("Дождитесь завершения текущей сборки перед правкой");
  }
  if (activeRuns.has(id)) {
    throw new Error("Сборка ещё дописывает итоги — повторите правку через несколько секунд");
  }

  const updated = updateOrder(id, {
    status: "scripting",
    stageMessage: "Применяем точечную правку к сценарию",
    progressPercent: 35,
    errorMessage: undefined,
  })!;

  void runPartialEditPipeline(id, instruction.trim());
  return updated;
}

async function runPartialEditPipeline(
  id: string,
  instruction: string
): Promise<void> {
  if (activeRuns.has(id)) {
    updateOrder(id, {
      status: "failed",
      stageMessage: "Правка не применена",
      errorMessage: "Заказ ещё обрабатывался — повторите правку.",
    });
    return;
  }
  activeRuns.add(id);

  const startTime = Date.now();
  const orderDir = getOrderDir(id);
  await fs.mkdir(orderDir, { recursive: true });

  try {
    const current = ordersMap.get(id);
    if (!current) return;

    const editRes = await applyPartialEdit(current, instruction);
    if (current.productionFormat === "illustrated") {
      const issues = editorialIssues(current, editRes.scenes, recentEpisodes(current));
      if (issues.length) throw Error(issues.join(" "));
    }
    const diff = diffScenesForPartialEdit(
      current.scenes,
      editRes.scenes,
      current.titleRu,
      editRes.titleRu,
      current.titleUz,
      editRes.titleUz
    );

    const ruChangedSet = new Set(diff.ruAudioChangedScenes);
    const uzChangedSet = new Set(diff.uzAudioChangedScenes);

    const needAnyTts =
      diff.ruAudioChangedScenes.length > 0 || diff.uzAudioChangedScenes.length > 0;

    updateOrder(id, {
      titleRu: editRes.titleRu,
      titleUz: editRes.titleUz,
      scenes: editRes.scenes,
      selectedCharacterIds: Array.from(
        new Set(editRes.scenes.flatMap((s) => [s.characterId, ...s.visibleIds]))
      ),
      status: needAnyTts ? "voicing" : "rendering",
      stageMessage: needAnyTts
        ? `Переозвучиваем затронутые реплики (сцены ${diff.changedScenes.map((n) => n + 1).join(", ") || "1"})`
        : "Обновляем только субтитры и затронутый MP4 без вызова генерации видео",
      progressPercent: needAnyTts ? 60 : 82,
    });

    const ruWavPaths: string[] = [];
    const uzWavPaths: string[] = [];
    const sharedDurations: number[] = [];
    let addedTtsRu = 0;
    let addedTtsUz = 0;
    let reusedAssetsCount = 0;
    const speechEngines = new Set<string>();
    const voices = {
      ru: episodeVoicesFor(editRes.scenes, "ru", current.episodeVoices?.ru),
      uz: episodeVoicesFor(editRes.scenes, "uz", current.episodeVoices?.uz),
    };
    updateOrder(id, { episodeVoices: voices });

    for (let i = 0; i < editRes.scenes.length; i++) {
      const scene = editRes.scenes[i];
      const ruPath = voiceFile(orderDir, scene, "ru", i);
      const uzPath = voiceFile(orderDir, scene, "uz", i);

      let needRuSynth = ruChangedSet.has(i);
      let needUzSynth = uzChangedSet.has(i);

      if (!needRuSynth) {
        if (await fileExists(ruPath)) {
          reusedAssetsCount++;
        } else {
          needRuSynth = true;
        }
      }
      if (!needUzSynth) {
        if (await fileExists(uzPath)) {
          reusedAssetsCount++;
        } else {
          needUzSynth = true;
        }
      }

      if (needRuSynth) {
        addedTtsRu += await voiceScene(scene, "ru", ruPath, voices.ru, speechEngines);
        if (scene.editorialPanel) await tightenSpeechPauses(ruPath);
      }
      if (needUzSynth) {
        addedTtsUz += await voiceScene(scene, "uz", uzPath, voices.uz, speechEngines);
        if (scene.editorialPanel) await tightenSpeechPauses(uzPath);
      }

      const [ruDur, uzDur] = await Promise.all([
        getAudioDuration(ruPath),
        getAudioDuration(uzPath),
      ]);
      let sharedDur = computeSharedShotDuration({
        ruSeconds: ruDur,
        uzSeconds: uzDur,
        targetSeconds: scene.targetSeconds,
        ruHasSpeech: Boolean(scene.ruNarration.trim()),
        uzHasSpeech: Boolean(scene.uzNarration.trim()),
        minSeconds: slotMinSeconds(current, scene),
      });
      // A shot that ends on a drawn end frame takes the whole clip (whole
      // seconds), so the motion arrives at it on screen. Any other shot stays
      // short: the judge puts the best part of the clip on screen.
      const videoModelSpec = resolveWaveSpeedVideoModel(current.videoModel);
      if ((current.visualProvider ?? "gradio") === "wavespeed" && !scene.editorialPanel && videoModelSpec.durationRange && needsEndFrame(scene)) {
        sharedDur = clipSecondsFor(videoModelSpec, sharedDur);
      }
      scene.shotSeconds = sharedDur;
      scene.actualRuSeconds = Number(ruDur.toFixed(2));
      scene.actualUzSeconds = Number(uzDur.toFixed(2));
      await attachWordTimes(scene, ruPath, uzPath);

      ruWavPaths.push(ruPath);
      uzWavPaths.push(uzPath);
      sharedDurations.push(sharedDur);
    }
    if (editRes.scenes.some((s) => s.editorialPanel)) {
      // Same rule as the first voicing: the shot follows the speech.
      editorialShotSeconds(editRes.scenes, editRes.scenes.map((s) => ({ ru: s.actualRuSeconds ?? 0, uz: s.actualUzSeconds ?? 0 })))
        .forEach((d, k) => { sharedDurations[k] = d; editRes.scenes[k].shotSeconds = d; });
    }

    // If visual fields of a scene actually changed, invalidate that scene's visualAssets and re-run visual step cleanly
    if (diff.visualChanged) {
      let chainBroken = false;
      const nextScenes = editRes.scenes.map((sc, idx) => {
        const prev = current.scenes[idx];
        const changed =
          !prev ||
          prev.characterId !== sc.characterId ||
          prev.settingSheet !== sc.settingSheet ||
          prev.action !== sc.action ||
          prev.visualDirection !== sc.visualDirection;
        // A shot that inherited its start from a changed shot must be redrawn too.
        const inherits = sc.visualAssets?.continuity && sc.visualAssets.continuity !== "new";
        const invalidate = changed || (chainBroken && Boolean(inherits));
        chainBroken = invalidate;
        return invalidate ? { ...sc, visualAssets: undefined } : sc;
      });
      updateOrder(id, { scenes: nextScenes });
      const visualStatus = await generateOrderVisuals(id, current, defaultSpaceVisualService);
      if (visualStatus === "paused_quota" || visualStatus === "paused_review" || visualStatus === "paused_storyboard") {
        return;
      }
    }

    const latestOrder = ordersMap.get(id)!;
    const visualPath = path.join(orderDir, "visual_shared.mp4");
    const mergedRuAudioPath = path.join(orderDir, "merged_ru.wav");
    const mergedUzAudioPath = path.join(orderDir, "merged_uz.wav");
    const existingBedPath = path.join(orderDir, "sound_bed.wav");
    let soundBedPath = (await fileExists(existingBedPath)) ? existingBedPath : undefined;
    if (latestOrder.productionFormat === "illustrated") {
      // The first edit cut each language to its own speech; an edit re-cuts both
      // to one shared length, so the bed is rebuilt for it (library sounds and
      // the already paid music only — nothing new is bought).
      const names = await fs.readdir(orderDir).catch(() => [] as string[]);
      const musics = await Promise.all(names.filter((f) => /^music_.*\.wav$/u.test(f)).map(async (f) => ({ f, t: (await fs.stat(path.join(orderDir, f))).mtimeMs })));
      const musicPath = musics.sort((a, b) => b.t - a.t)[0]?.f;
      const bed = await renderSoundBed({
        orderDir, scenes: latestOrder.scenes, sceneDurations: sharedDurations, ambience: latestOrder.ambience,
        ambienceByShot: ambienceByShotOf(latestOrder), musicPath: musicPath ? path.join(orderDir, musicPath) : undefined, outName: "sound_bed_edit.wav",
      }).catch(() => undefined);
      soundBedPath = bed?.path ?? soundBedPath;
    }

    let needVisualRebuild = diff.visualChanged;
    if (!needVisualRebuild) {
      if (await fileExists(visualPath)) {
        reusedAssetsCount++;
      } else {
        needVisualRebuild = true;
      }
    }

    if (
      !needVisualRebuild &&
      (diff.ruAudioChangedScenes.length > 0 || diff.uzAudioChangedScenes.length > 0)
    ) {
      needVisualRebuild = true;
    }

    let visualHash = latestOrder.visualTrackHash;
    let visualModeLabel =
      latestOrder.outputs.ru?.visualModeLabel ||
      latestOrder.outputs.uz?.visualModeLabel;

    if (needVisualRebuild) {
      const sharedVisual = await renderSharedVisualTrack({
        orderDir,
        scenes: latestOrder.scenes,
        sceneDurations: sharedDurations,
      });
      visualHash = sharedVisual.visualHash;
      visualModeLabel = latestOrder.productionFormat === "illustrated" ? "Иллюстрированный монтаж" : sharedVisual.isAnimatic
        ? "аниматик"
        : sharedVisual.resolvedModes.includes("wan_first_last")
          ? "Wan First/Last"
          : "Wan Fast";
    }

    if (diff.ruAudioChangedScenes.length > 0 || needVisualRebuild) {
      await renderMergedLanguageAudio({
        orderDir,
        language: "ru",
        wavPaths: ruWavPaths,
        sceneDurations: sharedDurations,
        soundBedPath,
      });
    } else if (await fileExists(mergedRuAudioPath)) {
      reusedAssetsCount++;
    } else {
      await renderMergedLanguageAudio({
        orderDir,
        language: "ru",
        wavPaths: ruWavPaths,
        sceneDurations: sharedDurations,
        soundBedPath,
      });
    }

    if (diff.uzAudioChangedScenes.length > 0 || needVisualRebuild) {
      await renderMergedLanguageAudio({
        orderDir,
        language: "uz",
        wavPaths: uzWavPaths,
        sceneDurations: sharedDurations,
        soundBedPath,
      });
    } else if (await fileExists(mergedUzAudioPath)) {
      reusedAssetsCount++;
    } else {
      await renderMergedLanguageAudio({
        orderDir,
        language: "uz",
        wavPaths: uzWavPaths,
        sceneDurations: sharedDurations,
        soundBedPath,
      });
    }

    const ruMp4Path = path.join(orderDir, finalVideoName("ru"));
    const uzMp4Path = path.join(orderDir, finalVideoName("uz"));
    let needRuVideo = diff.ruVideoNeedsRender || needVisualRebuild;
    let needUzVideo = diff.uzVideoNeedsRender || needVisualRebuild;

    if (!needRuVideo) {
      if (await fileExists(ruMp4Path)) {
        reusedAssetsCount++;
      } else {
        needRuVideo = true;
      }
    }
    if (!needUzVideo) {
      if (await fileExists(uzMp4Path)) {
        reusedAssetsCount++;
      } else {
        needUzVideo = true;
      }
    }

    updateOrder(id, {
      scenes: [...latestOrder.scenes],
      visualTrackHash: visualHash,
      status: "rendering",
      stageMessage:
        !needRuVideo && needUzVideo
          ? "Пересобираем только узбекский MP4 (русский файл не изменён)"
          : "Пересобираем обновлённые MP4",
      progressPercent: 86,
    });

    const [ruProbe, uzProbe] = await Promise.all([
      needRuVideo
        ? muxLanguageVideoWithSubtitles({
            orderDir,
            language: "ru",
            title: editRes.titleRu,
            scenes: latestOrder.scenes,
            sceneDurations: sharedDurations,
            visualPath,
            mergedAudioPath: mergedRuAudioPath,
          }).then((r) => r.probe)
        : probeMedia(ruMp4Path),
      needUzVideo
        ? muxLanguageVideoWithSubtitles({
            orderDir,
            language: "uz",
            title: editRes.titleUz,
            scenes: latestOrder.scenes,
            sceneDurations: sharedDurations,
            visualPath,
            mergedAudioPath: mergedUzAudioPath,
          }).then((r) => r.probe)
        : probeMedia(uzMp4Path),
    ]);

    updateOrder(id, {
      status: "auditing",
      stageMessage: "Повторная проверка ОТК после правки",
      progressPercent: 94,
    });

    const latest = ordersMap.get(id)!;
    const auditRes = await runAuditSafely(
      latest,
      ruProbe.durationSec,
      uzProbe.durationSec,
      ruProbe.sizeBytes,
      uzProbe.sizeBytes,
      `${ruProbe.width}×${ruProbe.height}`,
      await extractAuditFrames({
        mp4Path: ruMp4Path,
        outDir: path.join(orderDir, "audit_frames"),
        sceneDurations: sharedDurations,
      }).catch(() => [])
    );

    const elapsedSec = Math.max(1, Math.round((Date.now() - startTime) / 1000));
    const versionTag = Date.now();

    const uzTextChanged =
      diff.uzAudioChangedScenes.length > 0 || diff.uzSubtitleChanged;
    updateOrder(id, {
      status: "completed",
      uzReview:
        uzTextChanged || !latest.uzReview
          ? { status: "pending", updatedAt: new Date().toISOString() }
          : latest.uzReview,
      stageMessage: !needRuVideo
        ? "Правка применена: обновлён только UZ, русский MP4 сохранён без изменений"
        : "Правка применена: выпуск обновлён",
      progressPercent: 100,
      audit: auditRes.report,
      cost: {
        ...withThinkingCost(withThinkingCost(latest.cost, editRes.usage, editRes.model), auditRes.usage),
        ttsCharactersRu: latest.cost.ttsCharactersRu + addedTtsRu,
        ttsCharactersUz: latest.cost.ttsCharactersUz + addedTtsUz,
        renderSeconds: latest.cost.renderSeconds + elapsedSec,
        reusedAssetsCount:
          (latest.cost.reusedAssetsCount ?? 0) + reusedAssetsCount,
        modelsUsed: Array.from(new Set([...latest.cost.modelsUsed, ...speechEngines])),
      },
      outputs: {
        ru: {
          language: "ru",
          ready: true,
          downloadUrl: needRuVideo
            ? `/api/orders/${id}/download/ru?v=${versionTag}`
            : current.outputs.ru?.downloadUrl ||
              `/api/orders/${id}/download/ru?v=${versionTag}`,
          subtitleUrl: needRuVideo
            ? `/api/orders/${id}/subtitles/ru?v=${versionTag}`
            : current.outputs.ru?.subtitleUrl ||
              `/api/orders/${id}/subtitles/ru?v=${versionTag}`,
          durationSec: Number(ruProbe.durationSec.toFixed(1)),
          width: ruProbe.width,
          height: ruProbe.height,
          sizeBytes: ruProbe.sizeBytes,
          sha256: ruProbe.sha256,
          visualModeLabel,
        },
        uz: {
          language: "uz",
          ready: true,
          downloadUrl: `/api/orders/${id}/download/uz?v=${versionTag}`,
          subtitleUrl: `/api/orders/${id}/subtitles/uz?v=${versionTag}`,
          durationSec: Number(uzProbe.durationSec.toFixed(1)),
          width: uzProbe.width,
          height: uzProbe.height,
          sizeBytes: uzProbe.sizeBytes,
          sha256: uzProbe.sha256,
          visualModeLabel,
        },
      },
      editHistory: [
        {
          id: `edit_${Date.now().toString(36)}`,
          instruction,
          appliedAt: new Date().toISOString(),
          summary: editRes.summary,
          changedScenes: diff.changedScenes,
          preservedRuVideo: !needRuVideo,
          preservedUzAudio: addedTtsUz === 0,
        },
        ...latest.editHistory,
      ],
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Ошибка при применении правки";
    updateOrder(id, {
      status: "failed",
      stageMessage: "Правка не применена",
      errorMessage: message,
    });
  } finally {
    activeRuns.delete(id);
    resumePendingRun(id);
  }
}
