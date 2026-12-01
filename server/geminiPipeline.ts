import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { STUDIO_CAST, getCharacterById } from "./cast.js";
import { inferSettingSheetForCast, resolveSpeakersForScene } from "./editorialRules.js";
import fs from "node:fs/promises";
import type {
  AuditReport,
  GroundingSource,
  KeyframeQaReport,
  SceneItem,
  SettingSheetId,
  SpeechType,
  VideoOrder,
} from "./types.js";

/**
 * One model for every thinking role: fact desk, writers' room, critic, owner
 * revisions, art-director keyframe check and auditor. Chosen by the owner on
 * 2026-12-01. Override with GEMINI_THINKING_MODEL.
 */
export const TEXT_MODEL = process.env.GEMINI_THINKING_MODEL?.trim() || "gemini-4-hydrogen";
/** Prices for the cost estimate (USD per 1M tokens; thinking billed as output). */
export const THINKING_PRICE_PER_M = {
  input: Number(process.env.GEMINI_PRICE_INPUT_PER_M) || 1.5,
  output: Number(process.env.GEMINI_PRICE_OUTPUT_PER_M) || 7.5,
};
export const TEXT_FALLBACK_MODEL = "gemini-3.1-flash-lite";
/** Tried before the lite model when the primary one is overloaded (503) or slow. */
export const TEXT_SECONDARY_MODEL = "gemini-3.8-flash";
const TTS_MODEL = "gemini-3.8-flash-lite-tts";
const TTS_FALLBACK_MODEL = "gemini-3.8-flash-tts";

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "Не задан серверный ключ GEMINI_API_KEY. Откройте Settings > Secrets и выберите или добавьте API-ключ."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function getTtsClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "Не задан серверный ключ GEMINI_API_KEY. Откройте Settings > Secrets и выберите или добавьте API-ключ."
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function extractSanitizedMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const redacted = raw.replace(/AIza[0-9A-Za-z\-_]{10,}/g, "[KEY]");
  try {
    const startIdx = redacted.indexOf("{");
    if (startIdx >= 0) {
      const parsed = JSON.parse(redacted.slice(startIdx)) as {
        error?: { message?: string; status?: string; code?: number };
      };
      if (parsed?.error?.message) {
        return parsed.error.message.replace(/\s+/g, " ").trim().slice(0, 320);
      }
    }
  } catch {
    // Fallback to plain text
  }
  return redacted.replace(/\s+/g, " ").trim().slice(0, 320);
}

function parseRetryDelayMs(raw: string): number | null {
  const secMatch =
    raw.match(/retry in\s+([\d.]+)s/i) ||
    raw.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (secMatch) {
    const secs = Number.parseFloat(secMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(25000, Math.ceil(secs * 1000) + 400);
    }
  }
  return null;
}

function normalizeApiError(error: unknown, contextLabel?: string): Error {
  const raw = error instanceof Error ? error.message : String(error);
  const detail = extractSanitizedMessage(error);
  const ctx = contextLabel ? ` [${contextLabel}]` : "";
  if (
    raw.includes("PERMISSION_DENIED") ||
    raw.includes("API_KEY_INVALID") ||
    raw.includes("403") ||
    raw.includes("API key not valid")
  ) {
    return new Error(`Ключ GEMINI_API_KEY отклонён (403/400)${ctx}: ${detail}`);
  }
  if (raw.includes("RESOURCE_EXHAUSTED") || raw.includes("429")) {
    return new Error(`Лимит Gemini API (429)${ctx}: ${detail}`);
  }
  return new Error(ctx ? `${ctx.trim()} ${detail}` : detail);
}

async function withRetry<T>(
  fn: () => Promise<T>,
  contextLabel: string,
  retries = 2
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isHardZeroQuota = msg.includes("limit: 0");
      const isTransient =
        !isHardZeroQuota &&
        (msg.includes("500") ||
          msg.includes("503") ||
          msg.includes("ECONNRESET") ||
          msg.includes("ETIMEDOUT") ||
          msg.includes("429"));
      if (!isTransient || attempt === retries) {
        throw normalizeApiError(err, contextLabel);
      }
      const hintedDelay = parseRetryDelayMs(msg);
      const waitMs = hintedDelay ?? 1200 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw normalizeApiError(lastError, contextLabel);
}

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`TIMEOUT (${ms}ms) [${label}]`)),
      ms
    );
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timer!);
  }
}

