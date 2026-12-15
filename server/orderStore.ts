// Orders of the one production flow (hybrid, Uzbek Latin by default).
// State lives in STUDIO_DATA_DIR/orders.json; each order's files in
// STUDIO_DATA_DIR/orders/<id>/. The run itself is server/hybridPipeline.ts;
// this module wires the real services into it and keeps the owner's stops.
import path from "node:path";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import crypto from "node:crypto";
import { studioDataDir } from "./libraryRoot.js";
import type { Language, Order, OrderStatus, Scene, VisualAssetRecord } from "./types.js";
import { contentKey, mediaEstimate, runHybrid, type HybridCtx, type Stop, type VoiceBackend } from "./hybridPipeline.js";
import { BROLL_LINE_MAX_SEC, TALK_LINE_SEC, applyPatch, checkpointVerdict, lineSeconds, patchChanges, scriptIssues, studioLanguage, toScenes, metaOf, writeBoard, type ScenePatch } from "./hybridScript.js";
import {
  DEFAULT_ORDER_IMAGE_MODEL, WAVESPEED_MUSIC_MODEL, defaultWaveSpeedVisualService, getWaveSpeedOrderCostMicros, imageCallRoom, callsShortfall, toWaveSpeedCostUsd,
} from "./waveSpeed.js";
import { claudeSpentUsd, priceUsage, type ThinkingUsage } from "./llm.js";
import { modelReadyImage, probeMedia, sha256Hex } from "./media.js";
import { speechSpanOf } from "./speechTrim.js";
import { clipDefects, episodeWarnings, exportWarnings, measureAudio, measureVideo } from "./mediaMeter.js";
import { convertMagiVoice, elevenLabsConfig, synthesizeBrollVoice, voiceSlot } from "./elevenLabs.js";
import { AMBIENCE, SFX, libraryDir } from "./sound.js";
import { captionText } from "./hybridRender.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const orders = new Map<string, Order>();
/** Statuses where no run is going on. */
export const STOP_STATUSES: OrderStatus[] = ["awaiting_script_approval", "awaiting_frames_approval", "completed", "failed"];
const running = new Set<string>();

const storePath = () => path.join(studioDataDir(), "orders.json");
export const orderDir = (id: string) => path.join(studioDataDir(), "orders", id);
export const orderVisualsDir = (id: string) => path.join(orderDir(id), "visuals");

