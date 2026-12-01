import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { GroundingSource } from "./types.js";

const execFileAsync = promisify(execFile);

/**
 * Every thinking role of the studio — fact desk, writers' room, critic, owner
 * revisions, point edits, art-director keyframe check and the final auditor —
 * runs on one model chosen by the owner (2026-12-01): Claude Sonnet 5.5.
 * Voices stay on Gemini TTS. There is no silent downgrade to a weaker model:
 * on overload the SDK retries the same model, then the order pauses with a
 * clear message.
 */
export const THINKING_MODEL = process.env.CLAUDE_THINKING_MODEL?.trim() || "claude-sonnet-5-5";
export const THINKING_MODEL_LABEL = "Claude Sonnet 5.5";

/** USD per 1M tokens (Claude API list prices, December 2026). Thinking is billed as output. */
export const THINKING_PRICE_PER_M = {
  input: Number(process.env.CLAUDE_PRICE_INPUT_PER_M) || 2,
  output: Number(process.env.CLAUDE_PRICE_OUTPUT_PER_M) || 10,
  cacheRead: Number(process.env.CLAUDE_PRICE_CACHE_READ_PER_M) || 0.1,
  cacheWrite: Number(process.env.CLAUDE_PRICE_CACHE_WRITE_PER_M) || 2.5,
};
/** Claude web search: $10 per 1,000 searches. */
export const WEB_SEARCH_PRICE_USD = 0.01;
/**
 * Web search tool version. Live check 2026-12-01: web_search_20260209 filters
 * results through its own code, answered without citations and in a real
 * fact check ran out of searches with nothing readable; web_search_20250305
 * returned the pages with inline citations at about half the tokens.
 */
export const WEB_SEARCH_TOOL = process.env.CLAUDE_WEB_SEARCH_TOOL?.trim() || "web_search_20250305";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export class ThinkingUnavailableError extends Error {
  constructor(
    message: string,
    readonly kind: "no_key" | "auth" | "billing" | "overload" | "refusal" | "truncated" | "bad_request"
  ) {
    super(message);
    this.name = "ThinkingUnavailableError";
  }
}

export interface ThinkingUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  webSearches: number;
  usd: number;
}

export const ZERO_USAGE: ThinkingUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  webSearches: 0,
  usd: 0,
};

export function addUsage(a: ThinkingUsage, b: ThinkingUsage): ThinkingUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    webSearches: a.webSearches + b.webSearches,
    usd: Math.round((a.usd + b.usd) * 1e6) / 1e6,
  };
}

export function priceUsage(u: Omit<ThinkingUsage, "usd">): number {
  const usd =
    (u.inputTokens * THINKING_PRICE_PER_M.input +
      u.outputTokens * THINKING_PRICE_PER_M.output +
      u.cacheReadTokens * THINKING_PRICE_PER_M.cacheRead +
      u.cacheWriteTokens * THINKING_PRICE_PER_M.cacheWrite) /
      1_000_000 +
    u.webSearches * WEB_SEARCH_PRICE_USD;
  return Math.round(usd * 1e6) / 1e6;
}

/**
 * Variable names the studio reads its Claude key from, in order. The second
 * name exists for hosts that reserve ANTHROPIC_API_KEY for their own use
 * (Claude Code cloud environments do not pass it to commands).
 */
export const THINKING_KEY_VARS = ["ANTHROPIC_API_KEY", "STUDIO_ANTHROPIC_API_KEY"] as const;

/** Name of the variable that holds the key (never the value), or undefined. */
export function thinkingKeySource(): (typeof THINKING_KEY_VARS)[number] | undefined {
  return THINKING_KEY_VARS.find((name) => Boolean(process.env[name]?.trim()));
}

export function hasThinkingKey(): boolean {
  return Boolean(thinkingKeySource());
}

/* ---------- JSON schema helpers (structured outputs) ----------
 * Structured outputs need additionalProperties:false on every object and no
 * numeric/length constraints. Every property is required: an empty string or
 * empty array stands for "not needed", which keeps the grammar simple. */
export type JsonSchema = Record<string, unknown>;
export const js = {
  str: { type: "string" } as JsonSchema,
  int: { type: "integer" } as JsonSchema,
  num: { type: "number" } as JsonSchema,
  bool: { type: "boolean" } as JsonSchema,
  arr: (items: JsonSchema): JsonSchema => ({ type: "array", items }),
  obj: (properties: Record<string, JsonSchema>): JsonSchema => ({
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  }),
};

