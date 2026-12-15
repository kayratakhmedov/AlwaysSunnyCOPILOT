import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
/** A web source the model cited or searched. */
export interface GroundingSource { title?: string; uri: string; snippet?: string; checkedAt?: string }
import { studioDataDir } from "./libraryRoot.js";

const execFileAsync = promisify(execFile);

/** USD per 1M tokens. Thinking is billed as output. */
export interface ThinkingPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ThinkingModelSpec {
  id: string;
  label: string;
  price: ThinkingPrice;
  /** Prices for a request whose prompt is above `threshold` tokens. */
  longPrompt?: { threshold: number; price: ThinkingPrice };
  /** Server-side refusal fallback ("fallbacks": "default") is available. */
  serverFallback: boolean;
}

/**
 * Models the studio can think with (Claude API list prices, model table of
 * 2026-11; capabilities checked through the Models API on 2026-12-02: both
 * take images, structured outputs, effort and web search).
 */
export const THINKING_MODELS: Record<string, ThinkingModelSpec> = {
  "claude-haiku-5-5": {
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    // Cache prices follow the usual ratios (read 0.1×, write 1.25× of input).
    price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    longPrompt: { threshold: 100_000, price: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 } },
    // Haiku 5.5 has no server-side refusal fallback.
    serverFallback: false,
  },
  "claude-sonnet-5-5": {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
    serverFallback: true,
  },
};

/**
 * Every thinking role of the studio — fact desk, writers' room, critic, owner
 * revisions, musician, frame / clip / master / storyboard checks and the final
 * auditor — runs on the model chosen by the owner: Claude Haiku 5.5 since
 * 2026-12-02 (Sonnet 5.5 before; about 20× cheaper per token, same API).
 * CLAUDE_THINKING_MODEL changes the model of every role;
 * CLAUDE_THINKING_MODEL_<ROLE> (e.g. CLAUDE_THINKING_MODEL_SCRIPT) changes one
 * role. There is no silent downgrade: on overload the SDK retries the same
 * model, then the order pauses with a clear message. Voices stay on Gemini TTS.
 */
export const THINKING_MODEL = process.env.CLAUDE_THINKING_MODEL?.trim() || "claude-haiku-5-5";

function specOf(id: string): ThinkingModelSpec {
  return (
    THINKING_MODELS[id] ?? {
      // An unknown model id from the environment: Sonnet prices, no fallback assumptions.
      ...THINKING_MODELS["claude-sonnet-5-5"],
      id,
      label: id,
      serverFallback: false,
    }
  );
}

/**
 * Roles pinned to a model whatever the studio model is. The fact desk stays
 * on Claude Haiku 5.5 (owner's decision, 2026-12-03): it reads search pages,
 * and a switch of every role to Sonnet should not make each check 20× dearer.
 */
const ROLE_MODELS: Record<string, string> = {
  factcheck: "claude-haiku-5-5",
  prompt_translate: "claude-haiku-5-5",
  // Owner's decision (2026-12-03): the prompts for pictures and the choice of takes are Haiku's.
  animation_director: "claude-haiku-5-5",
  take_judge: "claude-haiku-5-5",
  // One writer pass on Sonnet (owner, 2026-12-14).
  script: "claude-sonnet-5-5",
  hybrid_script: "claude-sonnet-5-5",
};