export interface GenerateTextOptions {
  /**
   * Thinking depth for the primary model. Script, critique and audit calls use
   * HIGH: the old pipeline wrote the whole episode with LOW thinking and an
   * 18-second timeout, so it often fell back to the weakest model silently.
   */
  thinkingLevel?: ThinkingLevel;
  timeoutMs?: number;
  fallbackTimeoutMs?: number;
  /** Allow dropping to weaker models (default: GEMINI_ALLOW_FALLBACK=1). */
  allowFallback?: boolean;
  /** Waits between retries of the same model on overload (ms). */
  retryBackoffMs?: number[];
}

export interface GenerateTextResult {
  response: Awaited<ReturnType<GoogleGenAI["models"]["generateContent"]>>;
  model: string;
  usedFallback: boolean;
}

export class GeminiUnavailableError extends Error {
  constructor(message: string, readonly kind: "quota" | "overload") {
    super(message);
    this.name = "GeminiUnavailableError";
  }
}

function isQuotaExhausted(msg: string): boolean {
  return /exceeded your current quota|limit: 0|billing details/i.test(msg);
}

function isTransientGemini(msg: string): boolean {
  return /429|503|500|TIMEOUT|high demand|UNAVAILABLE|RESOURCE_EXHAUSTED|ECONNRESET|ETIMEDOUT/i.test(msg);
}

/**
 * Strict by default: thinking roles never silently drop to a weaker model.
 * On overload it waits and retries the same model; on an exhausted quota it
 * stops with a clear message. GEMINI_ALLOW_FALLBACK=1 restores the old chain
 * (primary -> gemini-3.8-flash -> lite) for free-tier experiments.
 */
export async function generateText(
  params: Omit<Parameters<GoogleGenAI["models"]["generateContent"]>[0], "model">,
  contextLabel: string,
  options: GenerateTextOptions = {}
): Promise<GenerateTextResult> {
  const ai = getClient();
  const thinkingLevel = options.thinkingLevel ?? ThinkingLevel.LOW;
  const timeoutMs = options.timeoutMs ?? 18000;
  const allowFallback = options.allowFallback ?? process.env.GEMINI_ALLOW_FALLBACK === "1";
  const chain: Array<{ model: string; thinking: boolean; timeout: number }> = allowFallback
    ? [
        { model: TEXT_MODEL, thinking: true, timeout: timeoutMs },
        { model: TEXT_SECONDARY_MODEL, thinking: true, timeout: timeoutMs },
        { model: TEXT_FALLBACK_MODEL, thinking: false, timeout: options.fallbackTimeoutMs ?? Math.max(25000, timeoutMs) },
      ]
    : [{ model: TEXT_MODEL, thinking: true, timeout: timeoutMs }];
  const backoffMs = options.retryBackoffMs ?? [15000, 45000, 90000];

  let lastErr: unknown;
  for (let i = 0; i < chain.length; i++) {
    const step = chain[i];
    const attempts = allowFallback ? 1 : backoffMs.length + 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const response = await withTimeout(
          ai.models.generateContent({
            ...params,
            model: step.model,
            config: step.thinking
              ? { ...params.config, thinkingConfig: { thinkingLevel } }
              : params.config,
          }),
          step.timeout,
          `${contextLabel}:${step.model}`
        );
        return { response, model: step.model, usedFallback: i > 0 };
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (!isTransientGemini(msg)) throw normalizeApiError(err, `${contextLabel}:${step.model}`);
        if (isQuotaExhausted(msg)) break; // retrying an exhausted quota is pointless
        if (attempt < attempts - 1) {
          await new Promise((r) => setTimeout(r, backoffMs[attempt] ?? 60000));
        }
      }
    }
  }
  const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
  if (isQuotaExhausted(msg)) {
    throw new GeminiUnavailableError(
      `Квота ${TEXT_MODEL} исчерпана (бесплатный дневной лимит или нет средств на счёте AI Studio). Слабой моделью студия не пишет: пополните счёт в AI Studio → Billing и нажмите «Продолжить».`,
      "quota"
    );
  }
  throw new GeminiUnavailableError(
    `${TEXT_MODEL} сейчас перегружен или не отвечает (${contextLabel}). Слабой моделью студия не пишет: нажмите «Продолжить» через несколько минут.`,
    "overload"
  );
}

async function generateTextWithFallback(
  params: Omit<Parameters<GoogleGenAI["models"]["generateContent"]>[0], "model">,
  contextLabel: string,
  options: GenerateTextOptions = {}
) {
  return (await generateText(params, contextLabel, options)).response;
}

