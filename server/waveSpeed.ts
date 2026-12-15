import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { studioDataDir } from "./libraryRoot.js";
import { probeMedia, sha256Hex } from "./media.js";
import type { VisualAssetRecord } from "./types.js";

/** Hybrid b-roll and talking close-ups: the only two video models of the studio. */
export const HYBRID_BROLL_MODEL = "wavespeed-ai/wan-2.2/i2v-720p-ultra-fast";
export const HYBRID_TALK_MODEL = "sand-ai/magi-2/reference-to-video";
/** Library room tones and object sounds (made once, kept in sound/library). */
export const WAVESPEED_AMBIENCE_MODEL = "elevenlabs/sound-effects-v3";
/** Background music from a text brief: ACE-Step first ($0.0003/s), Sonilo as the fallback. */
export const WAVESPEED_MUSIC_MODEL = "wavespeed-ai/ace-step-1.5";
export const WAVESPEED_MUSIC_FALLBACK_MODEL = "sonilo/text-to-music";
const AUDIO_MODEL_IDS = new Set([WAVESPEED_AMBIENCE_MODEL, WAVESPEED_MUSIC_MODEL, WAVESPEED_MUSIC_FALLBACK_MODEL]);
export const WAVESPEED_BUDGET_MICROS = 230_000;

export interface VideoModelInputParams {
  image: string;
  lastImage?: string;
  /** Uploaded reference images (portraits, master frame) for models that take them. */
  referenceImages?: string[];
  /** Clip length in seconds, for models with a duration range. */
  durationSec?: number;
  prompt: string;
  negativePrompt?: string;
  seed: number;
  cameraFixed?: boolean;
  withAudio?: boolean;
  /** Uploaded recording of the shot's line: the clip's lips follow it. */
  voiceAudio?: string;
}

export interface WaveSpeedVideoModel {
  id: string;
  label: string;
  /** Model accepts a last frame (first-last-frame interpolation). */
  supportsLastImage: boolean;
  /** Model refuses to run without a last frame. */
  requiresLastImage?: boolean;
  /** Clip length the model produces with our input (seconds). */
  clipSeconds: number;
  /** Quote for one 5-second clip on 2026-12-01 (estimate only; live price is asked before each job). */
  approxPriceUsd: number;
  /** Shortest and longest clip the model makes; the clip then lasts as long as the shot. */
  durationRange?: [number, number];
  /** Only these clip lengths exist (e.g. Wan ultra-fast: 5 or 8 s); the shortest that covers the shot is asked for. */
  durationChoices?: number[];
  /** Reference images (portraits, master frame) accepted besides the first and last frame. */
  maxReferenceImages?: number;
  /** Per-second and per-reference price, for estimates of variable-length clips. */
  pricePerSecondUsd?: number;
  pricePerReferenceUsd?: number;
  /** Takes the shot's voice recording and moves the lips to it. */
  supportsVoiceAudio?: boolean;
  buildInput(p: VideoModelInputParams): Record<string, unknown>;
}

/** Clip length to ask for: the shot's length rounded up, within the model's range. */
export function clipSecondsFor(model: WaveSpeedVideoModel, desiredSec?: number): number {
  const want = Math.ceil((desiredSec ?? model.clipSeconds) - 0.05);
  if (model.durationChoices?.length) {
    const sorted = [...model.durationChoices].sort((a, b) => a - b);
    return sorted.find((c) => c >= want) ?? sorted[sorted.length - 1];
  }
  if (!model.durationRange) return model.clipSeconds;
  const [min, max] = model.durationRange;
  return Math.max(min, Math.min(max, want));
}

/** Estimated price of one clip of the given length with the given number of references (a voice recording counts as one). */
export function estimateClipPriceUsd(model: WaveSpeedVideoModel, seconds: number, references = 0): number {
  if (model.pricePerSecondUsd === undefined) return model.approxPriceUsd;
  return model.pricePerSecondUsd * seconds + (model.pricePerReferenceUsd ?? 0) * references;
}

/**
 * Wan's authors publish its negative list in Chinese, and Wan reads it best
 * that way. The studio's own lists are English; the Chinese part is added
 * here, in the Wan adapter, and nowhere else.
 */
const WAN_NEGATIVE_ZH = "色彩暗淡, 灰暗, 过曝, 静态, 细节模糊不清, 字幕, 水印, 签名, 边框, 画框, 多余的手指, 画得不好的手部, 畸形的脸部, 静止不动的画面, 杂乱的背景, 人物变形";

export function wanNegative(negative?: string): string {
  return [WAN_NEGATIVE_ZH, negative?.trim()].filter(Boolean).join(", ");
}

/**
 * Video models checked against the live WaveSpeed catalog (GET /api/v3/models,
 * 2026-12-01). Prices are 5-second quotes from POST /model/price on that date;
 * the code still asks for the live price before every job.
 */
export const WAVESPEED_VIDEO_MODELS: Record<string, WaveSpeedVideoModel> = {
  // Hybrid b-roll (owner, 2026-12-14): $0.02/s, 5 or 8 s only (catalog schema 2026-12-14).
  "wavespeed-ai/wan-2.2/i2v-720p-ultra-fast": {
    approxPriceUsd: 0.1,
    id: "wavespeed-ai/wan-2.2/i2v-720p-ultra-fast",
    label: "Wan 2.2 720p ultra-fast ($0.02/с, 5 или 8 с)",
    supportsLastImage: true,
    clipSeconds: 5,
    durationRange: [5, 8],
    durationChoices: [5, 8],
    pricePerSecondUsd: 0.02,
    buildInput: (p) => ({
      image: p.image,
      ...(p.lastImage ? { last_image: p.lastImage } : {}),
      prompt: p.prompt,
      negative_prompt: wanNegative(p.negativePrompt),
      duration: (p.durationSec ?? 5) > 5 ? 8 : 5,
      seed: p.seed,
    }),
  },
  // Talking close-ups: reference-to-video at 1080p, $0.08/s, 4–30 s. The start
  // frame is @Image1; the hero speaks the Uzbek line in the prompt with MAGI's
  // own voice (generate_audio), no recording goes in. No negative list.
  "sand-ai/magi-2/reference-to-video": {
    approxPriceUsd: 0.4,
    id: "sand-ai/magi-2/reference-to-video",
    label: "MAGI-2 1080p, говорящий план ($0.08/с)",
    supportsLastImage: false,
    clipSeconds: 5,
    durationRange: [4, 30],
    pricePerSecondUsd: 0.08,
    maxReferenceImages: 4,
    supportsVoiceAudio: true,
    buildInput: (p) => ({
      prompt: p.prompt,
      images: [p.image, ...(p.referenceImages ?? [])],
      ...(p.voiceAudio ? { audios: [p.voiceAudio] } : {}),
      aspect_ratio: "9:16",
      duration: Math.max(4, Math.min(30, Math.round(p.durationSec ?? 5))),
      generate_audio: true,
    }),
  },
};

export const DEFAULT_WAVESPEED_VIDEO_MODEL = HYBRID_BROLL_MODEL;

