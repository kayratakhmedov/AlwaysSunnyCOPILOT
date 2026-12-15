// The studio's one production flow (owner's reform TZ, 2026-12-15):
//   writer (+ one automatic fix pass) → checkpoint 1 (script) →
//   one Nano Banana start frame per scene from assets/cast (alpha flattened,
//   ≤1536 px) → checkpoint 2 (storyboard) →
//   off-screen voices (ElevenLabs TTS, or a pending slot) →
//   one clip per scene: Wan 2.2 ultra-fast b-roll, MAGI-2 talking close-ups
//   that speak the line with their own voice →
//   speech measured in each talking clip (server/speechTrim.ts), the voice
//   recoloured by ElevenLabs STS when the slot is ready →
//   one ffmpeg cut (server/hybridRender.ts).
//
// Everything paid goes through the callbacks of HybridCtx, so the whole run
// is tested and simulated for $0.
import path from "node:path";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import type { CastId, Order, Scene, SceneVoice } from "./types.js";
import type { ThinkingUsage } from "./llm.js";
import type { WaveSpeedVisualService } from "./waveSpeed.js";
import { HYBRID_TALK_MODEL, HYBRID_BROLL_MODEL } from "./waveSpeed.js";
import {
  BROLL_CLIP_SEC, checkpointVerdict, estimate, fixInstruction, lineSeconds, metaOf, routeOf, scriptIssues, toScenes, writeBoard as defaultWriteBoard,
} from "./hybridScript.js";
import { CAST, frameReferences } from "./castRegistry.js";
import { ARCANE_NEGATIVE_EN, ARCANE_STYLE_EN, MAGI_STYLE_EN, UZ_TODAY_EN, WAN_NEGATIVE_EN, WAN_STYLE_ANCHOR_EN } from "./look.js";
import { MIN_SPEED, renderEpisode, BROLL_TAIL_SEC, BROLL_LEAD_SEC, gapIssues, type CutScene } from "./hybridRender.js";
import { libraryFile, missingSounds } from "./sound.js";
import { uzbekForSpeech } from "./uzbekScript.js";
import type { SpeechSpan } from "./speechTrim.js";

/** Where a run ends: an owner stop or the finished episode. */
export type Stop = "awaiting_script_approval" | "awaiting_frames_approval" | "completed";

/** What the off-screen and on-screen voices can do right now (ElevenLabs slots). */
export interface VoiceBackend {
  /** Slot of a hero: ready only with the key and the hero's voice_id. */
  slot(speaker: CastId): { ready: boolean; reason?: string };
  tts(p: { text: string; speaker: CastId; outPath: string; language: Order["language"] }): Promise<{ path: string; durationSec: number; chars: number; voiceId: string }>;
  sts(p: { clipPath: string; speaker: CastId; outPath: string }): Promise<{ path: string; durationSec: number; voiceId: string }>;
  /** Recolour MAGI-2's voice (off: ELEVENLABS_STS=off keeps the model's own voice). */
  stsOn?(): boolean;
}

export interface HybridCtx {
  get(): Order;
  update(patch: Partial<Order>): void;
  log(message: string, level?: "info" | "warn" | "error"): void;
  orderDir: string;
  visualsDir: string;
  /** Repository root (assets/cast, sound/library). */
  root: string;
  visual: Pick<WaveSpeedVisualService, "generateKeyframe" | "generateMotionClip">;
  writeBoard?: typeof defaultWriteBoard;
  addClaude(usage: ThinkingUsage | undefined, model: string): void;
  /** A cast picture ready for the models: alpha flattened on a neutral backdrop, ≤1536 px. */
  prepareRef(file: string): Promise<string>;
  /** Where the speech is in a talking clip (ffmpeg loudness, free). */
  speechSpan(clipPath: string): Promise<SpeechSpan>;
  /** Free screening of a clip: defects as text (frozen, black, cut inside). */
  screenClip?(file: string): Promise<string[]>;
  voices: VoiceBackend;
  music?(seconds: number): Promise<string | undefined>;
  /** Makes the missing library sounds (each once); returns the names still missing. */
  ensureSounds?(names: string[]): Promise<string[]>;
  /** Job cap before the first paid picture: all frames fit, or none is bought (throws). */
  checkImageRoom?(needed: number): Promise<void>;
  syncCost(): Promise<void>;
  render?: typeof renderEpisode;
  probe(file: string): Promise<{ durationSec: number; width: number; height: number; sizeBytes: number; sha256: string }>;
  /** Free checks of the finished file (black frames, silence, loudness, export preset) as owner-readable notes. */
  measureEpisode?(file: string, plannedCuts: number[]): Promise<string[]>;
  draft?: boolean;
}