export function hasGeminiKey(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

async function fetchWikipediaContext(topic: string): Promise<{
  excerpts: string[];
  sources: GroundingSource[];
}> {
  const sources: GroundingSource[] = [];
  const excerpts: string[] = [];
  const checkedAt = new Date().toISOString().slice(0, 10);
  try {
    const query = encodeURIComponent(`${topic} Узбекистан`);
    const searchUrl = `https://ru.wikipedia.org/w/api.php?action=query&list=search&srsearch=${query}&srlimit=3&utf8=1&format=json`;
    const resp = await fetch(searchUrl, {
      headers: { "User-Agent": "SunnyStudioUZ/1.0 (editorial factcheck)" },
      signal: AbortSignal.timeout(4500),
    });
    if (!resp.ok) return { excerpts, sources };
    const data = (await resp.json()) as {
      query?: { search?: Array<{ title: string; snippet: string }> };
    };
    const hits = data.query?.search ?? [];
    for (const hit of hits.slice(0, 3)) {
      const cleanSnippet = hit.snippet
        .replace(/<[^>]+>/g, " ")
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, " ")
        .trim();
      const pageUrl = `https://ru.wikipedia.org/wiki/${encodeURIComponent(
        hit.title.replace(/ /g, "_")
      )}`;
      sources.push({
        title: `${hit.title} — Википедия`,
        uri: pageUrl,
        snippet: cleanSnippet,
        checkedAt,
      });
      if (cleanSnippet) {
        excerpts.push(`${hit.title}: ${cleanSnippet}`);
      }
    }
  } catch {
    // Outbound Wikipedia lookup is best-effort
  }
  return { excerpts, sources };
}

export interface FactCheckResult {
  facts: string[];
  sources: GroundingSource[];
  inputTokens: number;
  outputTokens: number;
  usedFallbackModel?: string;
}

/**
 * Splits the fact desk's answer into lines and tags anything that did not come
 * with a search source. Exported for tests.
 */
export function parseFactLines(rawText: string, grounded: boolean): string[] {
  return rawText
    .split(/\n+/)
    .map((line) => line.replace(/^[\s\-*•\d.)]+/, "").trim())
    .filter((line) => line.length > 12)
    .slice(0, 8)
    .map((line) => {
      if (/^(НАБЛЮДЕНИЕ|ЖИТЕЙСКАЯ СИТУАЦИЯ)/i.test(line)) return line;
      if (!grounded && !/^НЕ ПРОВЕРЕНО/i.test(line)) {
        return `НЕ ПРОВЕРЕНО: ${line.replace(/^ФАКТ:\s*/i, "")}`;
      }
      return line;
    });
}

export async function factCheckTopic(
  topic: string,
  theses: string,
  coreMessage?: string
): Promise<FactCheckResult> {
  const ai = getClient();
  const wiki = await fetchWikipediaContext(topic);
  const checkedAt = new Date().toISOString().slice(0, 10);

  const prompt = [
    `Тема выпуска для канала «В Узбекистане всё солнечно»: ${topic}`,
    coreMessage ? `Мысль, ради которой делается выпуск: ${coreMessage}` : "",
    theses ? `Тезисы и факты владельца: ${theses}` : "",
    wiki.excerpts.length > 0
      ? `Дополнительная справка из Википедии (проверено ${checkedAt}, вторичный источник):\n${wiki.excerpts.map((e) => `- ${e}`).join("\n")}`
      : "",
    [
      "Составь до 6 строк, по одной на строку, без маркдауна.",
      "Строка «ФАКТ: …» — только то, что подтверждают найденные источники (точные условия, сроки, для кого, с какой даты). Если владелец назвал госинициативу или льготу, обязательно уточни: что изменилось, для кого, на каких условиях, с какой даты.",
      "Строка «НАБЛЮДЕНИЕ: …» — житейская ситуация, которой не нужен источник.",
      "Не придумывай цифры и даты. Если источник не найден, не пиши строку как факт.",
    ].join(" "),
  ]
    .filter(Boolean)
    .join("\n\n");

  const systemInstruction =
    "Ты фактчекер редакции «В Узбекистане всё солнечно». Достоверность важнее красоты: зритель должен доверять каналу годами. Разделяй проверенный факт и житейское наблюдение.";

  let response;
  let usedFallbackModel: string | undefined;
  let grounded = false;
  const searchSources: GroundingSource[] = [];

  // Search grounding goes first. The previous version skipped Google Search
  // whenever Wikipedia returned any hit, so "facts" came from model memory.
  try {
    response = await withRetry(
      () =>
        withTimeout(
          ai.models.generateContent({
            model: TEXT_MODEL,
            contents: prompt,
            config: {
              systemInstruction: `${systemInstruction} Используй Google Search для проверки каждого факта.`,
              tools: [{ googleSearch: {} }],
              thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
            },
          }),
          60000,
          `${TEXT_MODEL}+googleSearch`
        ),
      `${TEXT_MODEL}+googleSearch`,
      1
    );
    const chunks =
      response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    for (const chunk of chunks) {
      if (chunk.web?.uri) {
        searchSources.push({
          title: chunk.web.title?.trim() || chunk.web.uri,
          uri: chunk.web.uri,
          checkedAt,
        });
      }
    }
    grounded = searchSources.length > 0;
  } catch {
    response = await generateTextWithFallback(
      {
        contents: prompt,
        config: { systemInstruction },
      },
      "factcheck",
      { timeoutMs: 60000 }
    );
    usedFallbackModel = undefined;
  }

  const rawText = (response.text ?? "").trim();
  const facts = parseFactLines(rawText, grounded);

  const combinedSources = [...searchSources, ...wiki.sources];
  const seenUris = new Set<string>();
  const sources: GroundingSource[] = [];
  for (const s of combinedSources) {
    if (!seenUris.has(s.uri)) {
      seenUris.add(s.uri);
      sources.push(s);
    }
  }

  return {
    facts:
      facts.length > 0
        ? facts
        : [`НАБЛЮДЕНИЕ: проверенных фактов по теме «${topic}» не найдено; сценарий строится как игровая сцена без фактических утверждений.`],
    sources,
    inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: (response.usageMetadata?.candidatesTokenCount ?? 0) + (response.usageMetadata?.thoughtsTokenCount ?? 0),
    usedFallbackModel,
  };
}