export interface WaveSpeedImageModel {
  id: string;
  label: string;
  maxImages: number;
  /** Quote per image on 2026-12-01 (estimate only). */
  approxPriceUsd: number;
  buildInput(p: { prompt: string; images: string[]; seed: number; width: number; height: number }): Record<string, unknown>;
  /** Estimate for one image at this size with this many reference images (approxPriceUsd when absent). */
  priceUsd?(p: { width: number; height: number; refs: number }): number;
}

/**
 * Nano Banana output tier for a requested size. Frame-size requests (≤ 1920
 * long side: keyframes of the animated format) keep 1k as in every pilot; a
 * request above the frame (the illustrated camera canvas, 1.5×) gets 2k
 * (1536×2752), anything larger 4k.
 */
export function nanoBananaResolution(width: number, height: number): "1k" | "2k" | "4k" {
  const long = Math.max(width, height);
  return long <= 1920 * 1.05 ? "1k" : long <= 2752 * 1.05 ? "2k" : "4k";
}

/** Estimate for one image (the ledger always reserves the live quote; this is for the order's estimate). */
export function estimateImagePriceUsd(model: WaveSpeedImageModel, p: { width: number; height: number; refs: number }): number {
  return model.priceUsd ? model.priceUsd(p) : model.approxPriceUsd;
}

/**
 * A 4xx answer to a submitted job: only a money answer is a balance problem;
 * a refused request body (size, field, model) is the task's own fault and says why.
 */
export function submitRejection(status: number, message?: string): { text: string; kind: "balance" | "task" } {
  if (/top-?up/i.test(message ?? ""))
    return { kind: "balance", text: "WaveSpeed требует пополнить счёт: пробные кредиты не работают через API. Пополните счёт на wavespeed.ai/top-up и нажмите «Продолжить» — заказ продолжится с этого шага." };
  if (status === 402 || /insufficient (?:balance|credit|fund)/i.test(message ?? ""))
    return { kind: "balance", text: "WaveSpeed отклонил задание: недостаточно доступного баланса/бонуса; резерв освобождён, повтор не выполнялся." };
  return { kind: "task", text: `WaveSpeed отклонил задание (HTTP ${status}: ${(message ?? "").slice(0, 200)}); резерв освобождён, повтор не выполнялся.` };
}

export const WAVESPEED_IMAGE_MODELS: Record<string, WaveSpeedImageModel> = {
  "google/nano-banana-2.1/edit": {
    approxPriceUsd: 0.0396,
    id: "google/nano-banana-2.1/edit",
    label: "Nano Banana 2.1 ($0.04)",
    // Live catalog: up to 14 input images.
    maxImages: 14,
    // 1K is 768×1376 for 9:16, below the frame; the camera canvas asks for 2K.
    buildInput: (p) => ({
      prompt: p.prompt,
      images: p.images,
      aspect_ratio: "9:16",
      output_format: "png",
      resolution: nanoBananaResolution(p.width, p.height),
    }),
    // List prices on wavespeed.ai 2026-12-12 (the live quote before each job is lower on sale).
    priceUsd: (p) => ({ "1k": 0.04, "2k": 0.06, "4k": 0.135 })[nanoBananaResolution(p.width, p.height)] + 0.002 * p.refs,
  },
};

/** Start frames of every scene: Nano Banana 2.1 edit (the cast pictures go in as references). */
export const DEFAULT_ORDER_IMAGE_MODEL = "google/nano-banana-2.1/edit";

export function resolveWaveSpeedImageModel(requested?: string): WaveSpeedImageModel {
  for (const c of [requested, process.env.WAVESPEED_IMAGE_MODEL]) {
    if (c && WAVESPEED_IMAGE_MODELS[c]) return WAVESPEED_IMAGE_MODELS[c];
  }
  return WAVESPEED_IMAGE_MODELS[DEFAULT_ORDER_IMAGE_MODEL];
}

export function isWaveSpeedVideoModel(modelId: string | undefined): boolean {
  return Boolean(modelId && WAVESPEED_VIDEO_MODELS[modelId]);
}

export function resolveWaveSpeedVideoModel(requested?: string): WaveSpeedVideoModel {
  const candidates = [requested, process.env.WAVESPEED_VIDEO_MODEL, DEFAULT_WAVESPEED_VIDEO_MODEL];
  for (const c of candidates) {
    if (c && WAVESPEED_VIDEO_MODELS[c]) return WAVESPEED_VIDEO_MODELS[c];
  }
  return WAVESPEED_VIDEO_MODELS[DEFAULT_WAVESPEED_VIDEO_MODEL];
}

// Same data folder as the orders (STUDIO_DATA_DIR in tests and simulations),
// so a scratch run never writes reservations into the real ledger.
export const ledgerPathNow = (): string => path.join(studioDataDir(), "wavespeed-ledger.json");
const API_ROOT = "https://api.wavespeed.ai/api/v3";
const DEFAULT_MAX_IMAGE_CALLS = 4;
const DEFAULT_MAX_VIDEO_CALLS = 3;
const DEFAULT_MAX_AUDIO_CALLS = 4;

function readPositiveIntEnv(name: string, fallback: number, max: number): number {
  const raw = Number(process.env[name]);
  return Number.isInteger(raw) && raw > 0 ? Math.min(raw, max) : fallback;
}

/**
 * The budget and call caps are global for the whole ledger (all orders), not
 * per order. They stay at the original safe defaults unless the owner sets
 * WAVESPEED_BUDGET_USD / WAVESPEED_MAX_VIDEO_CALLS / WAVESPEED_MAX_IMAGE_CALLS on
 * the server. The budget is capped at $20 so a typo cannot unlock a large spend.
 */
export function getConfiguredBudgetMicros(): number | undefined {
  const raw = Number(process.env.WAVESPEED_BUDGET_USD);
  if (!Number.isFinite(raw) || raw <= 0) return undefined;
  return Math.round(Math.min(raw, 20) * 1_000_000);
}

export type CallClass = "image" | "video" | "audio";

function callClassOf(modelId: string): CallClass {
  if (WAVESPEED_IMAGE_MODELS[modelId]) return "image";
  if (AUDIO_MODEL_IDS.has(modelId)) return "audio";
  return "video";
}

function maxCallsFor(modelId: string): number {
  const cls = callClassOf(modelId);
  if (cls === "image") {
    return readPositiveIntEnv("WAVESPEED_MAX_IMAGE_CALLS", DEFAULT_MAX_IMAGE_CALLS, 200);
  }
  if (cls === "audio") {
    return readPositiveIntEnv("WAVESPEED_MAX_AUDIO_CALLS", DEFAULT_MAX_AUDIO_CALLS, 200);
  }
  return readPositiveIntEnv(
    "WAVESPEED_MAX_VIDEO_CALLS",
    DEFAULT_MAX_VIDEO_CALLS,
    100
  );
}
const TERMINAL_STATUSES = new Set(["failed", "cancelled", "timeout", "deleted"]);

type ReservationStatus =
  | "submitting"
  | "unknown"
  | "submitted"
  | "completed"
  | "failed"
  | "rejected";

