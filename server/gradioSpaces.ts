import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { Client, handle_file } from "@gradio/client";
import type {
  GenerationSourceKind,
  ResolvedWanMode,
  VisualAssetRecord,
} from "./types.js";
import { STYLE_PROFILE_VERSION } from "./visualStyle.js";
import { englishModelInput } from "./promptLanguage.js";

const execFileAsync = promisify(execFile);

export const SPACE_QWEN_21 = "Qwen/Qwen-Image-2.1";
export const SPACE_QWEN_EDIT_FALLBACK = "Qwen/Qwen-Image-Edit-2511";
export const SPACE_WAN_FAST = "zerogpu-aoti/wan2-2-fp8da-aoti-faster";
export const SPACE_WAN_FIRST_LAST = "multimodalart/wan-2-2-first-last-frame";

export const DEFAULT_KEYFRAME_WIDTH = 768;
export const DEFAULT_KEYFRAME_HEIGHT = 1344;
export const DEFAULT_WAN_DURATION_SEC = 3.2;

export type SpaceErrorKind =
  | "quota_exhausted"
  | "auth_secret_required"
  | "moderation_refusal"
  | "schema_error"
  | "download_error"
  | "space_waking"
  | "unknown_error";

export class GradioSpaceError extends Error {
  readonly kind: SpaceErrorKind;
  readonly spaceId: string;
  readonly resetAt?: string;
  readonly retryable: boolean;

  constructor(params: {
    kind: SpaceErrorKind;
    message: string;
    spaceId: string;
    resetAt?: string;
    retryable?: boolean;
  }) {
    super(params.message);
    this.name = "GradioSpaceError";
    this.kind = params.kind;
    this.spaceId = params.spaceId;
    this.resetAt = params.resetAt;
    this.retryable = params.retryable ?? false;
  }
}

export function sanitizeTokenFromText(raw: string): string {
  return raw
    .replace(/hf_[0-9A-Za-z]{8,}/g, "[HF_TOKEN]")
    .replace(/Bearer\s+[0-9A-Za-z._\-]{10,}/gi, "Bearer [REDACTED]");
}

export function getConfiguredHfToken(): string {
  return process.env.HF_TOKEN?.trim() ?? "";
}

export interface HfAccountInfo {
  configured: boolean;
  valid?: boolean;
  username?: string;
  fullname?: string;
  isPro?: boolean;
  tierLabel: string;
  error?: string;
}

let hfAccountCache: { tokenHash: string; info: HfAccountInfo; checkedAt: number } | null = null;

export async function inspectHfAccount(forceRefresh = false): Promise<HfAccountInfo> {
  const token = getConfiguredHfToken();
  if (!token) {
    return {
      configured: false,
      valid: false,
      isPro: false,
      tierLabel: "Анонимно (без HF_TOKEN)",
    };
  }
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  if (
    !forceRefresh &&
    hfAccountCache &&
    hfAccountCache.tokenHash === tokenHash &&
    Date.now() - hfAccountCache.checkedAt < 2 * 60 * 1000
  ) {
    return hfAccountCache.info;
  }

  try {
    const resp = await fetch("https://huggingface.co/api/whoami-v2", {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) {
      const info: HfAccountInfo = {
        configured: true,
        valid: false,
        isPro: false,
        tierLabel: "Недействительный HF_TOKEN",
        error: `Hugging Face whoami вернул HTTP ${resp.status}`,
      };
      hfAccountCache = { tokenHash, info, checkedAt: Date.now() };
      return info;
    }
    const data = (await resp.json()) as {
      name?: string;
      fullname?: string;
      isPro?: boolean;
    };
    const isPro = Boolean(data.isPro);
    const info: HfAccountInfo = {
      configured: true,
      valid: true,
      username: data.name,
      fullname: data.fullname,
      isPro,
      tierLabel: isPro
        ? "HF PRO (личная подписка, доп. кредиты выкл.)"
        : "Бесплатный аккаунт HF ($0)",
    };
    hfAccountCache = { tokenHash, info, checkedAt: Date.now() };
    return info;
  } catch (err) {
    return {
      configured: true,
      valid: undefined,
      tierLabel: "HF_TOKEN задан (профиль временно недоступен)",
      error: err instanceof Error ? sanitizeTokenFromText(err.message) : "Network error",
    };
  }
}

export async function getHfQuotaCostNote(): Promise<string> {
  const acct = await inspectHfAccount().catch(() => null);
  if (acct?.isPro) {
    return `Неизвестно (квота подписки HF PRO${acct.username ? ` @${acct.username}` : ""}, доп. платные кредиты выкл., $0.00)`;
  }
  if (acct?.configured && acct.valid !== false) {
    return `Неизвестно (квота аккаунта HF${acct.username ? ` @${acct.username}` : ""}, доп. кредиты выкл., $0.00)`;
  }
  return "Неизвестно (анонимная квота ZeroGPU, $0.00)";
}

export function parseQuotaResetAt(rawMessage: string, now = new Date()): string | undefined {
  const msg = rawMessage.toLowerCase();
  const hmsMatch = msg.match(/(?:in|after)\s+(\d{1,2}):(\d{2}):(\d{2})/);
  if (hmsMatch) {
    const secs =
      Number(hmsMatch[1]) * 3600 +
      Number(hmsMatch[2]) * 60 +
      Number(hmsMatch[3]);
    if (secs > 0 && secs <= 48 * 3600) {
      return new Date(now.getTime() + secs * 1000).toISOString();
    }
  }

  let totalSeconds = 0;
  const hourMatch = msg.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|час(?:а|ов)?|h\b)/i);
  const minMatch = msg.match(/(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|минут(?:ы)?|m\b)/i);
  const secMatch = msg.match(/(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|секунд(?:ы)?|s\b)/i);

  if (hourMatch) totalSeconds += Number(hourMatch[1]) * 3600;
  if (minMatch) totalSeconds += Number(minMatch[1]) * 60;
  if (secMatch) totalSeconds += Number(secMatch[1]);

  if (totalSeconds > 0 && totalSeconds <= 48 * 3600) {
    return new Date(now.getTime() + Math.ceil(totalSeconds) * 1000).toISOString();
  }

  return undefined;
}