const ALLOWED_SETTING_SHEETS = new Set<SettingSheetId>([
  "courtyard",
  "bazaar",
  "study",
  "work",
  "family",
  "leads",
]);

export function normalizeSettingSheet(
  raw: string | undefined,
  castIds: string[],
  topic: string
): SettingSheetId {
  const cleaned = (raw ?? "").trim().toLowerCase() as SettingSheetId;
  if (ALLOWED_SETTING_SHEETS.has(cleaned)) {
    return cleaned;
  }
  return inferSettingSheetForCast(castIds, topic);
}

export function normalizeSpeechType(raw: string | undefined): SpeechType {
  if (raw === "narration" || raw === "off_screen" || raw === "on_screen") {
    return raw;
  }
  return "on_screen";
}

export interface PartialEditResult {
  summary: string;
  changedScenes: number[];
  titleRu: string;
  titleUz: string;
  scenes: SceneItem[];
  inputTokens: number;
  outputTokens: number;
}

export async function applyPartialEdit(
  order: VideoOrder,
  instruction: string
): Promise<PartialEditResult> {
  const castSummary = STUDIO_CAST.map(
    (c) => `id="${c.id}": ${c.nameRu} (${c.nameUz}, ${c.occupation})`
  ).join("; ");

  const currentScenesJson = JSON.stringify(
    order.scenes.map((s) => ({
      index: s.index,
      characterId: s.characterId,
      visibleIds: s.visibleIds,
      speechType: s.speechType,
      settingSheet: s.settingSheet,
      sceneTitleRu: s.sceneTitleRu,
      sceneTitleUz: s.sceneTitleUz,
      visualDirection: s.visualDirection,
      action: s.action,
      emotionBefore: s.emotionBefore,
      emotionAfter: s.emotionAfter,
      soundEvent: s.soundEvent,
      ruNarration: s.ruNarration,
      uzNarration: s.uzNarration,
      ruSubtitle: s.ruSubtitle,
      uzSubtitle: s.uzSubtitle,
      targetSeconds: s.targetSeconds,
    })),
    null,
    2
  );

  const prompt = `
Владелец попросил точечную правку к готовому выпуску.
ВАЖНО: Измени ТОЛЬКО затронутые поля и ТОЛЬКО затронутые сцены!
- Если владелец просит поправить только узбекские субтитры (uzSubtitle), НЕ меняй ruNarration, uzNarration, ruSubtitle, characterId, settingSheet, titleRu и остальные поля.
- Если владелец просит поправить только одну сцену или одного героя, оставь все остальные сцены и поля символ-в-символ без изменений.

Заголовок RU: ${order.titleRu}
Заголовок UZ: ${order.titleUz}
Доступные 14 героев (используй точные ID): ${castSummary}
Листы локаций (settingSheet): courtyard, bazaar, study, work, family, leads
Проверенные факты:
${order.verifiedFacts.map((f, i) => `${i + 1}. ${f}`).join("\n")}

Текущие сцены:
${currentScenesJson}

Инструкция владельца:
"${instruction}"

Верни обновлённый массив сцен, краткое резюме правки (summary) и список 0-based индексов изменённых сцен (changedScenes).
`;

  const response = await generateTextWithFallback(
    {
      contents: prompt,
      config: {
        systemInstruction:
          "Ты редактор студии «В Узбекистане всё солнечно». Выполняй точечные правки предельно бережно: никогда не переписывай незатронутый язык, незатронутую озвучку или незатронутые сцены.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            changedScenes: {
              type: Type.ARRAY,
              items: { type: Type.INTEGER },
            },
            titleRu: { type: Type.STRING },
            titleUz: { type: Type.STRING },
            scenes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  index: { type: Type.INTEGER },
                  characterId: { type: Type.STRING },
                  visibleIds: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  speechType: { type: Type.STRING },
                  settingSheet: { type: Type.STRING },
                  sceneTitleRu: { type: Type.STRING },
                  sceneTitleUz: { type: Type.STRING },
                  visualDirection: { type: Type.STRING },
                  action: { type: Type.STRING },
                  emotionBefore: { type: Type.STRING },
                  emotionAfter: { type: Type.STRING },
                  soundEvent: { type: Type.STRING },
                  ruNarration: { type: Type.STRING },
                  uzNarration: { type: Type.STRING },
                  ruSubtitle: { type: Type.STRING },
                  uzSubtitle: { type: Type.STRING },
                  targetSeconds: { type: Type.NUMBER },
                },
                required: [
                  "index",
                  "characterId",
                  "sceneTitleRu",
                  "sceneTitleUz",
                  "visualDirection",
                  "ruNarration",
                  "uzNarration",
                  "ruSubtitle",
                  "uzSubtitle",
                  "targetSeconds",
                ],
              },
            },
          },
          required: ["summary", "changedScenes", "titleRu", "titleUz", "scenes"],
        },
      },
    },
    "edit"
  );

  const parsed = JSON.parse((response.text ?? "{}").trim()) as {
    summary?: string;
    changedScenes?: number[];
    titleRu?: string;
    titleUz?: string;
    scenes?: Array<{
      index: number;
      characterId: string;
      visibleIds?: string[];
      speechType?: string;
      settingSheet?: string;
      sceneTitleRu: string;
      sceneTitleUz: string;
      visualDirection: string;
      action?: string;
      emotionBefore?: string;
      emotionAfter?: string;
      soundEvent?: string;
      ruNarration: string;
      uzNarration: string;
      ruSubtitle: string;
      uzSubtitle: string;
      targetSeconds: number;
    }>;
  };

  const scenes: SceneItem[] = (parsed.scenes ?? order.scenes).map((s, idx) => {
    const prev = order.scenes[idx];
    const hero = getCharacterById(s.characterId);
    const speechType = normalizeSpeechType(s.speechType ?? prev?.speechType);
    const { speakerRuId, speakerUzId } = resolveSpeakersForScene({
      characterId: hero.id,
      speechType,
    });
    const visibleIds = Array.from(
      new Set(
        (s.visibleIds && s.visibleIds.length > 0
          ? s.visibleIds
          : prev?.visibleIds ?? [hero.id]
        ).map((id) => getCharacterById(id).id)
      )
    );
    const settingSheet = normalizeSettingSheet(
      s.settingSheet ?? prev?.settingSheet,
      [hero.id, ...visibleIds],
      order.topic
    );

    return {
      index: idx,
      characterId: hero.id,
      characterNameRu: hero.nameRu,
      characterNameUz: hero.nameUz,
      visibleIds,
      speakerRuId,
      speakerUzId,
      speechType,
      settingSheet,
      sceneTitleRu: s.sceneTitleRu,
      sceneTitleUz: s.sceneTitleUz,
      visualDirection: s.visualDirection,
      action: s.action || prev?.action || s.visualDirection,
      emotionBefore: s.emotionBefore || prev?.emotionBefore || "интерес",
      emotionAfter: s.emotionAfter || prev?.emotionAfter || "ясность",
      soundEvent: s.soundEvent || prev?.soundEvent || "тишина",
      ruNarration: s.ruNarration.trim(),
      uzNarration: s.uzNarration.trim(),
      ruSubtitle: s.ruSubtitle.trim(),
      uzSubtitle: s.uzSubtitle.trim(),
      targetSeconds: Math.max(2, Math.min(14, Math.round(s.targetSeconds || 8))),
      actualRuSeconds: prev?.actualRuSeconds,
      actualUzSeconds: prev?.actualUzSeconds,
      shotPlan: prev?.shotPlan,
      visualMode: prev?.visualMode,
      visualAssets: prev?.visualAssets,
    };
  });

  const changedScenes =
    parsed.changedScenes && parsed.changedScenes.length > 0
      ? parsed.changedScenes.filter((n) => n >= 0 && n < scenes.length)
      : scenes.map((s) => s.index);

  return {
    summary: parsed.summary || `Применена правка: ${instruction}`,
    changedScenes,
    titleRu: parsed.titleRu || order.titleRu,
    titleUz: parsed.titleUz || order.titleUz,
    scenes,
    inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: (response.usageMetadata?.candidatesTokenCount ?? 0) + (response.usageMetadata?.thoughtsTokenCount ?? 0),
  };
}