const exists = (p?: string) => (p ? fs.stat(p).then(() => true, () => false) : Promise.resolve(false));
const n2 = (i: number) => String(i + 1).padStart(2, "0");

// ---------------------------------------------------------------------------
// Prompts (pure, tested).

/** What the start frame shows: the Arcane look, today's Uzbekistan (unless a metaphor), the heroes from their sheets. */
export function framePrompt(s: Scene): { prompt: string; captions: string[]; styleOnly: boolean } {
  const heroes = s.shotMode === "talking_closeup" ? [s.speaker] : s.onScreen;
  const refs = frameReferences({ shotMode: s.shotMode, speaker: s.speaker, emotion: s.emotion, onScreen: s.onScreen });
  const captions = refs.roles.map((r) => r.kind === "style"
    ? "Style reference only: copy the painterly brushwork, rim light and palette; do not draw this person."
    : r.kind === "emotion"
      ? `${CAST[r.id].labelEn}: face, ${s.emotion === "signature" ? "signature gesture" : `${s.emotion} expression`} and outfit to copy exactly.`
      : `${CAST[r.id].labelEn}: turnaround sheet, same face and outfit.`);
  const who = s.shotMode === "talking_closeup"
    ? `A vertical 9:16 chest-up close-up of ${CAST[s.speaker].labelEn} (${CAST[s.speaker].lookEn}), the only person in the frame, facing the camera, mouth closed, ${s.emotion} expression, inside the scene with natural light on the face.`
    : heroes.length
      ? `${heroes.map((h) => `${CAST[h].labelEn} (${CAST[h].lookEn})`).join(" and ")} drawn inside the scene exactly as on their sheets, in a wide or medium shot.`
      : "No main heroes in this frame; any passers-by stay small, in the distance or seen from behind.";
  const parts = [
    ARCANE_STYLE_EN,
    s.visualPromptEn.trim(),
    who,
    s.setting === "uzbekistan" ? UZ_TODAY_EN : "",
    "Vertical 9:16 composition, the main subject in the upper two thirds, no text, no letters, no logos, no stickers, no frames.",
  ];
  return { prompt: parts.filter(Boolean).join(" "), captions, styleOnly: refs.styleOnly };
}