interface WaveSpeedReservation {
  key: string;
  orderId: string;
  stage: string;
  modelId: string;
  amountMicros: number;
  status: ReservationStatus;
  createdAt: string;
  updatedAt: string;
  taskId?: string;
  lastError?: string;
}

interface WaveSpeedLedger {
  version: 1;
  budgetMicros: number;
  reservations: WaveSpeedReservation[];
}

interface ApiEnvelope<T> {
  code?: number;
  message?: string;
  data?: T;
}

export class WaveSpeedError extends Error {
  constructor(
    message: string,
    /** failed: WaveSpeed ran the task and it ended failed (no result); the reservation is kept, nothing is resubmitted. */
    readonly kind: "configuration" | "price" | "budget" | "balance" | "task" | "unknown" | "failed"
  ) {
    super(message);
    this.name = "WaveSpeedError";
  }
}

function getApiKey(): string {
  const key = process.env.WAVESPEED_API_KEY?.trim();
  if (!key) {
    throw new WaveSpeedError(
      "Серверный WAVESPEED_API_KEY не задан; генерация WaveSpeed не запускалась.",
      "configuration"
    );
  }
  return key;
}

function toMicros(value: number | string): number {
  const amount = Number(value);
  const micros = Math.ceil(amount * 1_000_000);
  if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(micros)) {
    throw new WaveSpeedError("WaveSpeed вернул некорректную цену.", "price");
  }
  return micros;
}

function formatUsd(micros: number): string {
  return (micros / 1_000_000).toFixed(6);
}

async function writeLedger(
  ledger: WaveSpeedLedger,
  ledgerPath = ledgerPathNow()
): Promise<void> {
  await fs.mkdir(path.dirname(ledgerPath), { recursive: true });
  const tmpPath = `${ledgerPath}.${process.pid}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(ledger, null, 2), "utf8");
  await fs.rename(tmpPath, ledgerPath);
}

async function readLedger(ledgerPath = ledgerPathNow()): Promise<WaveSpeedLedger> {
  try {
    const raw = await fs.readFile(ledgerPath, "utf8");
    const parsed = JSON.parse(raw) as WaveSpeedLedger;
    if (
      parsed.version !== 1 ||
      !Array.isArray(parsed.reservations) ||
      !Number.isSafeInteger(parsed.budgetMicros)
    ) {
      throw new Error("Invalid WaveSpeed ledger schema");
    }
    const configured = getConfiguredBudgetMicros();
    return configured !== undefined ? { ...parsed, budgetMicros: configured } : parsed;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return {
        version: 1,
        budgetMicros: getConfiguredBudgetMicros() ?? WAVESPEED_BUDGET_MICROS,
        reservations: [],
      };
    }
    throw new WaveSpeedError(
      "Не удалось прочитать журнал резервов WaveSpeed; запросы остановлены.",
      "budget"
    );
  }
}

/**
 * What the ledger already holds across all orders: dollars and jobs per
 * class. Budget and call caps count from these totals, so a run with a hard
 * limit sets WAVESPEED_BUDGET_USD = held + its cap (and the call caps alike).
 */
export async function ledgerSummary(
  ledgerPath = ledgerPathNow()
): Promise<{ heldUsd: number; calls: Record<CallClass, number>; byOrderUsd: Record<string, number> }> {
  const ledger = await readLedger(ledgerPath);
  const live = ledger.reservations.filter((item) => item.status !== "rejected");
  const calls: Record<CallClass, number> = { image: 0, video: 0, audio: 0 };
  const byOrderUsd: Record<string, number> = {};
  for (const item of live) {
    calls[callClassOf(item.modelId)] += 1;
    byOrderUsd[item.orderId] = (byOrderUsd[item.orderId] ?? 0) + item.amountMicros / 1_000_000;
  }
  return { heldUsd: live.reduce((sum, item) => sum + item.amountMicros, 0) / 1_000_000, calls, byOrderUsd };
}

/** Dollars still free under WAVESPEED_BUDGET_USD (all orders), or undefined when no budget is set. */
export async function budgetLeftUsd(ledgerPath = ledgerPathNow()): Promise<number | undefined> {
  const cap = getConfiguredBudgetMicros();
  if (cap === undefined) return undefined;
  return cap / 1_000_000 - (await ledgerSummary(ledgerPath)).heldUsd;
}

/**
 * Whether an order can be finished with the money left. The ledger stops any
 * single call over the limit, but only at that call: with $2 left an episode
 * of ~$5 paid all its frames and the first clips, then stopped: money spent
 * on an episode that could not be finished (hard simulation).
 */
export function budgetShortfall(p: { estimateUsd: number; spentByOrderUsd: number; leftUsd: number | undefined }): { needUsd: number; leftUsd: number } | undefined {
  if (p.leftUsd === undefined) return undefined;
  const needUsd = Math.max(0, p.estimateUsd - p.spentByOrderUsd);
  return needUsd > p.leftUsd + 1e-6 ? { needUsd, leftUsd: Math.max(0, p.leftUsd) } : undefined;
}

/** Image jobs still allowed under the call cap (all orders) and the ones this order already holds. */
export async function imageCallRoom(orderId: string, ledgerPath = ledgerPathNow()): Promise<{ left: number; done: number }> {
  const ledger = await readLedger(ledgerPath);
  const live = ledger.reservations.filter((item) => item.status !== "rejected" && callClassOf(item.modelId) === "image");
  return {
    left: Math.max(0, maxCallsFor(DEFAULT_ORDER_IMAGE_MODEL) - live.length),
    done: live.filter((item) => item.orderId === orderId && item.status === "completed").length,
  };
}

/**
 * Whether the job cap lets the order finish. Like the budget, the cap stopped
 * only at the call: live pilot 2026-12-13 drew 4 of 20 pictures, then hit
 * "не более 4 заданий" — money spent on an episode that could not be finished.
 */
export function callsShortfall(p: { needCalls: number; doneByOrder: number; leftCalls: number }): { needCalls: number; leftCalls: number } | undefined {
  const needCalls = Math.max(0, p.needCalls - p.doneByOrder);
  return needCalls > p.leftCalls ? { needCalls, leftCalls: p.leftCalls } : undefined;
}

let waveSpeedQueue: Promise<void> = Promise.resolve();

async function withWaveSpeedLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = waveSpeedQueue;
  let release!: () => void;
  waveSpeedQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

async function apiRequest<T>(
  method: "GET" | "POST",
  route: string,
  body?: unknown
): Promise<{ response: Response; payload: ApiEnvelope<T> }> {
  const response = await fetch(`${API_ROOT}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${getApiKey()}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(method === "POST" ? 60_000 : 30_000),
  });
  let payload: ApiEnvelope<T>;
  try {
    payload = (await response.json()) as ApiEnvelope<T>;
  } catch {
    payload = {};
  }
  return { response, payload };
}