/* ---------- images ---------- */

/**
 * Keyframes are full-size renders; Claude bills images by pixel area, so they
 * are scaled to at most 1024 px on the long side (faces and props stay
 * readable). Falls back to the original bytes if ffmpeg is unavailable.
 */
export async function loadImageForClaude(
  filePath: string,
  maxSide = 1024
): Promise<{ data: string; mediaType: "image/jpeg" | "image/png" }> {
  const tmp = path.join(
    os.tmpdir(),
    `claude_img_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`
  );
  try {
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-i",
        filePath,
        "-vf",
        `scale='if(gt(iw,ih),min(${maxSide},iw),-2)':'if(gt(iw,ih),-2,min(${maxSide},ih))'`,
        "-frames:v",
        "1",
        "-q:v",
        "3",
        tmp,
      ],
      { timeout: 20000 }
    );
    const bytes = await fs.readFile(tmp);
    return { data: bytes.toString("base64"), mediaType: "image/jpeg" };
  } catch {
    const bytes = await fs.readFile(filePath);
    return {
      data: bytes.toString("base64"),
      mediaType: filePath.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg",
    };
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

/* ---------- the call ---------- */

export interface ThinkingRequest {
  /** Short label for logs and error messages, e.g. "script" or "keyframe_qa". */
  role: string;
  /** Role instruction (who the model is in this call). */
  system: string;
  /**
   * Large stable context shared by several calls of one episode (editorial
   * standard, cast cards, tone, craft rules). Sent first and cached, so the
   * concept, script, critic and revision calls pay for it once.
   */
  sharedContext?: string;
  prompt: string;
  /** Local image files placed before the prompt text, in order. */
  images?: Array<{ path: string; caption?: string; maxSide?: number }>;
  /** JSON schema for the answer; the text is then guaranteed to parse. */
  schema?: JsonSchema;
  effort?: Effort;
  maxTokens?: number;
  /** Lets the model search the web (fact desk). Incompatible with `schema`. */
  webSearch?: { maxUses: number; toolType?: string };
  timeoutMs?: number;
}

export interface ThinkingResult {
  text: string;
  model: string;
  /** True when Anthropic re-ran a declined request on its fallback model. */
  usedFallback: boolean;
  usage: ThinkingUsage;
  /** Pages the answer actually cites (web search only). */
  citedSources: GroundingSource[];
  /** Every page the search returned. */
  searchedSources: GroundingSource[];
}

type MessagesLike = {
  create: (params: Record<string, unknown>, options?: Record<string, unknown>) => Promise<unknown>;
  stream: (
    params: Record<string, unknown>,
    options?: Record<string, unknown>
  ) => { finalMessage: () => Promise<unknown> };
};

let clientOverride: { beta: { messages: MessagesLike } } | null = null;
/** Tests inject a fake client here. */
export function setThinkingClientForTests(client: { beta: { messages: MessagesLike } } | null): void {
  clientOverride = client;
}

let cachedClient: Anthropic | null = null;
function getClient(): { beta: { messages: MessagesLike } } {
  if (clientOverride) return clientOverride;
  if (!hasThinkingKey()) {
    throw new ThinkingUnavailableError(
      "Не задан серверный ключ Claude: ANTHROPIC_API_KEY (или STUDIO_ANTHROPIC_API_KEY). Добавьте его в Settings → Secrets и нажмите «Продолжить».",
      "no_key"
    );
  }
  // The SDK retries 429, 5xx and overloaded responses with backoff on the same model.
  // The address is pinned: development containers may set ANTHROPIC_BASE_URL
  // for their own tools, and the studio's key must only go to the public API.
  cachedClient ??= new Anthropic({
    // An explicit key: the SDK then ignores every other credential source of the host.
    apiKey: process.env[thinkingKeySource()!]!.trim(),
    maxRetries: 4,
    baseURL: process.env.CLAUDE_API_BASE_URL?.trim() || "https://api.anthropic.com",
  });
  return cachedClient as unknown as { beta: { messages: MessagesLike } };
}

/** Server-side refusal fallback; dropped automatically if the account rejects the beta. */
let fallbacksEnabled = process.env.CLAUDE_REFUSAL_FALLBACK !== "0";

interface RawBlock {
  type: string;
  text?: string;
  citations?: Array<{ type: string; url?: string; title?: string | null; cited_text?: string }> | null;
  content?: unknown;
}

interface RawMessage {
  model: string;
  content: RawBlock[];
  stop_reason: string | null;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
    server_tool_use?: { web_search_requests?: number } | null;
    iterations?: Array<{ type: string }> | null;
  };
}

