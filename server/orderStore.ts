// Orders of the one production flow (hybrid, Uzbek Latin by default).
// State lives in STUDIO_DATA_DIR/orders.json; each order's files in
// STUDIO_DATA_DIR/orders/<id>/. The run itself is server/hybridPipeline.ts;
// this module wires the real services into it and keeps the owner's stops.
import path from "node:path";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import crypto from "node:crypto";
import { studioDataDir } from "./libraryRoot.js";
import type { Language, Order, Scene } from "./types.js";
import { runHybrid, type HybridCtx, type Stop, type VoiceBackend } from "./hybridPipeline.js";
import { applyPatch, checkpointVerdict, patchChanges, scriptIssues, studioLanguage, toScenes, metaOf, writeBoard, type ScenePatch } from "./hybridScript.js";
import {
  DEFAULT_ORDER_IMAGE_MODEL, WAVESPEED_MUSIC_MODEL, defaultWaveSpeedVisualService, getWaveSpeedOrderCostMicros, imageCallRoom, callsShortfall, toWaveSpeedCostUsd,
} from "./waveSpeed.js";
import { claudeSpentUsd, priceUsage, type ThinkingUsage } from "./llm.js";
import { modelReadyImage, probeMedia } from "./media.js";
import { speechSpanOf } from "./speechTrim.js";
import { clipDefects, episodeWarnings, exportWarnings, measureAudio, measureVideo } from "./mediaMeter.js";
import { convertMagiVoice, elevenLabsConfig, synthesizeBrollVoice, voiceSlot } from "./elevenLabs.js";
import { AMBIENCE, SFX, libraryDir } from "./sound.js";

const orders = new Map<string, Order>();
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

export async function initOrderStore(): Promise<void> {
  orders.clear();
  try {
    const list = JSON.parse(await fs.readFile(storePath(), "utf8")) as Order[];
    for (const o of list) {
      // A run cut by a restart waits for the owner's «продолжить».
      if (!["completed", "failed", "script_ready", "storyboard_ready"].includes(o.status)) o.stageMessage = `${o.stageMessage} (прервано перезапуском — нажмите «Продолжить»)`;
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

export function createOrder(p: { topic: string; theses?: string[]; coreMessage?: string; language?: Language; imageModel?: string }): Order {
  const now = new Date();
  const id = `${now.toISOString().replace(/\D/g, "").slice(0, 12)}_${crypto.randomBytes(3).toString("hex")}`;
  const o: Order = {
    id, createdAt: now.toISOString(), updatedAt: now.toISOString(),
    topic: p.topic.trim(), theses: (p.theses ?? []).map((t) => t.trim()).filter(Boolean), coreMessage: (p.coreMessage ?? "").trim(),
    language: p.language ?? studioLanguage(), imageModel: p.imageModel ?? DEFAULT_ORDER_IMAGE_MODEL,
    status: "queued", stageMessage: "В очереди", progressPercent: 0,
    scriptApproved: false, storyboardApproved: false, scenes: [],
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

/** Runs the order to its next stop in the background (one run per order). */
export function startRun(id: string, ctx: HybridCtx = liveCtx(id)): Promise<Stop | "failed"> {
  if (running.has(id)) return Promise.resolve("failed");
  running.add(id);
  return runHybrid(ctx)
    .catch((err: Error) => {
      update(id, { status: "failed", errorMessage: err.message, stageMessage: `Остановлено: ${err.message}` });
      log(id, err.message, "error");
      return "failed" as const;
    })
    .finally(() => running.delete(id));
}

// ---------------------------------------------------------------------------
// The owner's stops and edits.

export function scriptCheck(o: Order) {
  return checkpointVerdict(scriptIssues(o.scenes, o.meta, o.language), o.meta?.ownerEdits ?? 0);
}

/** Checkpoint 1: blocking notes stop the approval unless the owner edited the plan and overrides (never the hard ones). */
export function approveScript(id: string, override = false): Order {
  const o = getOrder(id);
  if (!o) throw Error("Заказ не найден");
  if (o.status !== "script_ready") throw Error("Сценарий сейчас не ждёт утверждения");
  const v = scriptCheck(o);
  if (v.hard.length) throw Error(`Нельзя утвердить: ${v.hard.join(" ")}`);
  if (v.blocking.length && !(override && v.overridable)) throw Error(`Автопроверка: ${v.blocking.join(" ")}`);
  return update(id, { scriptApproved: true, meta: { ...o.meta!, overriddenIssues: v.blocking.length ? v.blocking : undefined } });
}

export function approveStoryboard(id: string): Order {
  const o = getOrder(id);
  if (!o || o.status !== "storyboard_ready") throw Error("Раскадровка сейчас не ждёт утверждения");
  return update(id, { storyboardApproved: true });
}

/** The owner's edit of a scene before approval (a changed prompt redraws its frame later). */
export function editScene(id: string, index: number, patch: ScenePatch): Order {
  const o = getOrder(id);
  if (!o) throw Error("Заказ не найден");
  if (o.scriptApproved && (patch.line !== undefined || patch.motionPromptEn !== undefined) && o.status !== "storyboard_ready") throw Error("Сценарий уже утверждён");
  const s = o.scenes[index];
  if (!s) throw Error("Нет такой сцены");
  if (!patchChanges(s, patch, o.language)) return o;
  const scenes = o.scenes.map((x, k) => (k === index ? applyPatch(x, patch, o.language) : x));
  return update(id, { scenes, meta: { ...o.meta!, ownerEdits: (o.meta?.ownerEdits ?? 0) + 1 } });
}

/** Redraw one frame with the owner's note (before the storyboard is approved). */
export function redrawFrame(id: string, index: number, note: string): Order {
  const o = getOrder(id);
  if (!o || o.status !== "storyboard_ready") throw Error("Перерисовка — только на раскадровке");
  const scenes = o.scenes.map((s, k) => (k === index ? { ...s, redrawNote: note.trim(), redraws: (s.redraws ?? 0) + 1 } : s));
  return update(id, { scenes });
}

/** A new take of one clip (paid; the old take stays on disk). */
export function reshootScene(id: string, index: number): Order {
  const o = getOrder(id);
  if (!o || !["completed", "failed"].includes(o.status)) throw Error("Пересъёмка — после сборки");
  const scenes: Scene[] = o.scenes.map((s, k) => (k === index ? { ...s, clip: undefined, speech: undefined, voice: s.shotMode === "talking_closeup" ? undefined : s.voice, reshoots: (s.reshoots ?? 0) + 1 } : s));
  return update(id, { scenes, status: "filming", output: undefined });
}

/** The writer revises the script by the owner's words (before approval). */
export async function reviseScript(id: string, instruction: string): Promise<Order> {
  const o = getOrder(id);
  if (!o || o.status !== "script_ready") throw Error("Правка сценария — до утверждения");
  const { board, usage, model } = await writeBoard(o, { scenes: o.scenes, meta: o.meta, instruction });
  const c = o.cost;
  return update(id, { title: board.title, scenes: toScenes(board, o.language), meta: { ...metaOf(board), writerPasses: (o.meta?.writerPasses ?? 1) + 1 }, scriptModel: model, cost: { ...c, claudeUsd: Number((c.claudeUsd + usage.usd).toFixed(4)) } });
}

export const studioClaudeSpentUsd = claudeSpentUsd;