async function quotePrice(
  modelId: string,
  input: Record<string, unknown>
): Promise<number> {
  const { response, payload } = await apiRequest<{
    price?: number;
    discounted_price?: number;
    currency?: string;
  }>("POST", "/model/price", { model_id: modelId, input });
  if (
    !response.ok ||
    payload.code !== 200 ||
    payload.data?.currency !== "USD" ||
    payload.data.discounted_price === undefined
  ) {
    throw new WaveSpeedError(
      `Не удалось получить фактическую цену модели ${modelId}; генерация не запускалась.`,
      "price"
    );
  }
  return toMicros(payload.data.discounted_price);
}

async function checkBalance(requiredMicros: number): Promise<void> {
  if (requiredMicros === 0) return;
  const { response, payload } = await apiRequest<{ balance?: number }>(
    "GET",
    "/balance"
  );
  const balance = payload.data?.balance;
  if (!response.ok || payload.code !== 200 || typeof balance !== "number") {
    throw new WaveSpeedError(
      "Не удалось проверить баланс WaveSpeed; платная генерация остановлена.",
      "balance"
    );
  }
  if (Math.floor(balance * 1_000_000) < requiredMicros) {
    throw new WaveSpeedError(
      `Баланс WaveSpeed меньше цены задания $${formatUsd(requiredMicros)}; генерация не запускалась.`,
      "balance"
    );
  }
}

async function reserve(
  key: string,
  orderId: string,
  stage: string,
  modelId: string,
  amountMicros: number,
  ledgerPath = ledgerPathNow()
): Promise<WaveSpeedReservation> {
  const ledger = await readLedger(ledgerPath);
  const existing = ledger.reservations.find((item) => item.key === key);
  if (existing) return existing;

  const cls = callClassOf(modelId);
  const modelSlots = ledger.reservations.filter(
    (item) => item.status !== "rejected" && callClassOf(item.modelId) === cls
  ).length;
  const maxSlots = maxCallsFor(modelId);
  if (modelSlots >= maxSlots) {
    throw new WaveSpeedError(
      `Достигнут лимит WaveSpeed: не более ${maxSlots} заданий модели ${modelId}.`,
      "budget"
    );
  }

  const heldMicros = ledger.reservations
    .filter((item) => item.status !== "rejected")
    .reduce((sum, item) => sum + item.amountMicros, 0);
  if (heldMicros + amountMicros > ledger.budgetMicros) {
    throw new WaveSpeedError(
      `Цена $${formatUsd(amountMicros)} превышает остаток лимита $${formatUsd(ledger.budgetMicros - heldMicros)}; генерация не запускалась.`,
      "budget"
    );
  }

  const now = new Date().toISOString();
  const entry: WaveSpeedReservation = {
    key,
    orderId,
    stage,
    modelId,
    amountMicros,
    status: "submitting",
    createdAt: now,
    updatedAt: now,
  };
  ledger.reservations.push(entry);
  await writeLedger(ledger, ledgerPath);
  return entry;
}

async function updateReservation(
  key: string,
  patch: Partial<WaveSpeedReservation>,
  ledgerPath = ledgerPathNow()
): Promise<WaveSpeedReservation> {
  const ledger = await readLedger(ledgerPath);
  const index = ledger.reservations.findIndex((item) => item.key === key);
  if (index < 0) {
    throw new WaveSpeedError("Потерян резерв WaveSpeed; генерация остановлена.", "budget");
  }
  const updated = {
    ...ledger.reservations[index],
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  ledger.reservations[index] = updated;
  await writeLedger(ledger, ledgerPath);
  return updated;
}

export async function getWaveSpeedOrderCostMicros(
  orderId: string,
  ledgerPath = ledgerPathNow()
): Promise<number> {
  const ledger = await readLedger(ledgerPath);
  return ledger.reservations
    .filter((item) => item.orderId === orderId && item.status !== "rejected")
    .reduce((sum, item) => sum + item.amountMicros, 0);
}

function guessContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".wav") return "audio/wav";
  return "application/octet-stream";
}

/**
 * Direct multipart upload to api.wavespeed.ai. The earlier signed-PUT ticket
 * flow also works, but it sends the file to a separate S3 host; this keeps all
 * uploads on the API host.
 */
// The same portraits, crops and frames go into every take of every shot:
// a full episode uploaded ~250 files, most of them identical. The link is
// reused by content (not by name, so a redrawn frame uploads again) for an
// hour, well inside the life of a WaveSpeed media link.
const UPLOAD_REUSE_MS = 60 * 60 * 1000;
const uploadedByContent = new Map<string, { url: Promise<string>; at: number }>();

export async function uploadMedia(filePath: string): Promise<string> {
  const bytes = await fs.readFile(filePath);
  const key = crypto.createHash("sha256").update(bytes).digest("hex");
  const known = uploadedByContent.get(key);
  if (known && Date.now() - known.at < UPLOAD_REUSE_MS) return known.url;
  const url = uploadBytes(filePath, bytes);
  uploadedByContent.set(key, { url, at: Date.now() });
  // A failed upload is not remembered: the next call tries again.
  url.catch(() => uploadedByContent.delete(key));
  return url;
}

/** Forget reused upload links (tests, or after a key change). */
export function clearUploadCache(): void {
  uploadedByContent.clear();
}

// An upload is free and changes nothing on WaveSpeed's side, so a busy or
// failing service is simply asked again; one refused file used to stop the
// whole order (hard simulation).
const UPLOAD_WAITS_MS = [1_000, 4_000];

async function uploadBytes(filePath: string, bytes: Buffer): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await uploadBytesOnce(filePath, bytes);
    } catch (err) {
      const transient = !(err instanceof WaveSpeedError) || /HTTP (429|5\d\d)\)/.test(err.message);
      if (!transient || attempt >= UPLOAD_WAITS_MS.length) throw err;
      await new Promise((r) => setTimeout(r, UPLOAD_WAITS_MS[attempt]));
    }
  }
}

async function uploadBytesOnce(filePath: string, bytes: Buffer): Promise<string> {
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(bytes)], { type: guessContentType(filePath) }),
    path.basename(filePath)
  );
  const response = await fetch(`${API_ROOT}/media/upload/binary`, {
    method: "POST",
    headers: { Authorization: `Bearer ${getApiKey()}` },
    body: form,
    signal: AbortSignal.timeout(180_000),
  });
  let payload: ApiEnvelope<{ download_url?: string }> = {};
  try {
    payload = (await response.json()) as ApiEnvelope<{ download_url?: string }>;
  } catch {
    payload = {};
  }
  const url = payload.data?.download_url;
  if (!response.ok || payload.code !== 200 || !url) {
    throw new WaveSpeedError(
      `WaveSpeed не принял файл ${path.basename(filePath)} (HTTP ${response.status}).`,
      "task"
    );
  }
  if (new URL(url).protocol !== "https:") {
    throw new WaveSpeedError("Адрес загруженного файла WaveSpeed должен быть HTTPS.", "task");
  }
  return url;
}