function mapError(err: unknown, role: string): Error {
  if (err instanceof ThinkingUnavailableError) return err;
  const ctx = `[${role}]`;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    const source = thinkingKeySource();
    const value = source ? process.env[source]?.trim() ?? "" : "";
    // A hint about the shape only; the value itself is never shown.
    const formatHint = value.startsWith("apikey_")
      ? " Сохранён ID ключа из списка в Console (начинается с «apikey_»), а не сам ключ. Нужен секретный ключ, начинающийся с «sk-ant-»: он показывается один раз в окне сразу после Create Key; если он не сохранён, создайте новый ключ."
      : value && !value.startsWith("sk-ant-")
        ? " Значение не похоже на ключ Claude API: такие ключи начинаются с «sk-ant-» и создаются в console.anthropic.com → API Keys (полностью показываются один раз при создании)."
        : "";
    return new ThinkingUnavailableError(
      `Ключ Claude (${source ?? "ANTHROPIC_API_KEY"}) отклонён ${ctx}. Проверьте ключ в Settings → Secrets.${formatHint}`,
      "auth"
    );
  }
  if (err instanceof Anthropic.APIError) {
    const type = (err as { type?: string }).type ?? "";
    const msg = (err.message || "").replace(/sk-ant-[A-Za-z0-9_-]+/g, "[KEY]").slice(0, 240);
    if (err.status === 402 || type === "billing_error" || /credit balance/i.test(msg)) {
      return new ThinkingUnavailableError(
        `На счёте Anthropic не хватает средств ${ctx}. Пополните баланс в console.anthropic.com → Billing и нажмите «Продолжить». Слабой моделью студия не пишет.`,
        "billing"
      );
    }
    if (err instanceof Anthropic.RateLimitError || err.status === 529 || (err.status ?? 0) >= 500) {
      return new ThinkingUnavailableError(
        `${THINKING_MODEL_LABEL} сейчас перегружен или упёрся в лимит ${ctx}. Слабой моделью студия не пишет: нажмите «Продолжить» через несколько минут.`,
        "overload"
      );
    }
    return new ThinkingUnavailableError(`Claude API ${err.status ?? ""} ${ctx}: ${msg}`, "bad_request");
  }
  if (err instanceof Anthropic.APIConnectionError || (err instanceof Error && /timed? ?out/i.test(err.message))) {
    return new ThinkingUnavailableError(
      `${THINKING_MODEL_LABEL} не ответил вовремя ${ctx}. Нажмите «Продолжить» через несколько минут.`,
      "overload"
    );
  }
  return err instanceof Error ? err : new Error(String(err));
}

function isFallbackRejection(err: unknown): boolean {
  return (
    err instanceof Anthropic.BadRequestError &&
    /fallback|server-side-fallback|anthropic-beta/i.test(err.message || "")
  );
}