export async function synthesizeSceneSpeech(
  text: string,
  speakerCharacterId: string,
  language: "ru" | "uz"
): Promise<Buffer> {
  const ai = getTtsClient();
  const hero = getCharacterById(speakerCharacterId);
  const style = language === "ru" ? hero.speechStyleRu : hero.speechStyleUz;
  const promptText =
    language === "uz"
      ? `Read naturally in clear modern Uzbek: ${text}`
      : text;

  const callTts = (model: string) =>
    withRetry(
      () =>
        withTimeout(
          ai.models.generateContent({
            model,
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: promptText,
                    speechMetadata: {
                      style,
                    },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: hero.voiceName },
                },
              },
            },
          }),
          25000,
          `tts:${model}:${language}:${hero.id}`
        ),
      `tts:${model}:${language}:${hero.id}`,
      1
    );

  let response;
  try {
    response = await callTts(TTS_MODEL);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.includes("429") ||
      msg.includes("503") ||
      msg.includes("TIMEOUT") ||
      msg.includes("high demand")
    ) {
      response = await callTts(TTS_FALLBACK_MODEL);
    } else {
      throw err;
    }
  }

  const base64Audio =
    response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error(
      `Модель озвучки (${TTS_MODEL}) не вернула аудиопоток для сцены (${language.toUpperCase()}, ${hero.id}).`
    );
  }

  return Buffer.from(base64Audio, "base64");
}