/** MAGI-2: the hero speaks the line with the model's own voice (Uzbek apostrophes as plain ASCII for the model). */
export function magiPrompt(s: Scene, language: Order["language"]): string {
  const line = language === "uz" ? uzbekForSpeech(s.line).replace(/[ʻʼ‘’`]/g, "'") : s.line;
  const tongue = language === "uz" ? "natural, fluent Uzbek with a native Tashkent accent" : "natural, fluent Russian with a light Tashkent accent";
  const who = CAST[s.speaker].labelEn.replace(/^\w/, (c) => c.toUpperCase());
  return `${MAGI_STYLE_EN} ${who}, the only person in the frame, speaks to the camera in ${tongue}, saying exactly: "${line}" — ${s.motionPromptEn.trim()} From the very first frame the lips clearly form each syllable in sync with the voice; after the line the mouth closes and the face holds the expression. The background stays in place with gentle ambient motion.`;
}

/** Wan 2.2: one clear action, no talking, the painterly look kept. */
export function wanPrompt(s: Scene): string {
  return `${s.motionPromptEn.trim()} ${WAN_STYLE_ANCHOR_EN} Nobody talks; mouths stay closed.`;
}

export function contentKey(s: Scene, imageModel: string): string {
  return crypto.createHash("sha256").update(JSON.stringify([imageModel, s.shotMode, s.speaker, s.onScreen, s.emotion, s.setting, s.visualPromptEn, s.redrawNote ?? "", s.redraws ?? 0])).digest("hex").slice(0, 16);
}

/** Longest off-screen speech a 5 s b-roll can carry (slowed to MIN_SPEED, with the lead-in and the breath). */
export const BROLL_VOICE_MAX_SEC = Number((BROLL_CLIP_SEC / MIN_SPEED - BROLL_TAIL_SEC - BROLL_LEAD_SEC).toFixed(2));

/** The cut's view of a scene (pure, tested): talking = own (or recoloured) voice; b-roll = recording, or a silent pending slot. */
export function cutSceneOf(s: Scene, language: Order["language"], root: string): CutScene {
  if (!s.clip) throw Error(`Сцена ${s.index + 1}: нет клипа.`);
  const ambience = s.ambience ? libraryFile(`ambience_${s.ambience}`, path.join(root, "sound", "library")) : undefined;
  const sfx = (s.sfx ?? []).map((n) => libraryFile(n, path.join(root, "sound", "library"))).filter(Boolean) as string[];
  const base = { clipPath: s.clip.localPath, clipSec: s.clip.durationSec ?? BROLL_CLIP_SEC, line: s.line, ambiencePath: ambience, sfx };
  if (s.shotMode === "talking_closeup")
    return { ...base, mode: "talking_closeup", speech: s.speech, voicePath: s.voice?.status === "elevenlabs_sts" ? s.voice.path : undefined };
  const pending = s.voice?.status !== "elevenlabs_tts" || !s.voice.path;
  return { ...base, mode: "broll_motion", voicePath: pending ? undefined : s.voice!.path, voicePending: pending, lineSec: pending ? lineSeconds({ line: s.line }, language) : s.voice!.durationSec, speech: pending ? undefined : s.speech };
}

// ---------------------------------------------------------------------------
// The run.

function patchScene(ctx: HybridCtx, i: number, patch: Partial<Scene>): void {
  ctx.update({ scenes: ctx.get().scenes.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
}

async function writeScript(ctx: HybridCtx): Promise<void> {
  const order = ctx.get();
  const write = ctx.writeBoard ?? defaultWriteBoard;
  ctx.update({ status: "generating_script", stageMessage: "Сценарист пишет спор трёх героев", progressPercent: 5 });
  let { board, usage, model } = await write(order);
  ctx.addClaude(usage, model);
  let scenes = toScenes(board, order.language);
  let meta = { ...metaOf(board), writerPasses: 1 };
  const blocking = checkpointVerdict(scriptIssues(scenes, meta, order.language)).blocking;
  if (blocking.length) {
    ctx.log(`Автопроверка сценария: ${blocking.length} замечаний — один проход правки.`, "warn");
    const fixed = await write(order, { scenes, meta, instruction: fixInstruction(blocking) });
    ctx.addClaude(fixed.usage, fixed.model);
    board = fixed.board;
    scenes = toScenes(board, order.language);
    meta = { ...metaOf(board), writerPasses: 2 };
  }
  const missing = missingSounds(scenes, path.join(ctx.root, "sound", "library")).length;
  const est = estimate(scenes, order.language, { imageModelId: order.imageModel, missingSounds: missing, elevenLabsReady: scenes.every((s) => ctx.voices.slot(s.speaker).ready) });
  ctx.update({
    title: board.title, meta, scenes, scriptModel: model,
    costEstimate: { baseUsd: est.totalUsd, withReserveUsd: Number((est.totalUsd * 1.15).toFixed(2)), lines: est.lines, note: est.note },
  });
}

async function drawFrames(ctx: HybridCtx): Promise<void> {
  const order = ctx.get();
  const todo = order.scenes.filter((s) => !(s.frame && s.frame.contentKey === contentKey(s, order.imageModel)));
  if (todo.length && ctx.checkImageRoom) await ctx.checkImageRoom(todo.length);
  for (const [i, s] of order.scenes.entries()) {
    const key = contentKey(s, order.imageModel);
    if (s.frame && s.frame.contentKey === key && (await exists(s.frame.localPath))) continue;
    ctx.update({ status: "generating_frames", stageMessage: `Кадр ${i + 1} из ${order.scenes.length}`, progressPercent: 20 + Math.round((i / order.scenes.length) * 25) });
    const refs = frameReferences({ shotMode: s.shotMode, speaker: s.speaker, emotion: s.emotion, onScreen: s.onScreen }, ctx.root);
    const { prompt, captions } = framePrompt(s);
    const inputImages = await Promise.all(refs.paths.map(async (p, k) => ({ path: await ctx.prepareRef(p), caption: captions[k] })));
    const frame = await ctx.visual.generateKeyframe({
      kind: "start_frame", orderId: order.id, imageModelId: order.imageModel,
      reservationKey: `${order.id}:frame:${n2(i)}:${key}`,
      destPath: path.join(ctx.visualsDir, `frame-${n2(i)}-${key}.png`),
      inputImages, prompt, negativePrompt: ARCANE_NEGATIVE_EN, width: 1080, height: 1920,
      onLog: (m, l) => ctx.log(m, l),
    });
    patchScene(ctx, i, { frame: { ...frame, contentKey: key }, clip: undefined, speech: undefined, voice: s.shotMode === "broll_motion" ? s.voice : undefined });
    await ctx.syncCost();
  }
}

/** Off-screen lines: ElevenLabs when the hero's slot is ready, otherwise a pending slot (silent, captioned). */
async function voiceBroll(ctx: HybridCtx): Promise<void> {
  const order = ctx.get();
  const tooLong: string[] = [];
  for (const [i, s] of order.scenes.entries()) {
    if (s.shotMode !== "broll_motion") continue;
    if (s.voice?.text === s.line && s.voice.status === "elevenlabs_tts" && (await exists(s.voice.path))) continue;
    const slot = ctx.voices.slot(s.speaker);
    let voice: SceneVoice;
    if (!slot.ready) {
      voice = { status: "pending_elevenlabs", text: s.line, durationSec: lineSeconds({ line: s.line }, order.language), note: slot.reason };
    } else {
      ctx.update({ status: "generating_media", stageMessage: `Закадр ${i + 1}: ElevenLabs`, progressPercent: 50 });
      try {
        const r = await ctx.voices.tts({ text: order.language === "uz" ? uzbekForSpeech(s.line) : s.line, speaker: s.speaker, language: order.language, outPath: path.join(ctx.orderDir, "voice", `vo-${n2(i)}.mp3`) });
        // The recording's own leading and trailing silence is not speech: the cut and the fit check use the measured span.
        const span = await ctx.speechSpan(r.path);
        const speechSec = Number((span.end - span.start).toFixed(3));
        voice = { status: "elevenlabs_tts", path: r.path, durationSec: speechSec, voiceId: r.voiceId, text: s.line };
        patchScene(ctx, i, { speech: span });
        ctx.update({ cost: { ...ctx.get().cost, elevenLabsChars: ctx.get().cost.elevenLabsChars + r.chars } });
        if (speechSec > BROLL_VOICE_MAX_SEC) tooLong.push(`Сцена ${i + 1}: закадр ${speechSec.toFixed(2)} с не помещается в b-roll ${BROLL_CLIP_SEC} с (предел ${BROLL_VOICE_MAX_SEC} с) — сократите реплику или разделите на два b-roll.`);
      } catch (err) {
        ctx.log(`Сцена ${i + 1}: ElevenLabs не ответил (${(err as Error).message}) — слот ждёт голоса.`, "warn");
        voice = { status: "pending_elevenlabs", text: s.line, durationSec: lineSeconds({ line: s.line }, order.language), note: (err as Error).message };
      }
    }
    patchScene(ctx, i, { voice });
  }
  if (tooLong.length) throw Error(tooLong.join(" "));
  const pending = ctx.get().scenes.filter((s) => s.voice?.status === "pending_elevenlabs").length;
  if (pending) ctx.log(`Закадр: ${pending} слотов ждут голосов ElevenLabs (ключ и voice_id героев) — в этой сборке тишина и субтитры.`, "warn");
}

async function shootClips(ctx: HybridCtx): Promise<void> {
  const order = ctx.get();
  for (const [i, s] of order.scenes.entries()) {
    if (s.clip && (await exists(s.clip.localPath))) continue;
    if (!s.frame) throw Error(`Сцена ${i + 1}: нет стартового кадра.`);
    const talking = s.shotMode === "talking_closeup";
    const route = routeOf(s.shotMode, lineSeconds(s, order.language));
    ctx.update({ status: "generating_media", stageMessage: `Клип ${i + 1} из ${order.scenes.length}: ${talking ? "MAGI-2" : "Wan 2.2"}`, progressPercent: 55 + Math.round((i / order.scenes.length) * 30) });
    const take = (s.reshoots ?? 0) + 1;
    const refs = talking ? frameReferences({ shotMode: s.shotMode, speaker: s.speaker, emotion: s.emotion, onScreen: s.onScreen }, ctx.root).paths : [];
    const clip = await ctx.visual.generateMotionClip({
      orderId: order.id, videoModelId: talking ? HYBRID_TALK_MODEL : HYBRID_BROLL_MODEL,
      reservationKey: `${order.id}:clip:${n2(i)}:${s.frame.contentKey}:take${take}`,
      destPath: path.join(ctx.visualsDir, `clip-${n2(i)}-take${take}.mp4`),
      startFramePath: s.frame.localPath,
      referenceImagePaths: talking ? [s.frame.localPath, ...(await Promise.all(refs.slice(1).map((p) => ctx.prepareRef(p))))] : undefined,
      prompt: talking ? magiPrompt(s, order.language) : wanPrompt(s),
      negativePrompt: talking ? ARCANE_NEGATIVE_EN : WAN_NEGATIVE_EN,
      durationSeconds: route.seconds, withAudio: talking,
      onLog: (m, l) => ctx.log(m, l),
    });
    const warnings = ctx.screenClip ? await ctx.screenClip(clip.localPath) : [];
    if (warnings.length) ctx.log(`Клип ${i + 1}: ${warnings.join("; ")}`, "warn");
    patchScene(ctx, i, { clip, clipWarnings: warnings, speech: undefined, ...(talking ? { voice: undefined } : {}) });
    await ctx.syncCost();
  }
}

/** Talking clips: where the speech is (for the trim) and the series voice when ElevenLabs is ready. */
async function voiceTalking(ctx: HybridCtx): Promise<void> {
  for (const [i, s] of ctx.get().scenes.entries()) {
    if (s.shotMode !== "talking_closeup" || !s.clip) continue;
    let speech = s.speech ?? (await ctx.speechSpan(s.clip.localPath));
    let voice: SceneVoice = s.voice ?? { status: "native_magi", text: s.line };
    if (voice.status !== "elevenlabs_sts" || !(await exists(voice.path))) {
      voice = { status: "native_magi", text: s.line, durationSec: Number((speech.end - speech.start).toFixed(3)) };
      if (ctx.voices.slot(s.speaker).ready && (ctx.voices.stsOn?.() ?? true)) {
        try {
          const r = await ctx.voices.sts({ clipPath: s.clip.localPath, speaker: s.speaker, outPath: path.join(ctx.orderDir, "voice", `talk-${n2(i)}.wav`) });
          voice = { status: "elevenlabs_sts", path: r.path, durationSec: r.durationSec, voiceId: r.voiceId, text: s.line };
          // Timing stays the clip's (the lips); the level is the recoloured voice's, which is what the cut plays.
          const recoloured = await ctx.speechSpan(r.path);
          speech = { ...speech, levelDb: recoloured.levelDb };
        } catch (err) {
          ctx.log(`Сцена ${i + 1}: перекраска голоса не удалась (${(err as Error).message}) — в ролике голос MAGI-2.`, "warn");
        }
      }
    }
    patchScene(ctx, i, { speech, voice });
  }
}

async function renderOrder(ctx: HybridCtx): Promise<void> {
  const order = ctx.get();
  ctx.update({ status: "rendering", stageMessage: "Монтаж: обрезка пауз, субтитры, звук", progressPercent: 90 });
  const names = missingSounds(order.scenes, path.join(ctx.root, "sound", "library"));
  if (names.length && ctx.ensureSounds) {
    const still = await ctx.ensureSounds(names);
    if (still.length) ctx.log(`Без звуков: ${still.join(", ")}.`, "warn");
  }
  const scenes = ctx.get().scenes.map((s) => cutSceneOf(s, order.language, ctx.root));
  const music = ctx.music ? await ctx.music(scenes.reduce((a, s) => a + (s.mode === "talking_closeup" ? 6 : BROLL_CLIP_SEC), 0)) : undefined;
  const out = await (ctx.render ?? renderEpisode)({ orderDir: ctx.orderDir, scenes, language: order.language, musicPath: music, draft: ctx.draft });
  for (const n of gapIssues(out.pieces)) ctx.log(`Монтаж: ${n}`, "warn");
  const facts = await ctx.probe(out.path);
  if (ctx.measureEpisode) {
    const cuts = out.pieces.slice(1).map((p) => p.at);
    const notes = await ctx.measureEpisode(out.path, cuts);
    const pendingSilence = ctx.get().scenes.some((s) => s.voice?.status === "pending_elevenlabs");
    for (const n of notes) ctx.log(`Готовый ролик: ${n}${pendingSilence && /тишина/.test(n) ? " (ожидаемо: закадр ждёт ElevenLabs)" : ""}`, "warn");
  }
  const voicePending = ctx.get().scenes.filter((s) => s.voice?.status === "pending_elevenlabs").length;
  await ctx.syncCost();
  ctx.update({
    status: "completed", progressPercent: 100, lastStage: "media",
    stageMessage: voicePending ? `Готово. ${voicePending} закадровых реплик ждут голосов ElevenLabs.` : "Готово.",
    output: {
      ready: true, language: order.language,
      downloadUrl: `/api/hybrid/orders/${order.id}/download`, subtitleUrl: `/api/hybrid/orders/${order.id}/subtitles`,
      durationSec: facts.durationSec, width: facts.width, height: facts.height, sizeBytes: facts.sizeBytes, sha256: facts.sha256, voicePending,
    },
  });
}

/**
 * Runs the order to the next owner's stop. Nothing paid starts before the
 * script is approved, and no clip before every start frame is approved
 * (unless the order runs in full automatic mode).
 */
export async function runHybrid(ctx: HybridCtx): Promise<Stop> {
  await fs.mkdir(ctx.visualsDir, { recursive: true });
  await fs.mkdir(path.join(ctx.orderDir, "voice"), { recursive: true });
  if (!ctx.get().scenes.length) await writeScript(ctx);
  if (!ctx.get().scriptApproved && ctx.get().autoApprove) autoApproveScript(ctx);
  if (!ctx.get().scriptApproved) {
    ctx.update({ status: "awaiting_script_approval", lastStage: "script", stageMessage: "Сценарий и смета ждут вашего решения", progressPercent: 15 });
    return "awaiting_script_approval";
  }
  ctx.update({ status: "generating_frames", lastStage: "script" });
  await drawFrames(ctx);
  if (!ctx.get().storyboardApproved && ctx.get().autoApprove) ctx.update({ storyboardApproved: true });
  if (!ctx.get().storyboardApproved) {
    const media = mediaEstimate(ctx.get().scenes, ctx.get().language);
    ctx.update({ status: "awaiting_frames_approval", lastStage: "frames", stageMessage: `Кадры ждут вашего решения. Видео и звук ≈ $${media.totalUsd.toFixed(2)}`, progressPercent: 48 });
    return "awaiting_frames_approval";
  }
  ctx.update({ status: "generating_media", lastStage: "frames" });
  await voiceBroll(ctx);
  await shootClips(ctx);
  await voiceTalking(ctx);
  await renderOrder(ctx);
  return "completed";
}

/**
 * Full automatic mode approves the script only when the studio's own check
 * finds nothing blocking: known waste is never bought, the order stops for
 * the owner instead.
 */
function autoApproveScript(ctx: HybridCtx): void {
  const o = ctx.get();
  const blocking = checkpointVerdict(scriptIssues(o.scenes, o.meta, o.language)).blocking;
  if (blocking.length) {
    ctx.log(`Полный автомат остановлен на сценарии: ${blocking.join(" ")}`, "warn");
    return;
  }
  ctx.update({ scriptApproved: true });
}

/**
 * The price of the video step the owner approves with the frames (pure,
 * tested): clips still to shoot and the music; clips already made are free.
 */
export function mediaEstimate(scenes: Scene[], language: Order["language"]): { lines: Array<{ label: string; usd: number }>; totalUsd: number } {
  const todo = scenes.filter((s) => !s.clip);
  const lines = estimate(todo, language).lines.filter((l) => /B-roll|Говорящие|музыка/i.test(l.label) && l.usd > 0);
  return { lines, totalUsd: Number(lines.reduce((a, l) => a + l.usd, 0).toFixed(2)) };
}