export function classifySpaceError(
  err: unknown,
  spaceId: string,
  now = new Date()
): GradioSpaceError {
  if (err instanceof GradioSpaceError) return err;
  const raw = err instanceof Error ? err.message : String(err);
  const safeMsg = sanitizeTokenFromText(raw);
  const lower = safeMsg.toLowerCase();
  const hasToken = Boolean(getConfiguredHfToken());

  if (
    lower.includes("prompt invalid based on our classifiers") ||
    lower.includes("ncii") ||
    lower.includes("nsfw") ||
    lower.includes("moderation") ||
    lower.includes("safety checker")
  ) {
    return new GradioSpaceError({
      kind: "moderation_refusal",
      spaceId,
      message: `Модерация Space (${spaceId}) отклонила описание кадра: ${safeMsg}`,
      retryable: false,
    });
  }

  if (
    lower.includes("401") ||
    lower.includes("please sign in") ||
    lower.includes("log in to hugging face") ||
    lower.includes("unauthorized") ||
    lower.includes("invalid token") ||
    (!hasToken &&
      (lower.includes("authenticate with a hugging face token") ||
        lower.includes("hf_token")))
  ) {
    return new GradioSpaceError({
      kind: "auth_secret_required",
      spaceId,
      message: hasToken
        ? `Space (${spaceId}) отклонил авторизацию HF_TOKEN: ${safeMsg}`
        : `Запрос к Space (${spaceId}) ушёл анонимно (HF_TOKEN не задан): ${safeMsg}`,
      retryable: false,
    });
  }

  if (
    lower.includes("gpu quota") ||
    lower.includes("zerogpu quota") ||
    lower.includes("zerogpu runs limit") ||
    lower.includes("exceeded your") ||
    lower.includes("daily quota") ||
    lower.includes("429")
  ) {
    const resetAt = parseQuotaResetAt(safeMsg, now);
    return new GradioSpaceError({
      kind: "quota_exhausted",
      spaceId,
      resetAt,
      message: `Исчерпана GPU-квота ZeroGPU на Space (${spaceId}): ${safeMsg}`,
      retryable: false,
    });
  }

  if (
    lower.includes("could not resolve") ||
    lower.includes("no endpoint") ||
    lower.includes("api_name") ||
    lower.includes("invalid input") ||
    lower.includes("parameter") ||
    lower.includes("validation error")
  ) {
    return new GradioSpaceError({
      kind: "schema_error",
      spaceId,
      message: `Несовместимость схемы API Space (${spaceId}): ${safeMsg}`,
      retryable: false,
    });
  }

  if (
    lower.includes("503") ||
    lower.includes("sleeping") ||
    lower.includes("building") ||
    lower.includes("queue is full") ||
    lower.includes("econnreset") ||
    lower.includes("etimedout") ||
    lower.includes("timeout")
  ) {
    return new GradioSpaceError({
      kind: "space_waking",
      spaceId,
      message: `Space (${spaceId}) просыпается или перегружен: ${safeMsg}`,
      retryable: true,
    });
  }

  return new GradioSpaceError({
    kind: "unknown_error",
    spaceId,
    message: `Ошибка Space (${spaceId}): ${safeMsg}`,
    retryable: false,
  });
}

let gpuQueueTail: Promise<void> = Promise.resolve();