async function imagePart(filePath: string) {
  const bytes = await fs.readFile(filePath);
  const mimeType = filePath.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
  return { inlineData: { data: bytes.toString("base64"), mimeType } };
}

/**
 * Independent final check. The previous auditor received only the script text
 * and file sizes, never a frame, and defaulted to passed=true; it approved a
 * slideshow of portrait cards in which the plot's key prop never appeared.
 * Now it receives real frames from the RU export (one per shot) and must retell
 * what it sees before judging whether the core message lands.
 */
export async function auditEpisode(
  order: VideoOrder,
  ruDurationSec: number,
  uzDurationSec: number,
  ruSizeBytes: number,
  uzSizeBytes: number,
  videoDims = "1080×1920",
  framePaths: string[] = []
): Promise<{
  report: AuditReport;
  inputTokens: number;
  outputTokens: number;
}> {
  const scriptDigest = order.scenes
    .map(
      (s, i) =>
        `Кадр ${i + 1} [${s.characterId} ${s.characterNameRu} · ${s.speechType}]:\nДолжно быть видно: ${s.action}\nRU (${s.speakerRuId}): ${s.ruNarration || "— без слов —"}\nUZ (${s.speakerUzId}): ${s.uzNarration || "— so‘zsiz —"}`
    )
    .join("\n\n");

  const prompt = `
Проверь готовый выпуск «В Узбекистане всё солнечно» перед выдачей владельцу.
${order.coreMessage ? `Мысль выпуска (зритель должен прийти к ней сам): ${order.coreMessage}` : `Тема: ${order.topic}`}

Факты:
${order.verifiedFacts.map((f, i) => `${i + 1}. ${f}`).join("\n")}

План и реплики:
${scriptDigest}

Технические параметры:
- RU MP4: ${videoDims}, ${ruDurationSec.toFixed(1)} сек, ${Math.round(ruSizeBytes / 1024)} КБ
- UZ MP4: ${videoDims}, ${uzDurationSec.toFixed(1)} сек, ${Math.round(uzSizeBytes / 1024)} КБ

${framePaths.length > 0 ? `Ниже ${framePaths.length} кадров из реального RU-экспорта: по два на каждый план (середина и последний момент), по порядку.` : "Кадры экспорта недоступны: визуальную часть оценить нельзя, поставь passed=false."}

Оцени:
1. retelling: перескажи 2–3 предложениями, что зритель видит на кадрах, не опираясь на план.
2. shotNotes: для каждого кадра — видно ли запланированное действие, есть ли лишние или пропавшие персонажи, ключевой предмет. Формат «Кадр N: …».
3. messageLanded: поймёт ли зритель мысль выпуска из увиденного и услышанного без финальной морали.
4. factAlignmentNote: соответствуют ли утверждения фактам; строки «НЕ ПРОВЕРЕНО» не должны звучать как факт.
5. uzbekNaturalnessNote: естественность узбекских реплик; если не уверен — так и напиши, это проверит носитель.
6. warnings: конкретные дефекты с номером кадра и языком; отдельно отметь, если выпуск звучит как нотация, сюсюкает или держится на плоской шутке — для зрителя 17–25 лет это провал.
7. passed: true только если действие видно в кадрах, лишних персонажей нет и мысль понятна.
`;

  const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [
    { text: prompt },
  ];
  for (const fp of framePaths.slice(0, 24)) {
    try {
      parts.push(await imagePart(fp));
    } catch {
      // skip unreadable frame
    }
  }
  const framesChecked = parts.length - 1;

  const response = await generateTextWithFallback(
    {
      contents: [{ role: "user", parts }],
      config: {
        systemInstruction:
          "Ты выпускающий редактор ОТК и одновременно первый зритель. Ты строг: лучше вернуть выпуск на доработку, чем выдать слайд-шоу. Различай факт и художественную сцену.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            retelling: { type: Type.STRING },
            shotNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
            messageLanded: { type: Type.BOOLEAN },
            passed: { type: Type.BOOLEAN },
            factAlignmentNote: { type: Type.STRING },
            uzbekNaturalnessNote: { type: Type.STRING },
            warnings: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: [
            "retelling",
            "shotNotes",
            "messageLanded",
            "passed",
            "factAlignmentNote",
            "uzbekNaturalnessNote",
            "warnings",
          ],
        },
      },
    },
    "audit",
    { thinkingLevel: ThinkingLevel.HIGH, timeoutMs: 120000 }
  );

  const parsed = JSON.parse((response.text ?? "{}").trim()) as {
    retelling?: string;
    shotNotes?: string[];
    messageLanded?: boolean;
    passed?: boolean;
    factAlignmentNote?: string;
    uzbekNaturalnessNote?: string;
    warnings?: string[];
  };

  const warnings = [...(parsed.warnings ?? [])];
  if (framesChecked === 0) {
    warnings.unshift("Аудитор не видел ни одного кадра экспорта: визуальная проверка не выполнялась.");
  }

  return {
    report: {
      passed:
        parsed.passed === true &&
        parsed.messageLanded !== false &&
        framesChecked > 0 &&
        ruSizeBytes > 10000 &&
        uzSizeBytes > 10000,
      checkedAt: new Date().toISOString(),
      factAlignmentNote: parsed.factAlignmentNote || "Аудитор не вернул оценку фактов.",
      uzbekNaturalnessNote:
        parsed.uzbekNaturalnessNote || "Аудитор не вернул оценку узбекского текста.",
      technicalCheckRu: `${videoDims} MP4 · ${ruDurationSec.toFixed(1)} с · ${Math.round(ruSizeBytes / 1024)} КБ`,
      technicalCheckUz: `${videoDims} MP4 · ${uzDurationSec.toFixed(1)} с · ${Math.round(uzSizeBytes / 1024)} КБ`,
      warnings,
      retelling: parsed.retelling,
      messageLanded: parsed.messageLanded,
      framesChecked,
      shotNotes: parsed.shotNotes ?? [],
    },
    inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: (response.usageMetadata?.candidatesTokenCount ?? 0) + (response.usageMetadata?.thoughtsTokenCount ?? 0),
  };
}