let saveChain: Promise<void> = Promise.resolve();
function save(): Promise<void> {
  saveChain = saveChain.then(async () => {
    await fs.mkdir(studioDataDir(), { recursive: true });
    const tmp = `${storePath()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify([...orders.values()], null, 2));
    await fs.rename(tmp, storePath());
  }).catch((err) => console.error("orders.json:", err));
  return saveChain;
}

/** Resolves once every state change so far is on disk. */
export const flushOrders = (): Promise<void> => saveChain;

export async function initOrderStore(): Promise<void> {
  orders.clear();
  try {
    const list = JSON.parse(await fs.readFile(storePath(), "utf8")) as Order[];
    for (const o of list) {
      // No run survives a restart: the lock is released and a cut run waits for «Продолжить».
      o.inProgress = false;
      o.autoApprove ??= false;
      if (!STOP_STATUSES.includes(o.status)) {
        o.failedStatus = o.status;
        o.status = "failed";
        o.stageMessage = "Прервано перезапуском сервера — нажмите «Продолжить»: готовое переиспользуется.";
      }
      orders.set(o.id, o);
    }
  } catch { /* first start */ }
}

export const listOrders = (): Order[] => [...orders.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
export const getOrder = (id: string): Order | undefined => orders.get(id);
export const isRunning = (id: string): boolean => running.has(id);

function put(o: Order): void {
  orders.set(o.id, { ...o, updatedAt: new Date().toISOString() });
  void save();
}

function update(id: string, patch: Partial<Order>): Order {
  const o = orders.get(id);
  if (!o) throw Error("Заказ не найден");
  const next = { ...o, ...patch };
  put(next);
  return orders.get(id)!;
}

function log(id: string, message: string, level: "info" | "warn" | "error" = "info"): void {
  const o = orders.get(id);
  if (!o) return;
  put({ ...o, log: [...o.log.slice(-199), { at: new Date().toISOString(), level, message }] });
}

export function createOrder(p: { topic: string; theses?: string[]; coreMessage?: string; language?: Language; imageModel?: string; autoApprove?: boolean }): Order {
  const now = new Date();
  const id = `${now.toISOString().replace(/\D/g, "").slice(0, 12)}_${crypto.randomBytes(3).toString("hex")}`;
  const o: Order = {
    id, createdAt: now.toISOString(), updatedAt: now.toISOString(),
    topic: p.topic.trim(), theses: (p.theses ?? []).map((t) => t.trim()).filter(Boolean), coreMessage: (p.coreMessage ?? "").trim(),
    language: p.language ?? studioLanguage(), imageModel: p.imageModel ?? DEFAULT_ORDER_IMAGE_MODEL,
    status: "generating_script", stageMessage: "Сценарист начинает", progressPercent: 0,
    autoApprove: p.autoApprove === true, scriptApproved: false, storyboardApproved: false, scenes: [],
    cost: { claudeUsd: 0, wavespeedUsd: 0, elevenLabsChars: 0, totalUsd: 0 }, log: [],
  };
  put(o);
  return o;
}

export async function deleteOrder(id: string): Promise<boolean> {
  if (running.has(id) || !orders.delete(id)) return false;
  await save();
  await fs.rm(orderDir(id), { recursive: true, force: true });
  return true;
}

/** The real ElevenLabs slots (ready only with the key and the hero's voice_id). */
export const elevenLabsVoices: VoiceBackend = {
  slot: (speaker) => voiceSlot(speaker),
  tts: (p) => synthesizeBrollVoice(p),
  sts: (p) => convertMagiVoice(p),
  stsOn: () => elevenLabsConfig().stsOn,
};

/** The services of a live run; the simulator and the tests pass their own. */
export function liveCtx(id: string, overrides: Partial<HybridCtx> = {}): HybridCtx {
  const root = process.cwd();
  return {
    get: () => orders.get(id)!,
    update: (patch) => void update(id, patch),
    log: (m, level) => log(id, m, level),
    orderDir: orderDir(id), visualsDir: orderVisualsDir(id), root,
    visual: defaultWaveSpeedVisualService,
    addClaude: (usage: ThinkingUsage | undefined) => {
      if (!usage) return;
      const o = orders.get(id)!;
      update(id, { cost: { ...o.cost, claudeUsd: Number((o.cost.claudeUsd + (usage.usd ?? priceUsage(usage))).toFixed(4)) } });
    },
    prepareRef: (file) => modelReadyImage(file, path.join(studioDataDir(), "cache", "refs")),
    speechSpan: speechSpanOf,
    screenClip: async (file) => clipDefects(await measureVideo(file)),
    voices: elevenLabsVoices,
    music: async (seconds) => {
      const dest = path.join(orderDir(id), "music.mp3");
      if (fsSync.existsSync(dest)) return dest;
      const r = await defaultWaveSpeedVisualService.generateMusic({
        orderId: id, reservationKey: `${id}:music`, destPath: dest, durationSec: Math.min(90, Math.ceil(seconds)),
        tags: "warm minimal lo-fi, oud and soft synth pads, mid tempo, no vocals", prompt: "Background bed for a short dry-humour argument in Tashkent; quiet, no vocals.",
      }).catch((err) => { log(id, `Музыка не сделана (${(err as Error).message}) — ролик без музыки.`, "warn"); return undefined; });
      void WAVESPEED_MUSIC_MODEL;
      return r?.path;
    },
    ensureSounds: async (names) => {
      const still: string[] = [];
      for (const name of names) {
        const amb = name.startsWith("ambience_") ? AMBIENCE[name.slice(9)] : undefined;
        const prompt = amb ?? SFX[name];
        if (!prompt) { still.push(name); continue; }
        const dest = path.join(libraryDir(), `${name}.mp3`);
        const job = { orderId: id, reservationKey: `library:${name}`, destPath: dest, prompt, durationSec: amb ? 12 : 3 };
        await (amb ? defaultWaveSpeedVisualService.generateAmbienceLoop(job) : defaultWaveSpeedVisualService.generateSoundEffect(job)).catch(() => still.push(name));
      }
      return still;
    },
    checkImageRoom: async (needed) => {
      const room = await imageCallRoom(id);
      const short = callsShortfall({ needCalls: needed, doneByOrder: 0, leftCalls: room.left });
      if (short) throw Error(`Лимит картинок WaveSpeed: нужно ${short.needCalls}, осталось ${short.leftCalls} (WAVESPEED_MAX_IMAGE_CALLS). Ни один кадр не куплен.`);
    },
    syncCost: async () => {
      const ws = toWaveSpeedCostUsd(await getWaveSpeedOrderCostMicros(id));
      const o = orders.get(id)!;
      update(id, { cost: { ...o.cost, wavespeedUsd: ws, totalUsd: Number((ws + o.cost.claudeUsd).toFixed(4)) } });
    },
    probe: probeMedia,
    measureEpisode: async (file, cuts) => {
      const draft = process.env.STUDIO_DRAFT === "1";
      return [...episodeWarnings(await measureVideo(file), await measureAudio(file), cuts), ...(await exportWarnings(file, draft ? { w: 540, h: 960 } : { w: 1080, h: 1920 }))];
    },
    draft: process.env.STUDIO_DRAFT === "1",
    ...overrides,
  };
}

/**
 * Runs the order to its next stop in the background. One run per order: the
 * lock is taken synchronously, before anything awaits, so a double click or
 * two parallel requests can never start (and pay for) the same step twice.
 */
export function startRun(id: string, ctx: HybridCtx = liveCtx(id)): Promise<Stop | "failed"> {
  if (!acquire(id)) return Promise.reject(Error("Заказ уже в работе"));
  return runHybrid(ctx)
    .catch((err: Error) => {
      const o = orders.get(id)!;
      update(id, { status: "failed", failedStatus: o.status === "failed" ? o.failedStatus : o.status, errorMessage: err.message, stageMessage: `Остановлено: ${err.message}` });
      log(id, err.message, "error");
      return "failed" as const;
    })
    .finally(() => release(id));
}

function acquire(id: string): boolean {
  const o = orders.get(id);
  if (!o || running.has(id)) return false;
  running.add(id);
  update(id, { inProgress: true, errorMessage: undefined });
  return true;
}

function release(id: string): void {
  running.delete(id);
  if (orders.has(id)) update(id, { inProgress: false });
}

// ---------------------------------------------------------------------------
// The owner's stops and edits.

export function scriptCheck(o: Order) {
  return checkpointVerdict(scriptIssues(o.scenes, o.meta, o.language), o.meta?.ownerEdits ?? 0);
}

function must(id: string, status: OrderStatus | OrderStatus[], what: string): Order {
  const o = orders.get(id);
  if (!o) throw Error("Заказ не найден");
  if (running.has(id)) throw Error("Заказ уже в работе");
  if (![status].flat().includes(o.status)) throw Error(`${what}: заказ сейчас в состоянии «${o.status}»`);
  return o;
}

/** What the screen shows besides the order: the check, the media price, the subtitles as the viewer reads them. */
export function orderView(o: Order) {
  return {
    ...o,
    running: running.has(o.id),
    check: o.scenes.length ? scriptCheck(o) : undefined,
    mediaEstimate: o.scenes.length ? mediaEstimate(o.scenes, o.language) : undefined,
    captions: o.scenes.map((s) => captionText(s.line, o.language)),
    lineSec: o.scenes.map((s) => lineSeconds(s, o.language)),
    lineLimits: { talking: TALK_LINE_SEC, brollMax: BROLL_LINE_MAX_SEC },
  };
}

/**
 * The owner's unsaved edits as the studio would see them (stop 1): the same
 * check, line lengths and subtitles, nothing saved, nothing paid.
 */
export function previewScript(id: string, patches: Array<ScenePatch & { index: number }>) {
  const o = orders.get(id);
  if (!o) throw Error("Заказ не найден");
  let scenes = o.scenes;
  for (const { index, ...patch } of patches) if (scenes[index]) scenes = scenes.map((x, k) => (k === index ? applyPatch(x, patch, o.language) : x));
  const edits = patches.filter(({ index, ...patch }) => o.scenes[index] && patchChanges(o.scenes[index], patch, o.language)).length;
  const draft = { ...o, scenes, meta: o.meta ? { ...o.meta, ownerEdits: (o.meta.ownerEdits ?? 0) + edits } : o.meta };
  const view = orderView(draft);
  return { check: view.check, lineSec: view.lineSec, captions: view.captions, onScreen: scenes.map((s) => s.onScreen), emotion: scenes.map((s) => s.emotion) };
}

/**
 * Checkpoint 1 → frames. Blocking notes stop the approval unless the owner
 * edited the plan and overrides (never the hard ones). The status moves
 * before the run starts: a second click finds it taken.
 */
export function approveScript(id: string, override = false): Order {
  const o = must(id, "awaiting_script_approval", "Утверждение сценария");
  const v = scriptCheck(o);
  if (v.hard.length) throw Error(`Нельзя утвердить: ${v.hard.join(" ")}`);
  if (v.blocking.length && !(override && v.overridable)) throw Error(`Автопроверка: ${v.blocking.join(" ")}`);
  return update(id, { scriptApproved: true, status: "generating_frames", stageMessage: "Рисуем стартовые кадры", meta: { ...o.meta!, overriddenIssues: v.blocking.length ? v.blocking : undefined } });
}

/** Checkpoint 2 → clips, voices and the cut, with the approved frames. */
export function approveFrames(id: string): Order {
  const o = must(id, "awaiting_frames_approval", "Утверждение кадров");
  const missing = o.scenes.findIndex((s) => !s.frame);
  if (missing >= 0) throw Error(`Сцена ${missing + 1}: нет стартового кадра`);
  return update(id, { storyboardApproved: true, status: "generating_media", stageMessage: "Снимаем клипы" });
}

/** The owner's edits of the script (stop 1 only): lines, speaker, scene type, emotion, frame and motion descriptions. */
export function editScript(id: string, patches: Array<ScenePatch & { index: number }>): Order {
  const o = must(id, "awaiting_script_approval", "Правка сценария");
  let scenes = o.scenes;
  let changed = 0;
  for (const { index, ...patch } of patches) {
    const s = scenes[index];
    if (!s) throw Error(`Нет сцены ${index + 1}`);
    if (!patchChanges(s, patch, o.language)) continue;
    scenes = scenes.map((x, k) => (k === index ? applyPatch(x, patch, o.language) : x));
    changed++;
  }
  if (!changed) return o;
  return update(id, { scenes, meta: { ...o.meta!, ownerEdits: (o.meta?.ownerEdits ?? 0) + changed } });
}

/** A new script from scratch (stop 1): the writer runs again; the old scenes go. */
export function regenerateScript(id: string): Order {
  must(id, "awaiting_script_approval", "Новый сценарий");
  return update(id, { scenes: [], meta: undefined, title: undefined, costEstimate: undefined, status: "generating_script", stageMessage: "Сценарист пишет заново" });
}

/**
 * One frame again (stop 2), optionally with a new description; every other
 * frame stays as it is (its content key does not change).
 */
export function regenerateFrame(id: string, index: number, p: { visualPromptEn?: string; note?: string } = {}): Order {
  const o = must(id, "awaiting_frames_approval", "Перерисовка кадра");
  if (!o.scenes[index]) throw Error(`Нет сцены ${index + 1}`);
  const scenes = o.scenes.map((s, k) => (k !== index ? s : {
    ...applyPatch(s, { visualPromptEn: p.visualPromptEn }, o.language),
    redrawNote: p.note?.trim() || s.redrawNote,
    redraws: (s.redraws ?? 0) + 1,
  }));
  return update(id, { scenes, status: "generating_frames", stageMessage: `Перерисовываем кадр ${index + 1}` });
}

const run = promisify(execFile);

/** The owner's own picture as a scene's start frame (stop 2): fitted to 1080×1920, kept until the scene's description changes. */
export async function uploadFrame(id: string, index: number, bytes: Buffer): Promise<Order> {
  const o = must(id, "awaiting_frames_approval", "Замена кадра");
  const s = o.scenes[index];
  if (!s) throw Error(`Нет сцены ${index + 1}`);
  if (bytes.length < 100 || bytes.length > 12_000_000) throw Error("Нужна картинка PNG или JPEG до 12 МБ");
  if (!acquire(id)) throw Error("Заказ уже в работе");
  try {
    return await placeUpload(id, index, bytes);
  } finally {
    release(id);
  }
}

async function placeUpload(id: string, index: number, bytes: Buffer): Promise<Order> {
  const o = orders.get(id)!;
  const s = o.scenes[index];
  await fs.mkdir(orderVisualsDir(id), { recursive: true });
  const raw = path.join(orderVisualsDir(id), `upload-${String(index + 1).padStart(2, "0")}.src`);
  const dest = path.join(orderVisualsDir(id), `frame-${String(index + 1).padStart(2, "0")}-upload-${sha256Hex(bytes).slice(0, 10)}.png`);
  await fs.writeFile(raw, bytes);
  try {
    await run("ffmpeg", ["-y", "-v", "error", "-i", raw, "-vf", "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,format=rgb24", "-frames:v", "1", dest]);
  } catch {
    throw Error("Файл не читается как картинка");
  } finally {
    await fs.rm(raw, { force: true });
  }
  const info = await probeMedia(dest);
  const frame: VisualAssetRecord = {
    kind: "start_frame", localPath: dest, sha256: info.sha256, width: info.width, height: info.height, model: "owner-upload",
    prompt: s.visualPromptEn, source: "upload", createdAt: new Date().toISOString(), contentKey: contentKey(s, o.imageModel),
  };
  const scenes = o.scenes.map((x, k) => (k === index ? { ...x, frame, clip: undefined, speech: undefined } : x));
  log(id, `Сцена ${index + 1}: кадр заменён файлом владельца.`);
  return update(id, { scenes });
}

/**
 * A new take of one clip after the cut or a failure (paid). The approved
 * start frame is reused; the old take stays on disk.
 */
export function reshootScene(id: string, index: number): Order {
  const o = must(id, ["completed", "failed"], "Пересъёмка сцены");
  if (!o.storyboardApproved) throw Error("Пересъёмка — после утверждения кадров");
  if (!o.scenes[index]?.frame) throw Error(`Сцена ${index + 1}: нет утверждённого кадра`);
  const scenes: Scene[] = o.scenes.map((s, k) => (k === index ? { ...s, clip: undefined, speech: undefined, voice: s.shotMode === "talking_closeup" ? undefined : s.voice, reshoots: (s.reshoots ?? 0) + 1 } : s));
  return update(id, { scenes, status: "generating_media", stageMessage: `Переснимаем сцену ${index + 1}`, output: undefined });
}

/** «Продолжить» after a failure or a restart: the run picks up after the last kept stage. */
export function resumeOrder(id: string): Order {
  const o = must(id, "failed", "Продолжение");
  const status: OrderStatus = !o.scenes.length ? "generating_script" : !o.scriptApproved ? "awaiting_script_approval" : !o.storyboardApproved ? "generating_frames" : "generating_media";
  return update(id, { status, errorMessage: undefined, stageMessage: "Продолжаем с того же места" });
}

/** The writer revises the script by the owner's words (stop 1). */
export async function reviseScript(id: string, instruction: string): Promise<Order> {
  const o = must(id, "awaiting_script_approval", "Правка сценария словами");
  if (!acquire(id)) throw Error("Заказ уже в работе");
  try {
    const { board, usage, model } = await writeBoard(o, { scenes: o.scenes, meta: o.meta, instruction });
    const c = orders.get(id)!.cost;
    return update(id, { title: board.title, scenes: toScenes(board, o.language), meta: { ...metaOf(board), writerPasses: (o.meta?.writerPasses ?? 1) + 1 }, scriptModel: model, cost: { ...c, claudeUsd: Number((c.claudeUsd + usage.usd).toFixed(4)) } });
  } finally {
    release(id);
  }
}

export const studioClaudeSpentUsd = claudeSpentUsd;