async function findUnknownTask(
  reservation: WaveSpeedReservation,
  ledgerPath = ledgerPathNow()
): Promise<string | undefined> {
  // Takes of one shot go out seconds apart on the same model, so model and
  // time alone matched several tasks and every lost answer stopped the order
  // (hard simulation). Tasks whose id another reservation already holds are
  // not the lost one.
  const known = new Set(
    (await readLedger(ledgerPath)).reservations
      .filter((item) => item.key !== reservation.key && item.taskId)
      .map((item) => item.taskId as string)
  );
  const createdAfter = new Date(
    new Date(reservation.createdAt).getTime() - 2_000
  ).toISOString();
  const { response, payload } = await apiRequest<{
    items?: Array<{ id?: string; model?: string; created_at?: string }>;
  }>("POST", "/predictions", {
    page: 1,
    page_size: 100,
    model: reservation.modelId,
    created_after: createdAfter,
  });
  if (!response.ok || payload.code !== 200 || !Array.isArray(payload.data?.items)) {
    throw new WaveSpeedError(
      `Не удалось сверить историю WaveSpeed для ${reservation.stage}; резерв сохранён, повтор запрещён.`,
      "unknown"
    );
  }
  const startMs = new Date(reservation.createdAt).getTime();
  const matches = payload.data.items.filter((item) => {
    const createdMs = Date.parse(item.created_at ?? "");
    return (
      item.model === reservation.modelId &&
      Boolean(item.id) &&
      !known.has(item.id as string) &&
      Number.isFinite(createdMs) &&
      createdMs >= startMs - 2_000 &&
      createdMs <= startMs + 120_000
    );
  });
  if (matches.length === 1) return matches[0].id;
  throw new WaveSpeedError(
    matches.length === 0
      ? `WaveSpeed не подтвердил задание в истории для ${reservation.stage}; резерв сохранён, повтор запрещён.`
      : `В истории WaveSpeed найдено несколько подходящих заданий для ${reservation.stage}; требуется сверка владельца, повтор запрещён.`,
    "unknown"
  );
}

/** URL of one task output: a plain string, or an object with a url (or any https link). */
export function outputUrlOf(output: unknown): string {
  if (typeof output === "string") return output;
  if (!output || typeof output !== "object") return "";
  const o = output as Record<string, unknown>;
  for (const k of ["url", "audio_url", "file_url", "download_url", "audio", "file"]) {
    if (typeof o[k] === "string" && /^https:\/\//.test(o[k] as string)) return o[k] as string;
  }
  const any = Object.values(o).find((v) => typeof v === "string" && /^https:\/\//.test(v));
  return typeof any === "string" ? any : "";
}

/** Picks which of a task's outputs to save; the first by default. */
export type OutputPicker = (outputs: unknown[]) => unknown;

async function pollAndSave(
  reservation: WaveSpeedReservation,
  destPath: string,
  pollIntervalMs = 2_000,
  ledgerPath = ledgerPathNow(),
  pickOutput?: OutputPicker
): Promise<void> {
  if (!reservation.taskId) {
    throw new WaveSpeedError(
      `Неизвестен ID WaveSpeed для ${reservation.stage}; повторная отправка запрещена.`,
      "unknown"
    );
  }
  if (!/^[A-Za-z0-9_-]+$/.test(reservation.taskId)) {
    throw new WaveSpeedError("WaveSpeed вернул некорректный ID задания.", "task");
  }

  let failures = 0;
  for (;;) {
    let response: Response | undefined;
    let payload: ApiEnvelope<{
      status?: string;
      outputs?: unknown[];
      error?: string;
    }> = {};
    try {
      const result = await apiRequest<{
        status?: string;
        outputs?: unknown[];
        error?: string;
      }>("GET", `/predictions/${reservation.taskId}/result`);
      response = result.response;
      payload = result.payload;
    } catch (error) {
      failures += 1;
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(30_000, 2 ** failures * 1_000))
      );
      continue;
    }

    if (!response.ok || payload.code !== 200 || !payload.data?.status) {
      if (response.status === 429 || response.status >= 500) {
        failures += 1;
        const retryAfter = Number(response.headers.get("retry-after"));
        await new Promise((resolve) =>
          setTimeout(
            resolve,
            retryAfter > 0
              ? retryAfter * 1_000
              : Math.min(30_000, 2 ** ++failures * 1_000)
          )
        );
        continue;
      }
      throw new WaveSpeedError(
        `Не удалось получить результат WaveSpeed (HTTP ${response.status}); сохранённый ID задания оставлен для продолжения.`,
        "task"
      );
    }

    const status = payload.data.status;
    if (TERMINAL_STATUSES.has(status)) {
      await updateReservation(reservation.key, {
        status: "failed",
        lastError: `WaveSpeed завершил задание статусом ${status}: ${payload.data.error ?? ""}`.trim(),
      }, ledgerPath);
      throw new WaveSpeedError(
        `Задание WaveSpeed завершилось статусом ${status}; новый платный повтор не выполнялся.`,
        "failed"
      );
    }
    if (status === "completed") {
      const output = pickOutput ? pickOutput(payload.data.outputs ?? []) : payload.data.outputs?.[0];
      const outputUrl = outputUrlOf(output);
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(outputUrl);
      } catch {
        throw new WaveSpeedError("WaveSpeed не вернул доступный файл результата.", "task");
      }
      if (parsedUrl.protocol !== "https:") {
        throw new WaveSpeedError("Файл результата WaveSpeed должен быть HTTPS.", "task");
      }
      const download = await fetch(outputUrl, {
        signal: AbortSignal.timeout(180_000),
      });
      if (!download.ok) {
        throw new WaveSpeedError(
          `Не удалось скачать результат WaveSpeed (HTTP ${download.status}); ID задания сохранён.`,
          "task"
        );
      }
      const bytes = Buffer.from(await download.arrayBuffer());
      const minBytes = callClassOf(reservation.modelId) === "video" ? 1_024 : 512;
      if (bytes.length < minBytes) {
        throw new WaveSpeedError("Файл результата WaveSpeed слишком мал.", "task");
      }
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      const tempPath = `${destPath}.${process.pid}.tmp`;
      await fs.writeFile(tempPath, bytes);
      await fs.rename(tempPath, destPath);
      await updateReservation(reservation.key, { status: "completed" }, ledgerPath);
      return;
    }

    failures = 0;
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
}