export async function runWithGpuLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = gpuQueueTail;
  let release!: () => void;
  gpuQueueTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export async function sha256Buffer(buf: Buffer): Promise<string> {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

export async function probeMediaDetails(filePath: string): Promise<{
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  hasVideoStream: boolean;
}> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration:stream=codec_type,width,height,r_frame_rate,avg_frame_rate,nb_frames",
    "-of",
    "json",
    filePath,
  ]);
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
      avg_frame_rate?: string;
      nb_frames?: string;
    }>;
  };
  const vStream = parsed.streams?.find((s) => s.codec_type === "video");
  const rateRaw = vStream?.avg_frame_rate || vStream?.r_frame_rate || "0/1";
  const [numStr, denStr] = rateRaw.split("/");
  const num = Number(numStr);
  const den = Number(denStr) || 1;
  const fps = den > 0 && Number.isFinite(num / den) ? Number((num / den).toFixed(2)) : 0;

  return {
    width: vStream?.width ?? 0,
    height: vStream?.height ?? 0,
    durationSec: Number.parseFloat(parsed.format?.duration ?? "0") || 0,
    fps,
    hasVideoStream: Boolean(vStream && vStream.width && vStream.height),
  };
}

function isAllowedSpaceDownloadUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    return (
      host === "huggingface.co" ||
      host.endsWith(".huggingface.co") ||
      host.endsWith(".hf.space")
    );
  } catch {
    return false;
  }
}

export function extractFileUrlFromGradioOutput(item: unknown): string | null {
  if (!item) return null;
  if (typeof item === "string") {
    return item.startsWith("http") ? item : null;
  }
  if (Array.isArray(item)) {
    for (const sub of item) {
      const found = extractFileUrlFromGradioOutput(sub);
      if (found) return found;
    }
    return null;
  }
  if (typeof item === "object") {
    const obj = item as Record<string, unknown>;
    if (typeof obj.url === "string" && obj.url.startsWith("http")) {
      return obj.url;
    }
    if (obj.image) {
      const nested = extractFileUrlFromGradioOutput(obj.image);
      if (nested) return nested;
    }
    if (obj.video) {
      const nested = extractFileUrlFromGradioOutput(obj.video);
      if (nested) return nested;
    }
  }
  return null;
}

export interface SpaceTransport {
  sourceKind: GenerationSourceKind;
  getSpaceRevision(spaceId: string): Promise<string | undefined>;
  runQwen21(params: {
    inputImageBuffers: Array<{ buffer: Buffer; caption?: string }>;
    prompt: string;
    negativePrompt: string;
    width: number;
    height: number;
    seed?: number;
  }): Promise<{
    fileUrl: string;
    seed?: number;
    rewrittenPrompt?: string;
    revision?: string;
    authHeaders?: Record<string, string>;
  }>;
  runQwenEditFallback(params: {
    inputImageBuffers: Array<{ buffer: Buffer; caption?: string }>;
    prompt: string;
    width: number;
    height: number;
    seed?: number;
  }): Promise<{
    fileUrl: string;
    seed?: number;
    revision?: string;
    authHeaders?: Record<string, string>;
  }>;
  runWanFast(params: {
    startImageBuffer: Buffer;
    prompt: string;
    negativePrompt: string;
    durationSeconds: number;
    steps?: number;
    seed?: number;
  }): Promise<{
    fileUrl: string;
    seed?: number;
    revision?: string;
    authHeaders?: Record<string, string>;
  }>;
  runWanFirstLast(params: {
    startImageBuffer: Buffer;
    endImageBuffer: Buffer;
    prompt: string;
    negativePrompt: string;
    durationSeconds: number;
    steps?: number;
    seed?: number;
  }): Promise<{
    fileUrl: string;
    seed?: number;
    revision?: string;
    authHeaders?: Record<string, string>;
  }>;
  downloadFile(
    url: string,
    authHeaders?: Record<string, string>,
    refreshAuthHeaders?: () => Promise<Record<string, string>>
  ): Promise<Buffer>;
}

const spaceRevisionCache = new Map<string, { sha?: string; runtimeStage?: string; checkedAt: number }>();