/**
 * Checks a generated start frame against the shot plan before any money is
 * spent on motion: right people only, recognisable faces/outfits, the prop and
 * start pose readable. Returns undefined when no Gemini key is configured.
 */
export async function inspectKeyframe(params: {
  keyframePath: string;
  referencePaths: Array<{ path: string; characterId: string }>;
  scene: SceneItem;
  /** Which frame of the shot this is. The end frame is judged against the end state. */
  which?: "start" | "end";
}): Promise<KeyframeQaReport | undefined> {
  if (!hasGeminiKey()) return undefined;
  const { scene } = params;
  const plan = scene.shotPlan;
  const expected = Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])]));
  const names = expected.map((id) => `${id} (${getCharacterById(id).nameRu})`).join(", ");

  const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [
    {
      text: [
        params.which === "end"
          ? "Первое изображение — сгенерированный КОНЕЧНЫЙ кадр плана (момент после действия). Следующие — эталонные портреты героев."
          : "Первое изображение — сгенерированный НАЧАЛЬНЫЙ кадр плана (момент до действия). Следующие — эталонные портреты героев.",
        `В кадре должны быть ровно эти герои: ${names}. Больше никого.`,
        `Действие плана: ${plan?.observableAction ?? scene.action}.`,
        params.which === "end"
          ? [
              plan?.motionBeats?.length ? `Финальная поза: ${plan.motionBeats[plan.motionBeats.length - 1]}.` : "",
              plan ? `Состояние предмета в конце (именно его и нужно проверить): ${plan.propEndState}.` : "",
            ].join("\n")
          : [
              plan?.motionBeats?.length ? `Стартовая поза: ${plan.motionBeats[0]}.` : "",
              plan ? `Состояние предмета в начале: ${plan.propStartState}.` : "",
            ].join("\n"),
        plan?.handsAndProps ? `Постановка рук и реквизита: ${plan.handsAndProps}` : "",
        "Проверь: лишние люди; узнаваемость лица, причёски и костюма по эталону; читается ли предмет и стартовая поза, чтобы аниматор мог показать действие.",
      ]
        .filter(Boolean)
        .join("\n"),
    },
    await imagePart(params.keyframePath),
  ];
  for (const ref of params.referencePaths.slice(0, 2)) {
    try {
      parts.push(await imagePart(ref.path));
    } catch {
      // ignore missing reference
    }
  }

  const { response, model } = await generateText(
    {
      contents: [{ role: "user", parts }],
      config: {
        systemInstruction:
          "Ты арт-директор анимационной студии. Отвечай строго: если в кадре лишний человек или не тот предмет, кадр не проходит.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            passed: { type: Type.BOOLEAN },
            extraPeople: { type: Type.BOOLEAN },
            identityOk: { type: Type.BOOLEAN },
            actionReadable: { type: Type.BOOLEAN },
            notes: { type: Type.STRING },
          },
          required: ["passed", "extraPeople", "identityOk", "actionReadable", "notes"],
        },
      },
    },
    "keyframe_qa",
    { thinkingLevel: ThinkingLevel.MEDIUM, timeoutMs: 90000, fallbackTimeoutMs: 90000 }
  );
  const parsed = JSON.parse((response.text ?? "{}").trim()) as Partial<KeyframeQaReport>;
  return {
    passed:
      parsed.passed === true &&
      parsed.extraPeople !== true &&
      parsed.identityOk !== false &&
      parsed.actionReadable !== false,
    extraPeople: parsed.extraPeople === true,
    identityOk: parsed.identityOk !== false,
    actionReadable: parsed.actionReadable !== false,
    notes: parsed.notes ?? "",
    model,
    checkedAt: new Date().toISOString(),
  };
}