async function obtainResult(
  reservationKey: string,
  orderId: string,
  stage: string,
  modelId: string,
  input: Record<string, unknown>,
  destPath: string,
  pollIntervalMs = 2_000,
  ledgerPath = ledgerPathNow(),
  pickOutput?: OutputPicker
): Promise<void> {
  const ledger = await readLedger(ledgerPath);
  let reservation = ledger.reservations.find((item) => item.key === reservationKey);
  if (reservation) {
    if (reservation.status === "rejected") {
      // WaveSpeed refused the job before running it (no task id, nothing
      // charged), e.g. "top-up required". Resubmitting cannot duplicate work,
      // so a resumed order quotes and submits it again.
      const fresh = await readLedger(ledgerPath);
      fresh.reservations = fresh.reservations.filter((item) => item.key !== reservationKey);
      await writeLedger(fresh, ledgerPath);
      reservation = undefined;
    }
  }
  if (reservation) {
    if (reservation.status === "submitting" || reservation.status === "unknown") {
      try {
        const taskId = await findUnknownTask(reservation, ledgerPath);
        reservation = await updateReservation(reservationKey, {
          taskId,
          status: "submitted",
        }, ledgerPath);
      } catch (error) {
        await updateReservation(reservationKey, {
          status: "unknown",
          lastError: error instanceof Error ? error.message : "История недоступна",
        }, ledgerPath);
        throw error;
      }
    }
    if (reservation.taskId) {
      await pollAndSave(reservation, destPath, pollIntervalMs, ledgerPath, pickOutput);
      return;
    }
  } else {
    // Models read English prompts (an Uzbek line inside quotes is Latin): Cyrillic never reaches a paid model.
    const cyr = cyrillicField(input);
    if (cyr) throw new WaveSpeedError(`В задании для ${modelId} кириллица в поле ${cyr}; задание не отправлялось.`, "configuration");
    const amountMicros = await quotePrice(modelId, input);
    const currentLedger = await readLedger(ledgerPath);
    const heldMicros = currentLedger.reservations
      .filter((item) => item.status !== "rejected")
      .reduce((sum, item) => sum + item.amountMicros, 0);
    if (heldMicros + amountMicros > currentLedger.budgetMicros) {
      throw new WaveSpeedError(
        `Цена $${formatUsd(amountMicros)} превышает остаток лимита $${formatUsd(currentLedger.budgetMicros - heldMicros)}; генерация не запускалась.`,
        "budget"
      );
    }
    await checkBalance(amountMicros);
    reservation = await reserve(
      reservationKey,
      orderId,
      stage,
      modelId,
      amountMicros,
      ledgerPath
    );
  }

  let taskId: string | undefined;
  try {
    const { response, payload } = await apiRequest<{
      id?: string;
      status?: string;
    }>("POST", `/${modelId}`, input);
    if (!response.ok || payload.code !== 200 || !payload.data?.id) {
      if (response.status >= 400 && response.status < 500) {
        await updateReservation(reservationKey, {
          status: "rejected",
          amountMicros: 0,
          lastError: `HTTP ${response.status} ${payload.message ?? ""}`.trim(),
        }, ledgerPath);
        const why = submitRejection(response.status, payload.message);
        throw new WaveSpeedError(why.text, why.kind);
      }
      await updateReservation(reservationKey, {
        status: "unknown",
        lastError: `Неизвестный ответ отправки: HTTP ${response.status}`,
      }, ledgerPath);
      taskId = await recoverLostTask(reservationKey, stage, ledgerPath);
    } else {
      taskId = payload.data.id;
    }
  } catch (error) {
    if (error instanceof WaveSpeedError) throw error;
    await updateReservation(reservationKey, {
      status: "unknown",
      lastError: "Соединение прервалось до получения ID задания",
    }, ledgerPath);
    taskId = await recoverLostTask(reservationKey, stage, ledgerPath);
  }

  reservation = await updateReservation(reservationKey, {
    taskId,
    status: "submitted",
    lastError: undefined,
  }, ledgerPath);
  await pollAndSave(reservation, destPath, pollIntervalMs, ledgerPath, pickOutput);
}

/**
 * The answer to a submission was lost (5xx, dropped connection) but WaveSpeed
 * may have created and charged the task. It is looked up in the history at
 * once, a few times while the history catches up; never submitted again.
 */
const LOST_TASK_WAITS_MS = [2_000, 5_000, 10_000];

async function recoverLostTask(reservationKey: string, stage: string, ledgerPath: string): Promise<string> {
  let lastError: unknown;
  for (const wait of LOST_TASK_WAITS_MS) {
    await new Promise((r) => setTimeout(r, wait));
    const reservation = (await readLedger(ledgerPath)).reservations.find((item) => item.key === reservationKey);
    if (!reservation) break;
    try {
      const taskId = await findUnknownTask(reservation, ledgerPath);
      if (taskId) return taskId;
    } catch (error) {
      lastError = error;
    }
  }
  await updateReservation(reservationKey, {
    status: "unknown",
    lastError: lastError instanceof Error ? lastError.message : "История не подтвердила задание",
  }, ledgerPath);
  throw new WaveSpeedError(
    `Неизвестен результат отправки WaveSpeed для ${stage}: в истории задание не найдено однозначно. Резерв сохранён, повтор запрещён до сверки.`,
    "unknown"
  );
}

async function assetRecord(params: {
  kind: "start_frame" | "clip";
  modelId: string;
  usedLastImage?: boolean;
  destPath: string;
  previewUrl?: string;
  prompt: string;
  negativePrompt?: string;
  dimensions?: string;
  priceMicros: number;
}): Promise<VisualAssetRecord> {
  const bytes = await fs.readFile(params.destPath);
  if (
    params.kind !== "clip" &&
    !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    throw new WaveSpeedError("Модель кадров вернула результат не в формате PNG.", "task");
  }
  const media = await probeMedia(params.destPath);
  if (
    media.width < 64 ||
    media.height < 64 ||
    (params.kind === "clip" &&
      (media.durationSec <= 0.2 || media.width >= media.height))
  ) {
    throw new WaveSpeedError(
      params.kind === "clip"
        ? "Клип WaveSpeed не декодируется как вертикальное видео."
        : "Изображение WaveSpeed не прошло проверку декодирования.",
      "task"
    );
  }
  const sha256 = sha256Hex(bytes);
  return {
    kind: params.kind,
    ...(params.kind === "clip"
      ? { mode: params.usedLastImage ? ("wan_first_last" as const) : ("wan_fast" as const) }
      : {}),
    localPath: params.destPath,
    previewUrl: params.previewUrl,
    sha256,
    width: media.width,
    height: media.height,
    originalWidth: media.width,
    originalHeight: media.height,
    durationSec: params.kind === "clip" ? media.durationSec : undefined,
    model: params.modelId,
    operation: params.modelId,
    prompt: params.prompt,
    negativePrompt: params.negativePrompt,
    paramsSummary: params.dimensions,
    costNote: `WaveSpeed · резерв $${formatUsd(params.priceMicros)}`,
    source: "wavespeed",
    createdAt: new Date().toISOString(),
  };
}

/**
 * Nano Banana has no negative-prompt field: the list (dim
 * colours, extra people, text, lips moving on silent people) was silently
 * dropped. For such models it becomes the last sentence of the prompt.
 */
/**
 * The first input field with Cyrillic text (pure, tested); URLs are skipped,
 * and so is a spoken line in double quotes (a Russian-mode MAGI-2 line is
 * meant to be said as written).
 */
export function cyrillicField(input: Record<string, unknown>, prefix = ""): string | undefined {
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === "string" && !/^(https?|data):/.test(v) && /[\u0400-\u04ff]/.test(v.replace(/"[^"]*"/g, ""))) return prefix + k;
    if (v && typeof v === "object") {
      const inner = cyrillicField(v as Record<string, unknown>, `${prefix}${k}.`);
      if (inner) return inner;
    }
  }
  return undefined;
}