/** Model of one role: CLAUDE_THINKING_MODEL_<ROLE>, else its pinned model, else the studio model. */
export function modelForRole(role: string): ThinkingModelSpec {
  const key = `CLAUDE_THINKING_MODEL_${role.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
  return specOf(process.env[key]?.trim() || ROLE_MODELS[role] || THINKING_MODEL);
}

export const THINKING_MODEL_LABEL = specOf(THINKING_MODEL).label;

/** Prices of the studio model (for estimates). */
export const THINKING_PRICE_PER_M: ThinkingPrice = specOf(THINKING_MODEL).price;

/**
 * Effort of every role: low (owner, 2026-12-14: routine calls without deep
 * thinking; was high since 2026-12-02). CLAUDE_THINKING_EFFORT changes it for
 * every role, CLAUDE_THINKING_EFFORT_<ROLE> for one.
 */
export const DEFAULT_EFFORT: Effort = "low";
export function effortForRole(role: string): Effort {
  const key = `CLAUDE_THINKING_EFFORT_${role.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
  const v = (process.env[key] ?? process.env.CLAUDE_THINKING_EFFORT ?? DEFAULT_EFFORT).trim();
  return (["low", "medium", "high", "xhigh", "max"].includes(v) ? v : DEFAULT_EFFORT) as Effort;
}

/**
 * Factor for the cost estimates, which were measured on Sonnet 5.5 at mixed
 * efforts: the studio model's output price relative to Sonnet's, times 1.5
 * for high effort everywhere (more thinking tokens).
 */
export const THINKING_COST_FACTOR = (specOf(THINKING_MODEL).price.output / 10) * 1.5;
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

export function priceUsage(u: Omit<ThinkingUsage, "usd">, price: ThinkingPrice = THINKING_PRICE_PER_M): number {
  const usd =
    (u.inputTokens * price.input +
      u.outputTokens * price.output +
      u.cacheReadTokens * price.cacheRead +
      u.cacheWriteTokens * price.cacheWrite) /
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
  /**
   * A closed vocabulary. The model can only answer one of these; a free
   * string let «courtyard_morning» through, which the code then had to drop.
   */
  oneOf: (values: readonly string[]): JsonSchema => ({ type: "string", enum: [...values] }),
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

/**
 * Hard cap on Claude spending, like WAVESPEED_BUDGET_USD: with
 * STUDIO_CLAUDE_BUDGET_USD set, every request's price is added to
 * data/claude-ledger.json, and once the total reaches the cap no request is
 * sent (a "billing" error: the order stops and can be resumed after the cap
 * is raised). Without the variable nothing is recorded or capped.
 */
export function claudeBudgetUsd(): number | undefined {
  const v = Number(process.env.STUDIO_CLAUDE_BUDGET_USD);
  return Number.isFinite(v) && v > 0 ? v : undefined;
}
function claudeLedgerPath(): string {
  return path.join(studioDataDir(), "claude-ledger.json");
}
export function claudeSpentUsd(): number {
  try {
    return Number(JSON.parse(readFileSync(claudeLedgerPath(), "utf8")).totalUsd) || 0;
  } catch {
    return 0;
  }
}
function recordClaudeSpend(role: string, usd: number): void {
  if (claudeBudgetUsd() === undefined || !usd) return;
  let led: { totalUsd: number; calls: Array<{ at: string; role: string; usd: number }> } = { totalUsd: 0, calls: [] };
  try {
    led = JSON.parse(readFileSync(claudeLedgerPath(), "utf8"));
  } catch {
    // first record
  }
  led.totalUsd = Math.round((led.totalUsd + usd) * 1e6) / 1e6;
  led.calls.push({ at: new Date().toISOString(), role, usd });
  mkdirSync(path.dirname(claudeLedgerPath()), { recursive: true });
  writeFileSync(claudeLedgerPath(), JSON.stringify(led, null, 1));
}
/**
 * The cap holds with the next request included: its worst case (the whole
 * output allowance at the role's price) must fit. Checking only what was
 * already spent let one long request cross a $2.30 cap to $2.59.
 */
export function assertClaudeBudget(role: string, worstCaseUsd = 0): void {
  const cap = claudeBudgetUsd();
  if (cap === undefined) return;
  const spent = claudeSpentUsd();
  if (spent + worstCaseUsd > cap)
    throw new ThinkingUnavailableError(
      `Лимит расходов на Claude исчерпан: потрачено $${spent.toFixed(2)} из $${cap.toFixed(2)}, а шаг «${role}» может стоить до $${worstCaseUsd.toFixed(2)} (STUDIO_CLAUDE_BUDGET_USD). Шаг не запущен; поднимите лимит и продолжите заказ.`,
      "billing"
    );
}

/**
 * A large strict schema can be refused before any token is billed ("The
 * compiled grammar is too large"): the script schema grew past it between two
 * live runs and mocks never noticed. Each role then steps down, free, until
 * the request is accepted: 0 strict schema; 1 the same shape, closed lists
 * become plain strings with the allowed values in the description (the code
 * checks them anyway); 2 no grammar, the schema is given in the prompt. The
 * step that worked is remembered per schema for the rest of the process.
 */
export function isGrammarTooLarge(err: unknown): boolean {
  const msg = String((err as { message?: unknown })?.message ?? err);
  return /grammar is too large|schema is too (large|complex)|too many (strict )?tools|reduce the number of strict/i.test(msg);
}
export function relaxEnums(schema: JsonSchema): JsonSchema {
  if (Array.isArray(schema)) return schema.map((x) => relaxEnums(x as JsonSchema)) as unknown as JsonSchema;
  if (!schema || typeof schema !== "object") return schema;
  const out: JsonSchema = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "enum") continue;
    out[k] = v && typeof v === "object" ? relaxEnums(v as JsonSchema) : v;
  }
  if (Array.isArray(schema.enum)) out.description = `One of: ${(schema.enum as unknown[]).join(", ")}.`;
  return out;
}
const schemaStep = new WeakMap<object, number>();

/** Output ceiling of a retry after a cut-off answer (both studio models take 64K). */
export const THINKING_MAX_TOKENS_CEILING = 64000;

/**
 * One call; an answer cut off by the output limit (long thinking at high effort)
 * is asked again once with double the room, up to the ceiling, after the
 * budget check for that bigger worst case. The order does not stop on a cut-off
 * the studio can fix itself (live pilot 2026-12-13: the writer overran 32K).
 */