export async function runThinking(req: ThinkingRequest): Promise<ThinkingResult> {
  const client = getClient();
  if (req.schema && req.webSearch) {
    throw new Error("runThinking: web search and a JSON schema cannot be combined");
  }

  const system: Array<Record<string, unknown>> = [];
  if (req.sharedContext) {
    system.push({ type: "text", text: req.sharedContext, cache_control: { type: "ephemeral" } });
  }
  system.push({ type: "text", text: req.system });

  const content: Array<Record<string, unknown>> = [];
  for (const img of req.images ?? []) {
    try {
      const { data, mediaType } = await loadImageForClaude(img.path, img.maxSide);
      if (img.caption) content.push({ type: "text", text: img.caption });
      content.push({ type: "image", source: { type: "base64", media_type: mediaType, data } });
    } catch {
      // unreadable image: the prompt says how many images to expect, the model notes the gap
    }
  }
  content.push({ type: "text", text: req.prompt });

  const messages: Array<Record<string, unknown>> = [{ role: "user", content }];
  const outputConfig: Record<string, unknown> = { effort: req.effort ?? "high" };
  if (req.schema) outputConfig.format = { type: "json_schema", schema: req.schema };

  const usage: Omit<ThinkingUsage, "usd"> = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    webSearches: 0,
  };
  const textParts: string[] = [];
  const cited = new Map<string, GroundingSource>();
  const searched = new Map<string, GroundingSource>();
  const checkedAt = new Date().toISOString().slice(0, 10);
  let model = THINKING_MODEL;
  let usedFallback = false;

  // A web-search turn can pause; the paused content is sent back to continue it.
  for (let round = 0; round < 4; round++) {
    const params: Record<string, unknown> = {
      model: THINKING_MODEL,
      max_tokens: req.maxTokens ?? 16000,
      system,
      messages,
      output_config: outputConfig,
    };
    if (req.webSearch) {
      params.tools = [
        { type: req.webSearch.toolType ?? WEB_SEARCH_TOOL, name: "web_search", max_uses: req.webSearch.maxUses },
      ];
    }
    const send = async (withFallback: boolean) => {
      const p = withFallback
        ? { ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }
        : params;
      return (await client.beta.messages
        .stream(p, { timeout: req.timeoutMs ?? 600_000 })
        .finalMessage()) as RawMessage;
    };

    let message: RawMessage;
    try {
      try {
        message = await send(fallbacksEnabled);
      } catch (err) {
        if (fallbacksEnabled && isFallbackRejection(err)) {
          fallbacksEnabled = false;
          message = await send(false);
        } else {
          throw err;
        }
      }
    } catch (err) {
      throw mapError(err, req.role);
    }

    model = message.model || model;
    usage.inputTokens += message.usage.input_tokens ?? 0;
    usage.outputTokens += message.usage.output_tokens ?? 0;
    usage.cacheReadTokens += message.usage.cache_read_input_tokens ?? 0;
    usage.cacheWriteTokens += message.usage.cache_creation_input_tokens ?? 0;
    usage.webSearches += message.usage.server_tool_use?.web_search_requests ?? 0;
    if ((message.usage.iterations ?? []).some((it) => it.type === "fallback_message")) usedFallback = true;

    for (const block of message.content) {
      if (block.type === "fallback") usedFallback = true;
      if (block.type === "text" && typeof block.text === "string") {
        textParts.push(block.text);
        for (const c of block.citations ?? []) {
          if (c.type === "web_search_result_location" && c.url && !cited.has(c.url)) {
            cited.set(c.url, {
              title: c.title?.trim() || c.url,
              uri: c.url,
              snippet: c.cited_text?.slice(0, 300),
              checkedAt,
            });
          }
        }
      }
      if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
        for (const r of block.content as Array<{ type: string; url?: string; title?: string }>) {
          if (r.type === "web_search_result" && r.url && !searched.has(r.url)) {
            searched.set(r.url, { title: r.title?.trim() || r.url, uri: r.url, checkedAt });
          }
        }
      }
    }

    if (message.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: message.content });
      continue;
    }
    if (message.stop_reason === "refusal") {
      throw new ThinkingUnavailableError(
        `${THINKING_MODEL_LABEL} отказался выполнять шаг «${req.role}». Переформулируйте тему или правку и попробуйте снова.`,
        "refusal"
      );
    }
    if (message.stop_reason === "max_tokens") {
      throw new ThinkingUnavailableError(
        `Ответ ${THINKING_MODEL_LABEL} на шаге «${req.role}» обрезан по длине. Нажмите «Продолжить» ещё раз; если повторится — сократите задание.`,
        "truncated"
      );
    }
    break;
  }

  return {
    text: textParts.join("").trim(),
    model,
    usedFallback,
    usage: { ...usage, usd: priceUsage(usage) },
    citedSources: Array.from(cited.values()),
    searchedSources: Array.from(searched.values()),
  };
}

/** runThinking + JSON.parse of a schema-constrained answer. */
export async function runThinkingJson<T>(
  req: ThinkingRequest & { schema: JsonSchema }
): Promise<{ data: T } & ThinkingResult> {
  const res = await runThinking(req);
  try {
    return { ...res, data: JSON.parse(res.text || "{}") as T };
  } catch {
    throw new ThinkingUnavailableError(
      `${THINKING_MODEL_LABEL} вернул неразборчивый ответ на шаге «${req.role}». Нажмите «Продолжить» ещё раз.`,
      "bad_request"
    );
  }
}

/** Label stored on the order ("written by …"). */
export function modelLabel(res: Pick<ThinkingResult, "model" | "usedFallback">): string {
  return res.usedFallback ? `${res.model} (резервная модель Anthropic после отказа)` : res.model;
}