export async function inspectSpaceMeta(spaceId: string): Promise<{
  id: string;
  sha?: string;
  runtimeStage?: string;
  reachable: boolean;
}> {
  const cached = spaceRevisionCache.get(spaceId);
  if (cached && Date.now() - cached.checkedAt < 5 * 60 * 1000) {
    return {
      id: spaceId,
      sha: cached.sha,
      runtimeStage: cached.runtimeStage,
      reachable: true,
    };
  }
  try {
    const token = getConfiguredHfToken();
    const resp = await fetch(`https://huggingface.co/api/spaces/${spaceId}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) {
      return { id: spaceId, reachable: false };
    }
    const meta = (await resp.json()) as {
      sha?: string;
      runtime?: { stage?: string };
    };
    spaceRevisionCache.set(spaceId, {
      sha: meta.sha,
      runtimeStage: meta.runtime?.stage,
      checkedAt: Date.now(),
    });
    return {
      id: spaceId,
      sha: meta.sha,
      runtimeStage: meta.runtime?.stage,
      reachable: true,
    };
  } catch {
    return { id: spaceId, reachable: false };
  }
}

export async function inspectAllStudioSpaces(): Promise<
  Array<{ id: string; role: string; sha?: string; runtimeStage?: string; reachable: boolean }>
> {
  const defs = [
    { id: SPACE_QWEN_21, role: "Постановочный кадр (основной)" },
    { id: SPACE_QWEN_EDIT_FALLBACK, role: "Постановочный кадр (резерв при несовместимости)" },
    { id: SPACE_WAN_FAST, role: "Обычное движение (Wan Fast)" },
    { id: SPACE_WAN_FIRST_LAST, role: "Действие с результатом (Wan First/Last)" },
  ];
  return Promise.all(
    defs.map(async (d) => {
      const meta = await inspectSpaceMeta(d.id);
      return { ...meta, role: d.role };
    })
  );
}

export function createDefaultGradioTransport(): SpaceTransport {
  const buildAuthHeaders = async (client?: Client): Promise<Record<string, string>> => {
    const token = getConfiguredHfToken();
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const maybeJwt = (client as unknown as { jwt?: string } | undefined)?.jwt;
    if (maybeJwt) {
      headers["X-Gradio-JWT"] = maybeJwt;
    }
    return headers;
  };

  return {
    sourceKind: "live_space",
    async getSpaceRevision(spaceId: string) {
      const meta = await inspectSpaceMeta(spaceId);
      return meta.sha;
    },

    async runQwen21({
      inputImageBuffers,
      prompt,
      negativePrompt,
      width,
      height,
      seed,
    }) {
      const token = getConfiguredHfToken();
      const revision = (await inspectSpaceMeta(SPACE_QWEN_21)).sha;
      const client = await Client.connect(
        SPACE_QWEN_21,
        token ? { token: token as `hf_${string}` } : undefined
      );
      try {
        const galleryItems = inputImageBuffers.map((item, idx) => ({
          image: handle_file(item.buffer),
          caption: item.caption || `ref_${idx + 1}`,
        }));

        const prep = await client.predict("/prepare_request", {
          input_images: galleryItems,
          original_prompt: prompt,
          enable_extend: false,
          custom_size: true,
          quality: "speed",
          seed: seed ?? 0,
          randomize_seed: seed == null,
        });
        const prepData = Array.isArray(prep.data) ? prep.data : [];
        const resolvedSeed =
          typeof prepData[1] === "number" ? prepData[1] : seed ?? 42;
        const rewrittenPrompt =
          typeof prepData[2] === "string" && prepData[2].trim()
            ? prepData[2]
            : undefined;

        const gen = await client.predict("/generate_request", {
          original_prompt: prompt,
          enable_extend: false,
          custom_size: true,
          log_dir: "./generation_logs_paper_case",
          seed: resolvedSeed,
          height,
          width,
          // Qwen 2.1 app.py doubles GPU duration when negative_prompt is non-empty while true_cfg_scale=1.0
          negative_prompt: " ",
        });
        const genData = Array.isArray(gen.data) ? gen.data : [];
        const fileUrl = extractFileUrlFromGradioOutput(genData[0]);
        if (!fileUrl) {
          throw new GradioSpaceError({
            kind: "download_error",
            spaceId: SPACE_QWEN_21,
            message: "Qwen 2.1 не вернул URL готового изображения.",
          });
        }
        return {
          fileUrl,
          seed: resolvedSeed,
          rewrittenPrompt,
          revision,
          authHeaders: await buildAuthHeaders(client),
        };
      } finally {
        client.close();
      }
    },

    async runQwenEditFallback({
      inputImageBuffers,
      prompt,
      width,
      height,
      seed,
    }) {
      const token = getConfiguredHfToken();
      const revision = (await inspectSpaceMeta(SPACE_QWEN_EDIT_FALLBACK)).sha;
      const client = await Client.connect(
        SPACE_QWEN_EDIT_FALLBACK,
        token ? { token: token as `hf_${string}` } : undefined
      );
      try {
        const galleryItems = inputImageBuffers.map((item, idx) => ({
          image: handle_file(item.buffer),
          caption: item.caption || `ref_${idx + 1}`,
        }));
        const res = await client.predict("/infer", {
          images: galleryItems,
          prompt,
          seed: seed ?? 42,
          randomize_seed: seed == null,
          true_guidance_scale: 4,
          num_inference_steps: 28,
          height,
          width,
          rewrite_prompt: false,
        });
        const data = Array.isArray(res.data) ? res.data : [];
        const fileUrl = extractFileUrlFromGradioOutput(data[0]);
        if (!fileUrl) {
          throw new GradioSpaceError({
            kind: "download_error",
            spaceId: SPACE_QWEN_EDIT_FALLBACK,
            message: "Qwen-Image-Edit-2511 не вернул URL готового изображения.",
          });
        }
        return {
          fileUrl,
          seed: typeof data[1] === "number" ? data[1] : seed,
          revision,
          authHeaders: await buildAuthHeaders(client),
        };
      } finally {
        client.close();
      }
    },

    async runWanFast({
      startImageBuffer,
      prompt,
      negativePrompt,
      durationSeconds,
      steps = 6,
      seed,
    }) {
      const token = getConfiguredHfToken();
      const revision = (await inspectSpaceMeta(SPACE_WAN_FAST)).sha;
      const client = await Client.connect(
        SPACE_WAN_FAST,
        token ? { token: token as `hf_${string}` } : undefined
      );
      try {
        const res = await client.predict("/generate_video", {
          input_image: handle_file(startImageBuffer),
          prompt,
          steps,
          negative_prompt: negativePrompt,
          duration_seconds: Math.max(0.5, Math.min(5.0, durationSeconds)),
          guidance_scale: 1,
          guidance_scale_2: 1,
          seed: seed ?? 42,
          randomize_seed: seed == null,
        });
        const data = Array.isArray(res.data) ? res.data : [];
        const fileUrl = extractFileUrlFromGradioOutput(data[0]);
        if (!fileUrl) {
          throw new GradioSpaceError({
            kind: "download_error",
            spaceId: SPACE_WAN_FAST,
            message: "Wan Fast не вернул URL готового MP4.",
          });
        }
        return {
          fileUrl,
          seed: typeof data[1] === "number" ? data[1] : seed,
          revision,
          authHeaders: await buildAuthHeaders(client),
        };
      } finally {
        client.close();
      }
    },

    async runWanFirstLast({
      startImageBuffer,
      endImageBuffer,
      prompt,
      negativePrompt,
      durationSeconds,
      steps = 8,
      seed,
    }) {
      const token = getConfiguredHfToken();
      const revision = (await inspectSpaceMeta(SPACE_WAN_FIRST_LAST)).sha;
      const client = await Client.connect(
        SPACE_WAN_FIRST_LAST,
        token ? { token: token as `hf_${string}` } : undefined
      );
      try {
        const res = await client.predict("/generate_video", {
          start_image_pil: handle_file(startImageBuffer),
          end_image_pil: handle_file(endImageBuffer),
          prompt,
          negative_prompt: negativePrompt,
          duration_seconds: Math.max(0.5, Math.min(5.1, durationSeconds)),
          steps,
          guidance_scale: 1,
          guidance_scale_2: 1,
          seed: seed ?? 42,
          randomize_seed: seed == null,
        });
        const data = Array.isArray(res.data) ? res.data : [];
        const fileUrl = extractFileUrlFromGradioOutput(data[0]);
        if (!fileUrl) {
          throw new GradioSpaceError({
            kind: "download_error",
            spaceId: SPACE_WAN_FIRST_LAST,
            message: "Wan First/Last не вернул URL готового MP4.",
          });
        }
        return {
          fileUrl,
          seed: typeof data[1] === "number" ? data[1] : seed,
          revision,
          authHeaders: await buildAuthHeaders(client),
        };
      } finally {
        client.close();
      }
    },

    async downloadFile(url, authHeaders, refreshAuthHeaders) {
      if (!isAllowedSpaceDownloadUrl(url)) {
        throw new GradioSpaceError({
          kind: "download_error",
          spaceId: "external",
          message: `Отклонён недоверенный URL результата: ${url}`,
        });
      }

      const attemptFetch = async (headers?: Record<string, string>) => {
        const cleanHeaders: Record<string, string> = {};
        if (headers?.Authorization) {
          cleanHeaders.Authorization = headers.Authorization;
        }
        return fetch(url, {
          headers: cleanHeaders,
          signal: AbortSignal.timeout(45000),
        });
      };

      let resp = await attemptFetch(authHeaders);
      if (resp.status === 403 || resp.status === 401) {
        const refreshed = refreshAuthHeaders
          ? await refreshAuthHeaders()
          : await buildAuthHeaders();
        resp = await attemptFetch(refreshed);
      }

      if (!resp.ok) {
        throw new GradioSpaceError({
          kind: "download_error",
          spaceId: "download",
          message: `Сбой скачивания файла результата (${resp.status} ${resp.statusText}).`,
        });
      }
      const arr = await resp.arrayBuffer();
      return Buffer.from(arr);
    },
  };
}

export interface VisualCacheEntry {
  cacheKey: string;
  ext: "png" | "mp4";
  record: Omit<VisualAssetRecord, "localPath" | "previewUrl" | "cached">;
}

/**
 * The free route reads English too. WaveSpeed tasks pass this gate in
 * obtainResult; the Spaces route used to send its prompt as it came.
 */
async function withEnglishPrompts<T extends { prompt: string; negativePrompt: string; onLog?: (msg: string, level?: "info" | "warn" | "error") => void }>(
  params: T
): Promise<T> {
  const { input, translated } = await englishModelInput({
    prompt: params.prompt,
    negative_prompt: params.negativePrompt,
  });
  if (!translated.length) return params;
  params.onLog?.(`Русский текст в задании переведён на английский: ${translated.length} фрагм.`, "warn");
  return { ...params, prompt: String(input.prompt), negativePrompt: String(input.negative_prompt) };
}

export class SpaceVisualService {
  private readonly cacheDir: string;
  private readonly transport: SpaceTransport;

  constructor(options?: { cacheDir?: string; transport?: SpaceTransport }) {
    this.cacheDir =
      options?.cacheDir ?? path.resolve(process.cwd(), "data/visual-cache");
    this.transport = options?.transport ?? createDefaultGradioTransport();
  }

  private async computeCacheKey(payload: unknown): Promise<string> {
    return crypto
      .createHash("sha256")
      .update(JSON.stringify(payload))
      .digest("hex");
  }

  private async readFromCache(
    cacheKey: string,
    destPath: string,
    previewUrl?: string
  ): Promise<VisualAssetRecord | null> {
    const metaPath = path.join(this.cacheDir, `${cacheKey}.json`);
    try {
      const raw = await fs.readFile(metaPath, "utf8");
      const entry = JSON.parse(raw) as VisualCacheEntry;
      const binPath = path.join(this.cacheDir, `${cacheKey}.${entry.ext}`);
      const bytes = await fs.readFile(binPath);
      const actualHash = await sha256Buffer(bytes);
      if (actualHash !== entry.record.sha256) {
        return null;
      }
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.writeFile(destPath, bytes);
      return {
        ...entry.record,
        localPath: destPath,
        previewUrl,
        cached: true,
      };
    } catch {
      return null;
    }
  }

  private async writeToCache(
    cacheKey: string,
    ext: "png" | "mp4",
    bytes: Buffer,
    record: Omit<VisualAssetRecord, "localPath" | "previewUrl" | "cached">
  ): Promise<void> {
    await fs.mkdir(this.cacheDir, { recursive: true });
    const binPath = path.join(this.cacheDir, `${cacheKey}.${ext}`);
    const metaPath = path.join(this.cacheDir, `${cacheKey}.json`);
    await fs.writeFile(binPath, bytes);
    const entry: VisualCacheEntry = { cacheKey, ext, record };
    await fs.writeFile(metaPath, JSON.stringify(entry, null, 2), "utf8");
  }

  private async runWithBoundedRetries<T>(
    spaceId: string,
    fn: () => Promise<T>,
    maxRetries = 2
  ): Promise<T> {
    let lastErr: GradioSpaceError | undefined;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await fn();
      } catch (err) {
        const classified = classifySpaceError(err, spaceId);
        lastErr = classified;
        if (!classified.retryable || attempt === maxRetries) {
          throw classified;
        }
        await new Promise((r) => setTimeout(r, 2500 * (attempt + 1)));
      }
    }
    throw lastErr!;
  }

  async generateKeyframe(params: {
    kind: "backdrop" | "start_frame" | "end_frame";
    orderId?: string;
    reservationKey?: string;
    destPath: string;
    previewUrl?: string;
    inputImages: Array<{ path: string; caption?: string }>;
    prompt: string;
    negativePrompt: string;
    width?: number;
    height?: number;
    seed?: number;
    onLog?: (msg: string, level?: "info" | "warn" | "error") => void;
  }): Promise<VisualAssetRecord> {
    params = await withEnglishPrompts(params);
    const width = params.width ?? DEFAULT_KEYFRAME_WIDTH;
    const height = params.height ?? DEFAULT_KEYFRAME_HEIGHT;

    const inputBuffers: Array<{ buffer: Buffer; caption?: string; hash: string }> = [];
    for (const img of params.inputImages) {
      const buf = await fs.readFile(img.path);
      const hash = await sha256Buffer(buf);
      inputBuffers.push({ buffer: buf, caption: img.caption, hash });
    }

    const cacheKey = await this.computeCacheKey({
      styleVersion: STYLE_PROFILE_VERSION,
      kind: params.kind,
      operation: "qwen_keyframe",
      width,
      height,
      prompt: params.prompt,
      negativePrompt: params.negativePrompt,
      inputHashes: inputBuffers.map((b) => b.hash),
      seed: params.seed ?? "auto",
    });

    const hit = await this.readFromCache(cacheKey, params.destPath, params.previewUrl);
    if (hit) {
      params.onLog?.(`Кэш-попадание для ${params.kind} (${hit.sha256.slice(0, 10)})`);
      return hit;
    }

    return runWithGpuLock(async () => {
      // Double-check cache inside lock
      const hitAfterLock = await this.readFromCache(
        cacheKey,
        params.destPath,
        params.previewUrl
      );
      if (hitAfterLock) return hitAfterLock;

      let usedSpace = SPACE_QWEN_21;
      let usedOp = "/prepare_request + /generate_request";
      let output: {
        fileUrl: string;
        seed?: number;
        rewrittenPrompt?: string;
        revision?: string;
        authHeaders?: Record<string, string>;
      };

      try {
        output = await this.runWithBoundedRetries(SPACE_QWEN_21, () =>
          this.transport.runQwen21({
            inputImageBuffers: inputBuffers.map((b) => ({
              buffer: b.buffer,
              caption: b.caption,
            })),
            prompt: params.prompt,
            negativePrompt: params.negativePrompt,
            width,
            height,
            seed: params.seed,
          })
        );
      } catch (err) {
        const classified = classifySpaceError(err, SPACE_QWEN_21);
        const allowFallback =
          classified.kind === "schema_error" || classified.kind === "space_waking";
        if (!allowFallback) {
          throw classified;
        }
        params.onLog?.(
          `Qwen-Image-2.1 недоступен или изменил схему (${classified.message}); переключаемся на резервный бесплатный ${SPACE_QWEN_EDIT_FALLBACK}.`,
          "warn"
        );
        usedSpace = SPACE_QWEN_EDIT_FALLBACK;
        usedOp = "/infer";
        output = await this.runWithBoundedRetries(SPACE_QWEN_EDIT_FALLBACK, () =>
          this.transport.runQwenEditFallback({
            inputImageBuffers: inputBuffers.map((b) => ({
              buffer: b.buffer,
              caption: b.caption,
            })),
            prompt: params.prompt,
            width,
            height,
            seed: params.seed,
          })
        );
      }

      const bytes = await this.transport.downloadFile(
        output.fileUrl,
        output.authHeaders,
        async (): Promise<Record<string, string>> => {
          const tok = getConfiguredHfToken();
          const h: Record<string, string> = {};
          if (tok) h.Authorization = `Bearer ${tok}`;
          return h;
        }
      );
      if (bytes.length < 512) {
        throw new GradioSpaceError({
          kind: "download_error",
          spaceId: usedSpace,
          message: `Скачанный файл изображения слишком мал (${bytes.length} байт).`,
        });
      }

      await fs.mkdir(path.dirname(params.destPath), { recursive: true });
      await fs.writeFile(params.destPath, bytes);
      const probed = await probeMediaDetails(params.destPath);
      if (!probed.hasVideoStream || probed.width < 64 || probed.height < 64) {
        throw new GradioSpaceError({
          kind: "download_error",
          spaceId: usedSpace,
          message: "Скачанное изображение не прошло проверку декодирования ffprobe.",
        });
      }

      const costNote = await getHfQuotaCostNote();
      const sha256 = await sha256Buffer(bytes);
      const baseRecord: Omit<VisualAssetRecord, "localPath" | "previewUrl" | "cached"> = {
        kind: params.kind,
        model: usedSpace,
        spaceId: usedSpace,
        spaceRevision: output.revision,
        operation: usedOp,
        seed: output.seed,
        prompt: output.rewrittenPrompt || params.prompt,
        negativePrompt: params.negativePrompt,
        paramsSummary: `${width}×${height}`,
        sha256,
        width: probed.width,
        height: probed.height,
        originalWidth: probed.width,
        originalHeight: probed.height,
        costNote,
        source: this.transport.sourceKind,
        createdAt: new Date().toISOString(),
      };

      await this.writeToCache(cacheKey, "png", bytes, baseRecord);
      return {
        ...baseRecord,
        localPath: params.destPath,
        previewUrl: params.previewUrl,
        cached: false,
      };
    });
  }

  async generateMotionClip(params: {
    mode: Exclude<ResolvedWanMode, "animatic">;
    orderId?: string;
    reservationKey?: string;
    destPath: string;
    previewUrl?: string;
    startFramePath: string;
    endFramePath?: string;
    prompt: string;
    negativePrompt: string;
    durationSeconds?: number;
    steps?: number;
    seed?: number;
    onLog?: (msg: string, level?: "info" | "warn" | "error") => void;
  }): Promise<VisualAssetRecord> {
    params = await withEnglishPrompts(params);
    const durationSeconds = Math.max(
      2.0,
      Math.min(4.5, params.durationSeconds ?? DEFAULT_WAN_DURATION_SEC)
    );
    const startBuf = await fs.readFile(params.startFramePath);
    const startHash = await sha256Buffer(startBuf);

    let endBuf: Buffer | undefined;
    let endHash: string | undefined;
    if (params.mode === "wan_first_last") {
      if (!params.endFramePath) {
        throw new Error("Для режима Wan First/Last требуется конечный кадр.");
      }
      endBuf = await fs.readFile(params.endFramePath);
      endHash = await sha256Buffer(endBuf);
    }

    const spaceId =
      params.mode === "wan_first_last" ? SPACE_WAN_FIRST_LAST : SPACE_WAN_FAST;

    const cacheKey = await this.computeCacheKey({
      styleVersion: STYLE_PROFILE_VERSION,
      kind: "clip",
      mode: params.mode,
      spaceId,
      durationSeconds,
      steps: params.steps ?? (params.mode === "wan_first_last" ? 8 : 6),
      prompt: params.prompt,
      negativePrompt: params.negativePrompt,
      startHash,
      endHash: endHash ?? null,
      seed: params.seed ?? "auto",
    });

    const hit = await this.readFromCache(cacheKey, params.destPath, params.previewUrl);
    if (hit) {
      params.onLog?.(`Кэш-попадание для клипа ${params.mode} (${hit.sha256.slice(0, 10)})`);
      return hit;
    }

    return runWithGpuLock(async () => {
      const hitAfterLock = await this.readFromCache(
        cacheKey,
        params.destPath,
        params.previewUrl
      );
      if (hitAfterLock) return hitAfterLock;

      const output = await this.runWithBoundedRetries(spaceId, () =>
        params.mode === "wan_first_last"
          ? this.transport.runWanFirstLast({
              startImageBuffer: startBuf,
              endImageBuffer: endBuf!,
              prompt: params.prompt,
              negativePrompt: params.negativePrompt,
              durationSeconds,
              steps: params.steps ?? 8,
              seed: params.seed,
            })
          : this.transport.runWanFast({
              startImageBuffer: startBuf,
              prompt: params.prompt,
              negativePrompt: params.negativePrompt,
              durationSeconds,
              steps: params.steps ?? 6,
              seed: params.seed,
            })
      );

      const bytes = await this.transport.downloadFile(
        output.fileUrl,
        output.authHeaders,
        async (): Promise<Record<string, string>> => {
          const tok = getConfiguredHfToken();
          const h: Record<string, string> = {};
          if (tok) h.Authorization = `Bearer ${tok}`;
          return h;
        }
      );
      if (bytes.length < 1024) {
        throw new GradioSpaceError({
          kind: "download_error",
          spaceId,
          message: `Скачанный MP4-клип слишком мал (${bytes.length} байт).`,
        });
      }

      await fs.mkdir(path.dirname(params.destPath), { recursive: true });
      await fs.writeFile(params.destPath, bytes);
      const probed = await probeMediaDetails(params.destPath);
      if (!probed.hasVideoStream || probed.durationSec <= 0.2) {
        throw new GradioSpaceError({
          kind: "download_error",
          spaceId,
          message: "Скачанный MP4-клип не декодируется через ffprobe.",
        });
      }

      const costNote = await getHfQuotaCostNote();
      const sha256 = await sha256Buffer(bytes);
      const baseRecord: Omit<VisualAssetRecord, "localPath" | "previewUrl" | "cached"> = {
        kind: "clip",
        mode: params.mode,
        model: spaceId,
        spaceId,
        spaceRevision: output.revision,
        operation: "/generate_video",
        seed: output.seed,
        prompt: params.prompt,
        negativePrompt: params.negativePrompt,
        paramsSummary: `duration=${durationSeconds}s, steps=${params.steps ?? (params.mode === "wan_first_last" ? 8 : 6)}`,
        sha256,
        width: probed.width,
        height: probed.height,
        originalWidth: probed.width,
        originalHeight: probed.height,
        durationSec: Number(probed.durationSec.toFixed(2)),
        fps: probed.fps || 16,
        costNote,
        source: this.transport.sourceKind,
        createdAt: new Date().toISOString(),
      };

      await this.writeToCache(cacheKey, "mp4", bytes, baseRecord);
      return {
        ...baseRecord,
        localPath: params.destPath,
        previewUrl: params.previewUrl,
        cached: false,
      };
    });
  }
}

export const defaultSpaceVisualService = new SpaceVisualService();