export function withAvoidList(input: Record<string, unknown>, negative: string | undefined): Record<string, unknown> {
  if (!negative?.trim() || "negative_prompt" in input || typeof input.prompt !== "string") return input;
  const items = Array.from(
    new Set(
      negative
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
  return items.length ? { ...input, prompt: `${input.prompt}\n\nAvoid: ${items.join(", ")}.` } : input;
}

function seedFor(reservationKey: string): number {
  const digest = crypto.createHash("sha256").update(reservationKey).digest();
  return digest.readUInt32BE(0) & 0x7fffffff;
}

export interface KeyframeParams {
  kind: "start_frame";
  orderId?: string;
  reservationKey?: string;
  imageModelId?: string;
  destPath: string;
  previewUrl?: string;
  inputImages: Array<{ path: string; caption?: string }>;
  prompt: string;
  negativePrompt: string;
  width?: number;
  height?: number;
  onLog?: (msg: string, level?: "info" | "warn" | "error") => void;
}

export interface MotionClipParams {
  orderId?: string;
  reservationKey?: string;
  videoModelId?: string;
  destPath: string;
  previewUrl?: string;
  startFramePath: string;
  endFramePath?: string;
  prompt: string;
  negativePrompt: string;
  durationSeconds?: number;
  cameraFixed?: boolean;
  /** The model makes its own sound track (MAGI-2: the hero speaks the line). */
  withAudio?: boolean;
  /** Reference images for models that take them. */
  referenceImagePaths?: string[];
  /** A voice recording for models that take one (unused by the studio: MAGI-2 speaks with its own voice). */
  voiceAudioPath?: string;
  onLog?: (msg: string, level?: "info" | "warn" | "error") => void;
}

export class WaveSpeedVisualService {
  constructor(
    private readonly options: {
      pollIntervalMs?: number;
      ledgerPath?: string;
    } = {}
  ) {}

  async generateKeyframe(
    params: KeyframeParams
  ): Promise<VisualAssetRecord> {
    const model = resolveWaveSpeedImageModel(params.imageModelId);
    return withWaveSpeedLock(async () => {
      const reservationKey =
        params.reservationKey ?? `${path.basename(params.destPath)}:keyframe`;
      const ledger = await readLedger(this.options.ledgerPath);
      const existing = ledger.reservations.find((item) => item.key === reservationKey);
      const width = params.width ?? 1080;
      const height = params.height ?? 1920;
      if (!(await fs.stat(params.destPath).then(() => true).catch(() => false))) {
        let input: Record<string, unknown> = {};
        if (!existing || existing.status === "rejected") {
          if (params.inputImages.length < 1 || params.inputImages.length > model.maxImages) {
            throw new WaveSpeedError(
              `${model.label} принимает от 1 до ${model.maxImages} изображений.`,
              "task"
            );
          }
          const images = await Promise.all(
            params.inputImages.map((item) => uploadMedia(item.path))
          );
          input = withAvoidList(
            model.buildInput({
              prompt: params.prompt,
              images,
              seed: seedFor(reservationKey),
              width,
              height,
            }),
            params.negativePrompt
          );
          params.onLog?.(`WaveSpeed: запрашиваем цену ${model.id} перед отправкой задания.`);
        }
        await obtainResult(
          reservationKey,
          params.orderId ?? "",
          params.kind,
          (existing && existing.status !== "rejected" ? existing.modelId : undefined) ?? model.id,
          input,
          params.destPath,
          this.options.pollIntervalMs,
          this.options.ledgerPath
        );
      }
      const after = (await readLedger(this.options.ledgerPath)).reservations.find(
        (item) => item.key === reservationKey
      );
      const amountMicros = after?.amountMicros ?? existing?.amountMicros ?? 0;
      const record = await assetRecord({
        kind: params.kind,
        modelId: after?.modelId ?? model.id,
        destPath: params.destPath,
        previewUrl: params.previewUrl,
        prompt: params.prompt,
        negativePrompt: params.negativePrompt,
        dimensions: `${width}×${height}`,
        priceMicros: amountMicros,
      });
      params.onLog?.(
        `WaveSpeed: сохранён ${params.kind} (${record.model}) ${record.width}×${record.height}, резерв $${formatUsd(amountMicros)}.`
      );
      return record;
    });
  }

  async generateMotionClip(
    params: MotionClipParams
  ): Promise<VisualAssetRecord> {
    const model = resolveWaveSpeedVideoModel(params.videoModelId);
    const refPaths = (params.referenceImagePaths ?? []).slice(0, model.maxReferenceImages ?? 0);
    const seconds = clipSecondsFor(model, params.durationSeconds);
    const useLast = model.supportsLastImage && Boolean(params.endFramePath);
    if (model.requiresLastImage && !params.endFramePath) {
      throw new WaveSpeedError(
        `${model.label} требует конечный кадр; задание не отправлялось.`,
        "configuration"
      );
    }
    return withWaveSpeedLock(async () => {
      const reservationKey =
        params.reservationKey ?? `${path.basename(params.destPath)}:motion`;
      const ledger = await readLedger(this.options.ledgerPath);
      const existing = ledger.reservations.find((item) => item.key === reservationKey);
      if (!(await fs.stat(params.destPath).then(() => true).catch(() => false))) {
        let input: Record<string, unknown> = {};
        if (!existing) {
          const image = await uploadMedia(params.startFramePath);
          const lastImage = useLast ? await uploadMedia(params.endFramePath!) : undefined;
          const referenceImages = await Promise.all(refPaths.map((p) => uploadMedia(p)));
          const voiceAudio = model.supportsVoiceAudio && params.voiceAudioPath ? await uploadMedia(params.voiceAudioPath) : undefined;
          input = withAvoidList(
            model.buildInput({
              image,
              lastImage,
              referenceImages,
              voiceAudio,
              durationSec: seconds,
              prompt: params.prompt,
              negativePrompt: params.negativePrompt,
              seed: seedFor(reservationKey),
              cameraFixed: params.cameraFixed,
              withAudio: params.withAudio,
            }),
            params.negativePrompt
          );
          params.onLog?.(
            `WaveSpeed: запрашиваем цену ${model.id}${useLast ? " (начальный + конечный кадр)" : ""}${refPaths.length ? ` + ${refPaths.length} эталон(ов)` : ""}${voiceAudio ? " + запись реплики" : ""}, ${seconds} с.`
          );
        }
        await obtainResult(
          reservationKey,
          params.orderId ?? "",
          "motion",
          model.id,
          input,
          params.destPath,
          this.options.pollIntervalMs,
          this.options.ledgerPath
        );
      }
      const amountMicros =
        existing?.amountMicros ??
        (await readLedger(this.options.ledgerPath)).reservations.find(
          (item) => item.key === reservationKey
        )?.amountMicros ??
        0;
      const record = await assetRecord({
        kind: "clip",
        modelId: model.id,
        usedLastImage: useLast,
        destPath: params.destPath,
        previewUrl: params.previewUrl,
        prompt: params.prompt,
        negativePrompt: params.negativePrompt,
        dimensions: `${model.label} · 9:16`,
        priceMicros: amountMicros,
      });
      if (model.supportsVoiceAudio && params.voiceAudioPath) record.voiceSynced = true;
      params.onLog?.(
        `WaveSpeed: сохранён клип ${model.id} ${record.width}×${record.height} (${record.durationSec?.toFixed(2)} с${useLast ? ", с конечным кадром" : ""}), резерв $${formatUsd(amountMicros)}.`
      );
      return record;
    });
  }

  /**
   * Instrumental background music for the episode from the musician's brief.
   * ACE-Step 1.5 first ($0.015 for 50 s); if it fails, Sonilo text-to-music
   * ($0.125 for 50 s). Each model has its own reservation key, so a failed
   * first attempt is never re-bought.
   */
  async generateMusic(params: {
    orderId: string;
    reservationKey: string;
    destPath: string;
    durationSec: number;
    tags: string;
    prompt: string;
    onLog?: (msg: string, level?: "info" | "warn" | "error") => void;
  }): Promise<{ path: string; priceMicros: number; model: string }> {
    const seconds = Math.max(5, Math.min(240, Math.ceil(params.durationSec)));
    // The fallback writes its own file, so a later call knows which model played.
    const fallbackPath = params.destPath.replace(/(\.wav)?$/, "_sonilo.wav");
    if (await fs.stat(fallbackPath).then(() => true).catch(() => false)) {
      return { path: fallbackPath, priceMicros: 0, model: WAVESPEED_MUSIC_FALLBACK_MODEL };
    }
    try {
      const res = await this.runAudioJob(params.reservationKey, params.orderId, "music", WAVESPEED_MUSIC_MODEL, params.destPath, async () => ({
        tags: params.tags,
        lyrics: "[instrumental]",
        duration: seconds,
        seed: seedFor(params.reservationKey),
      }));
      return { ...res, model: WAVESPEED_MUSIC_MODEL };
    } catch (err) {
      params.onLog?.(`Музыка: ACE-Step не справился (${err instanceof Error ? err.message.slice(0, 120) : "ошибка"}), пробуем Sonilo.`, "warn");
      const res = await this.runAudioJob(`${params.reservationKey}:sonilo`, params.orderId, "music", WAVESPEED_MUSIC_FALLBACK_MODEL, fallbackPath, async () => ({
        prompt: params.prompt,
        duration: seconds,
      }));
      return { ...res, model: WAVESPEED_MUSIC_FALLBACK_MODEL };
    }
  }

  /** One paid audio job with a reservation; the result is converted to 24 kHz mono WAV. */
  private async runAudioJob(
    reservationKey: string,
    orderId: string,
    stage: string,
    modelId: string,
    destPath: string,
    buildInput: () => Promise<Record<string, unknown>>,
    pickOutput?: OutputPicker
  ): Promise<{ path: string; priceMicros: number }> {
    return withWaveSpeedLock(async () => {
      const ledger = await readLedger(this.options.ledgerPath);
      const existing = ledger.reservations.find((item) => item.key === reservationKey);
      const rawPath = `${destPath}.raw`;
      if (!(await fs.stat(destPath).then(() => true).catch(() => false))) {
        const input = existing ? {} : await buildInput();
        await obtainResult(
          reservationKey,
          orderId,
          stage,
          (existing?.modelId as string | undefined) ?? modelId,
          input,
          rawPath,
          this.options.pollIntervalMs,
          this.options.ledgerPath,
          pickOutput
        );
        await extractAudioToWav(rawPath, destPath);
      }
      const priceMicros =
        (await readLedger(this.options.ledgerPath)).reservations.find((item) => item.key === reservationKey)
          ?.amountMicros ?? 0;
      return { path: destPath, priceMicros };
    });
  }

  /** A loopable ambience bed for a location, generated once and kept in the library. */
  /** One short sync sound for the library (not looped). ~$0.002 per second. */
  async generateSoundEffect(params: {
    orderId: string;
    reservationKey: string;
    destPath: string;
    prompt: string;
    durationSec: number;
  }): Promise<{ path: string; priceMicros: number }> {
    return withWaveSpeedLock(async () => {
      const ledger = await readLedger(this.options.ledgerPath);
      const existing = ledger.reservations.find((item) => item.key === params.reservationKey);
      const rawPath = `${params.destPath}.raw`;
      if (!(await fs.stat(params.destPath).then(() => true).catch(() => false))) {
        let input: Record<string, unknown> = {};
        if (!existing) {
          input = {
            prompt: `${params.prompt}. Single clean sound effect, no voices, no speech, no music.`,
            duration: Math.max(1, Math.min(10, Math.round(params.durationSec))),
            loop: false,
            prompt_influence: 0.6,
          };
        }
        await obtainResult(
          params.reservationKey,
          params.orderId,
          "sfx",
          WAVESPEED_AMBIENCE_MODEL,
          input,
          rawPath,
          this.options.pollIntervalMs,
          this.options.ledgerPath
        );
        await extractAudioToWav(rawPath, params.destPath);
      }
      const priceMicros =
        (await readLedger(this.options.ledgerPath)).reservations.find(
          (item) => item.key === params.reservationKey
        )?.amountMicros ?? 0;
      return { path: params.destPath, priceMicros };
    });
  }

  async generateAmbienceLoop(params: {
    orderId: string;
    reservationKey: string;
    destPath: string;
    prompt: string;
    durationSec: number;
  }): Promise<{ path: string; priceMicros: number }> {
    return withWaveSpeedLock(async () => {
      const ledger = await readLedger(this.options.ledgerPath);
      const existing = ledger.reservations.find((item) => item.key === params.reservationKey);
      const rawPath = `${params.destPath}.raw`;
      if (!(await fs.stat(params.destPath).then(() => true).catch(() => false))) {
        let input: Record<string, unknown> = {};
        if (!existing) {
          input = {
            prompt: params.prompt,
            duration: Math.max(1, Math.min(30, params.durationSec)),
            loop: true,
            prompt_influence: 0.5,
          };
        }
        await obtainResult(
          params.reservationKey,
          params.orderId,
          "ambience",
          WAVESPEED_AMBIENCE_MODEL,
          input,
          rawPath,
          this.options.pollIntervalMs,
          this.options.ledgerPath
        );
        await extractAudioToWav(rawPath, params.destPath);
      }
      const priceMicros =
        (await readLedger(this.options.ledgerPath)).reservations.find(
          (item) => item.key === params.reservationKey
        )?.amountMicros ?? 0;
      return { path: params.destPath, priceMicros };
    });
  }
}

export const defaultWaveSpeedVisualService = new WaveSpeedVisualService();

export function toWaveSpeedCostUsd(micros: number): number {
  return Number(formatUsd(micros));
}

/** A downloaded audio result as mono 24 kHz WAV (the raw download is removed). */
async function extractAudioToWav(inputPath: string, outPath: string): Promise<void> {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  await promisify(execFile)("ffmpeg", ["-y", "-v", "error", "-i", inputPath, "-vn", "-ar", "24000", "-ac", "1", outPath]);
  await fs.rm(inputPath, { force: true });
}