export async function runThinking(req: ThinkingRequest): Promise<ThinkingResult> {
  try {
    return await runThinkingOnce(req);
  } catch (err) {
    const used = Math.max(req.maxTokens ?? 16000, 32000);
    if (!(err instanceof ThinkingUnavailableError) || err.kind !== "truncated" || used >= THINKING_MAX_TOKENS_CEILING) throw err;
    console.warn(`[llm] ${req.role}: ответ обрезан на ${used} токенах — повтор с ${Math.min(used * 2, THINKING_MAX_TOKENS_CEILING)}`);
    return runThinkingOnce({ ...req, maxTokens: Math.min(used * 2, THINKING_MAX_TOKENS_CEILING) });
  }
}

async function runThinkingOnce(req: ThinkingRequest): Promise<ThinkingResult> {
  const client = getClient();
  {
    const s = modelForRole(req.role);
    // Whole output allowance plus the prompt at the full input price (about 3 characters a token).
    const promptTokens = ((req.sharedContext?.length ?? 0) + req.system.length + req.prompt.length) / 3 + (req.images?.length ?? 0) * 1600;
    assertClaudeBudget(req.role, (s.price.output * Math.max(req.maxTokens ?? 16000, 32000) + s.price.input * promptTokens) / 1_000_000);
  }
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
  const spec = modelForRole(req.role);
  // Effort is set per studio (high), not per call; req.effort is ignored.
  const outputConfig: Record<string, unknown> = { effort: effortForRole(req.role) };
  let step = req.schema ? schemaStep.get(req.schema) ?? 0 : 0;
  const applyStep = () => {
    if (!req.schema) return;
    if (step >= 2) {
      delete outputConfig.format;
      content[content.length - 1] = {
        type: "text",
        text: `${req.prompt}\n\nОтветь ОДНИМ объектом JSON без пояснений и без markdown, строго по этой схеме (все поля обязательны):\n${JSON.stringify(relaxEnums(req.schema))}`,
      };
    } else outputConfig.format = { type: "json_schema", schema: step === 1 ? relaxEnums(req.schema) : req.schema };
  };
  applyStep();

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
  let model = spec.id;
  let usedFallback = false;
  let usd = 0;

  // A web-search turn can pause; the paused content is sent back to continue it.
  for (let round = 0; round < 4; round++) {
    const params: Record<string, unknown> = {
      model: spec.id,
      // High effort thinks longer: never less than 32K, so a check is not cut off.
      max_tokens: Math.max(req.maxTokens ?? 16000, 32000),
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

    const sendOnce = async (): Promise<RawMessage> => {
      try {
        return await send(fallbacksEnabled && spec.serverFallback);
      } catch (err) {
        if (fallbacksEnabled && spec.serverFallback && isFallbackRejection(err)) {
          fallbacksEnabled = false;
          return await send(false);
        }
        throw err;
      }
    };
    let message: RawMessage;
    try {
      for (;;) {
        try {
          message = await sendOnce();
          break;
        } catch (err) {
          if (!req.schema || step >= 2 || !isGrammarTooLarge(err)) throw err;
          step += 1;
          schemaStep.set(req.schema, step);
          applyStep();
        }
      }
    } catch (err) {
      throw mapError(err, req.role);
    }

    model = message.model || model;
    // Price per request: a prompt above the long-prompt threshold is billed at the higher rate.
    const prompt = (message.usage.input_tokens ?? 0) + (message.usage.cache_read_input_tokens ?? 0) + (message.usage.cache_creation_input_tokens ?? 0);
    const price = spec.longPrompt && prompt > spec.longPrompt.threshold ? spec.longPrompt.price : spec.price;
    usd += priceUsage(
      {
        inputTokens: message.usage.input_tokens ?? 0,
        outputTokens: message.usage.output_tokens ?? 0,
        cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
        webSearches: message.usage.server_tool_use?.web_search_requests ?? 0,
      },
      price
    );
    recordClaudeSpend(req.role, priceUsage(
      {
        inputTokens: message.usage.input_tokens ?? 0,
        outputTokens: message.usage.output_tokens ?? 0,
        cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
        webSearches: message.usage.server_tool_use?.web_search_requests ?? 0,
      },
      price
    ));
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
        `${spec.label} отказался выполнять шаг «${req.role}». Переформулируйте тему или правку и попробуйте снова.`,
        "refusal"
      );
    }
    if (message.stop_reason === "max_tokens") {
      throw new ThinkingUnavailableError(
        `Ответ ${spec.label} на шаге «${req.role}» обрезан по длине. Нажмите «Продолжить» ещё раз; если повторится — сократите задание.`,
        "truncated"
      );
    }
    break;
  }

  return {
    text: textParts.join("").trim(),
    model,
    usedFallback,
    usage: { ...usage, usd: Math.round(usd * 1e6) / 1e6 },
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
    const t = res.text || "{}";
    // Without a grammar (see runThinking) the answer may come in a markdown fence.
    const body = t.trimStart().startsWith("{") ? t : t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1);
    return { ...res, data: JSON.parse(body) as T };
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