export async function probeGeminiModels(): Promise<
  Array<{ name: string; ok: boolean; detail: string }>
> {
  const ai = getClient();
  const aiBeta = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY?.trim(),
    apiVersion: "v1beta",
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });

  const checks: Array<{
    name: string;
    run: () => Promise<string>;
  }> = [
    {
      name: "gemini-4-hydrogen (plain)",
      run: async () => {
        const r = await ai.models.generateContent({
          model: TEXT_MODEL,
          contents: "Ответь одним словом: Ташкент",
        });
        return r.text?.trim() || "ok";
      },
    },
    {
      name: "gemini-3.1-flash-lite (plain)",
      run: async () => {
        const r = await ai.models.generateContent({
          model: "gemini-3.1-flash-lite",
          contents: "Ответь одним словом: Самарканд",
        });
        return r.text?.trim() || "ok";
      },
    },
    {
      name: "gemini-3.8-flash-lite-tts (v1beta)",
      run: async () => {
        const r = await aiBeta.models.generateContent({
          model: TTS_MODEL,
          contents: [{ role: "user", parts: [{ text: "Салом!" }] }],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: "Puck" } },
            },
          },
        });
        const b64 = r.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        return b64 ? `WAV ${b64.length} b64 chars` : "no audio";
      },
    },
  ];

  const results: Array<{ name: string; ok: boolean; detail: string }> = [];
  for (const check of checks) {
    try {
      const detail = await check.run();
      results.push({ name: check.name, ok: true, detail: detail.slice(0, 100) });
    } catch (err) {
      results.push({
        name: check.name,
        ok: false,
        detail: extractSanitizedMessage(err),
      });
    }
  }
  return results;
}
