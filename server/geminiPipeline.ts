import { factCheckOn } from "./factMode.js";
import { aiJudgesOn } from "./studioMode.js";
import { GoogleGenAI } from "@google/genai";
import { STUDIO_CAST, buildWriterCastCatalog, getCharacterById, getCharacterImageDiskPath } from "./cast.js";
import { uzbekForSpeech } from "./uzbekScript.js";
import { azureVoiceFor, buildSsml, synthesizeAzure, synthesizeAzureWithWords, ttsProvider } from "./azureTts.js";
import { boundariesToWords, type WordTime } from "./wordTiming.js";
import { getEpisodeExtra } from "./cast.js";
import { LIVE_SPEECH_RULES } from "./tone.js";
import { soundMediumRu } from "./look.js";
import { AUDIENCE_LABELS, inferSettingSheetForCast, resolveSpeakersForScene } from "./editorialRules.js";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { carriedInfant } from "./visualStyle.js";
import {
  THINKING_MODEL,
  THINKING_MODEL_LABEL,
  ThinkingUnavailableError,
  ZERO_USAGE,
  hasThinkingKey,
  js,
  runThinking,
  runThinkingJson,
  type ThinkingUsage,
} from "./llm.js";
import type {
  AuditReport,
  ClipQaReport,
  SceneMap,
  StoryboardReport,
  GroundingSource,
  KeyframeQaReport,
  SceneItem,
  SettingSheetId,
  SpeechType,
  VideoOrder,
} from "./types.js";

/**
 * Gemini now only voices the episodes (TTS). Every thinking role — fact desk,
 * writers' room, critic, editors, keyframe check, auditor — runs on Claude
 * (see llm.ts).
 */
const execFileAsync = promisify(execFile);

const TTS_MODEL = "gemini-3.8-flash-lite-tts";
const TTS_FALLBACK_MODEL = "gemini-3.8-flash-tts";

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
  usage: ThinkingUsage;
  model: string;
  /** True when web search was unavailable and every fact line is marked НЕ ПРОВЕРЕНО. */
  searchUnavailable?: boolean;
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

/** "https://www.Lex.uz/docs/123/?x=1#a" -> "lex.uz/docs/123". */
export function normalizeSourceUrl(url: string): string {
  return url
    .trim()
    .replace(/[)\].,;»"']+$/, "")
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

/**
 * Per-line grounding. The current Claude web search filters results with its
 * own code and answers without inline citations, so every «ФАКТ» line must
 * end with «ИСТОЧНИК: <URL>», and it stays a fact only if that URL really was
 * among the pages the search returned (or the answer cited). Otherwise the
 * line becomes «НЕ ПРОВЕРЕНО». Exported for tests.
 */
export function groundFactLines(
  rawText: string,
  found: GroundingSource[]
): { facts: string[]; sources: GroundingSource[] } {
  const byUrl = new Map(found.map((s) => [normalizeSourceUrl(s.uri), s]));
  const used = new Map<string, GroundingSource>();
  const facts = rawText
    .split(/\n+/)
    .map((line) => line.replace(/^[\s\-*•\d.)]+/, "").trim())
    .filter((line) => line.length > 12)
    .slice(0, 8)
    .map((line) => {
      const at = line.search(/[—–-]*\s*\(?\s*ИСТОЧНИК:/i);
      const text = (at >= 0 ? line.slice(0, at) : line).replace(/[\s—–(-]+$/, "").trim();
      if (/^(НАБЛЮДЕНИЕ|ЖИТЕЙСКАЯ СИТУАЦИЯ|НЕ ПРОВЕРЕНО)/i.test(text)) return text;
      const urls = at >= 0 ? line.slice(at).match(/https?:\/\/[^\s)]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[^\s)]*/gi) ?? [] : [];
      const source = urls.map((u) => byUrl.get(normalizeSourceUrl(u))).find(Boolean);
      if (/^ФАКТ/i.test(text) && source) {
        used.set(source.uri, source);
        return text;
      }
      return `НЕ ПРОВЕРЕНО: ${text.replace(/^ФАКТ:\s*/i, "")}`;
    });
  return { facts, sources: Array.from(used.values()) };
}

/** Grounding data of a Gemini answer with Google Search (subset of the SDK type). */
export interface GoogleGrounding {
  webSearchQueries?: string[];
  groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
  groundingSupports?: Array<{ segment?: { text?: string }; groundingChunkIndices?: number[] }>;
}

/**
 * A «ФАКТ» line of a Gemini answer counts only when Google marked that very
 * text as supported by pages it found (groundingSupports); the model's own
 * «ИСТОЧНИК» words are dropped. Anything else becomes «НЕ ПРОВЕРЕНО».
 */
export function groundGeminiFactLines(
  rawText: string,
  grounding: GoogleGrounding | undefined,
  checkedAt: string
): { facts: string[]; sources: GroundingSource[] } {
  const chunks = grounding?.groundingChunks ?? [];
  const supports = (grounding?.groundingSupports ?? [])
    .map((sp) => ({ text: (sp.segment?.text ?? "").replace(/\s+/g, " ").trim(), idx: sp.groundingChunkIndices ?? [] }))
    .filter((sp) => sp.text.length >= 8 && sp.idx.length > 0);
  const used = new Map<string, GroundingSource>();
  const facts = rawText
    .split(/\n+/)
    .map((line) => line.replace(/^[\s\-*•\d.)]+/, "").replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 12)
    .slice(0, 8)
    .map((line) => {
      const at = line.search(/[—–-]*\s*\(?\s*ИСТОЧНИК:/i);
      const text = (at >= 0 ? line.slice(0, at) : line).replace(/[\s—–(-]+$/, "").trim();
      if (/^(НАБЛЮДЕНИЕ|ЖИТЕЙСКАЯ СИТУАЦИЯ|НЕ ПРОВЕРЕНО)/i.test(text)) return text;
      const body = text.replace(/^ФАКТ:\s*/i, "");
      const hits = supports.filter((sp) => line.includes(sp.text) || sp.text.includes(body) || line.includes(sp.text.slice(0, 60)));
      const found = hits
        .flatMap((sp) => sp.idx)
        .map((k) => chunks[k]?.web)
        .filter((w): w is { uri: string; title?: string } => Boolean(w?.uri));
      if (/^ФАКТ/i.test(text) && found.length > 0) {
        for (const w of found) used.set(w.uri, { title: w.title?.trim() || w.uri, uri: w.uri, checkedAt });
        return text;
      }
      return `НЕ ПРОВЕРЕНО: ${body}`;
    });
  return { facts, sources: Array.from(used.values()) };
}

/** What the listener heard in a finished track. */
export interface ListeningReport {
  /** Speech, whisper, murmur, singing or laughter anywhere in the track. */
  voices: boolean;
  /** Sounds that do not belong at that moment (a whistle where a cup is set down). */
  wrongSounds: Array<{ atSec: number; heard: string; expected: string }>;
  notes: string;
  model: string;
}

type TrackListener = (audioPath: string, prompt: string) => Promise<{ text: string; model: string }>;

/** Gemini hears audio; plain generation is free within the key's allowance. */
const defaultTrackListener: TrackListener = async (audioPath, prompt) => {
  const ai = getTtsClient();
  // 16 kHz mono MP3: a minute is under half a megabyte, inline is enough.
  const small = `${audioPath}.listen.mp3`;
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-i", audioPath, "-ac", "1", "-ar", "16000", "-b:a", "48k", small]);
  const data = (await fs.readFile(small)).toString("base64");
  await fs.unlink(small).catch(() => undefined);
  let lastError: unknown;
  for (const model of [process.env.GEMINI_LISTEN_MODEL?.trim() || FACT_GEMINI_MODELS[0], ...FACT_GEMINI_MODELS.slice(1)]) {
    try {
      const res = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts: [{ inlineData: { mimeType: "audio/mp3", data } }, { text: prompt }] }],
        config: { responseMimeType: "application/json" },
      });
      return { text: (res.text ?? "").trim(), model };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? new Error(extractSanitizedMessage(lastError)) : new Error("Gemini не прослушал дорожку");
};
let trackListener: TrackListener = defaultTrackListener;

/** Tests only: replace the listening call (undefined restores the real one). */
export function setTrackListenerForTests(fn: TrackListener | undefined): void {
  trackListener = fn ?? defaultTrackListener;
}

/**
 * Listens to a finished effects or music track before it reaches the mix:
 * voices that survived the separation, a whistle where a cup is set down,
 * singing in the background music. Undefined when there is no Gemini key or
 * the check failed (the track is then used as before).
 */
export async function listenToTrack(params: {
  audioPath: string;
  kind: "effects" | "music";
  /** Effects: what must sound and when (seconds on the episode timeline). */
  expected?: Array<{ atSec: number; what: string }>;
  /** Music: the mood it should have. */
  moodRu?: string;
}): Promise<ListeningReport | undefined> {
  if (!process.env.GEMINI_API_KEY?.trim() || process.env.SOUND_LISTEN === "off") return undefined;
  const prompt =
    params.kind === "effects"
      ? [
          `Это шумовая дорожка ${soundMediumRu()} (без голосов и без музыки). Послушай её целиком.`,
          params.expected?.length
            ? `Что должно звучать и когда (секунды от начала):\n${params.expected.map((e) => `- ${e.atSec.toFixed(1)} с: ${e.what}`).join("\n")}`
            : "",
          "Ответь JSON: voices — true, если слышна человеческая речь, шёпот, бормотание, пение или смех (хоть на секунду); wrongSounds — список {atSec, heard, expected} для звуков, которые явно не подходят моменту: свист, писк, электронный тон, музыкальная нота, скрежет вместо стука посуды, шагов, ткани; звук громкий не к месту. Мелкие различия тембра не считай. notes — одна фраза по-русски.",
        ]
          .filter(Boolean)
          .join("\n\n")
      : `Это фоновая музыка для мультфильма${params.moodRu ? ` (настроение: ${params.moodRu})` : ""}. Послушай её. Ответь JSON: voices — true, если есть вокал, пение, слова, хор или вокализ; wrongSounds — список {atSec, heard, expected} для резких звуков, искажений, щелчков, обрывов; notes — одна фраза по-русски о том, подходит ли музыка настроению.`;
  try {
    const res = await trackListener(params.audioPath, prompt);
    const parsed = JSON.parse(res.text.replace(/^```(?:json)?\s*|\s*```$/g, "")) as Partial<ListeningReport>;
    return {
      voices: parsed.voices === true,
      wrongSounds: (Array.isArray(parsed.wrongSounds) ? parsed.wrongSounds : [])
        .map((w) => ({ atSec: Number(w?.atSec), heard: String(w?.heard ?? "").slice(0, 80), expected: String(w?.expected ?? "").slice(0, 80) }))
        .filter((w) => Number.isFinite(w.atSec) && w.atSec >= 0)
        .slice(0, 12),
      notes: String(parsed.notes ?? "").slice(0, 300),
      model: res.model,
    };
  } catch {
    return undefined;
  }
}

/** Gemini models for the fact desk with Google Search, in order. */
const FACT_GEMINI_MODELS = [process.env.GEMINI_FACT_MODEL?.trim() || "gemini-3.5-flash", "gemini-3.5-flash-lite"];

type GoogleFactSearch = (prompt: string, system: string) => Promise<{ text: string; grounding?: GoogleGrounding; model: string }>;

/** Gemini + Google Search: free within the Google project's allowance for grounded requests. */
const defaultGoogleFactSearch: GoogleFactSearch = async (prompt, system) => {
  const ai = getTtsClient();
  let lastError: unknown;
  for (const model of FACT_GEMINI_MODELS) {
    try {
      const res = await ai.models.generateContent({
        model,
        contents: prompt,
        config: { systemInstruction: system, tools: [{ googleSearch: {} }] },
      });
      return { text: (res.text ?? "").trim(), grounding: res.candidates?.[0]?.groundingMetadata as GoogleGrounding | undefined, model };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? new Error(extractSanitizedMessage(lastError)) : new Error("Google Search недоступен");
};
let googleFactSearch: GoogleFactSearch = defaultGoogleFactSearch;

/** Tests only: replace the Google search call (undefined restores the real one). */
export function setGoogleFactSearchForTests(fn: GoogleFactSearch | undefined): void {
  googleFactSearch = fn ?? defaultGoogleFactSearch;
}

/**
 * Who checks the facts (FACTCHECK_PROVIDER):
 * - "claude" (default since 2026-12-03): Claude Haiku 5.5 with web search,
 *   ≈ $0.04 a check. Google Search through Gemini answers 429 on this key,
 *   so trying it first only delayed every order.
 * - "auto": Google Search first (free within the grounded allowance), Claude
 *   when Google is unavailable — once the Google quota is topped up.
 * - "google": Google only, never a paid search.
 */
export function factCheckProvider(): "claude" | "auto" | "google" {
  const v = process.env.FACTCHECK_PROVIDER?.trim().toLowerCase();
  return v === "auto" || v === "google" ? v : "claude";
}

export async function factCheckTopic(
  topic: string,
  theses: string,
  coreMessage?: string
): Promise<FactCheckResult> {
  const provider = factCheckProvider();
  const wiki = await fetchWikipediaContext(topic);
  const checkedAt = new Date().toISOString().slice(0, 10);
  const system =
    "Ты фактчекер редакции «В Узбекистане всё солнечно». Достоверность важнее красоты: зритель должен доверять каналу годами. Разделяй проверенный факт и житейское наблюдение.";
  const mergeSources = (...lists: GroundingSource[][]) => {
    const seen = new Set<string>();
    return lists.flat().filter((s) => (seen.has(s.uri) ? false : (seen.add(s.uri), true)));
  };
  const noFacts = `НАБЛЮДЕНИЕ: проверенных фактов по теме «${topic}» не найдено; сценарий строится как игровая сцена без фактических утверждений.`;

  // 1. Google Search through Gemini ("auto" / "google") — free within the
  // project's grounded allowance. A fact counts only if Google supports that very line.
  if (process.env.GEMINI_API_KEY?.trim() && provider !== "claude") {
    const googlePrompt = [
      `Тема выпуска для канала «В Узбекистане всё солнечно»: ${topic}`,
      coreMessage ? `Мысль, ради которой делается выпуск: ${coreMessage}` : "",
      theses ? `Тезисы и факты владельца: ${theses}` : "",
      wiki.excerpts.length > 0 ? `Справка из Википедии (вторичный источник):\n${wiki.excerpts.map((e) => `- ${e}`).join("\n")}` : "",
      "Проверь поиском Google по первоисточникам: сайты госорганов Узбекистана (gov.uz, lex.uz, профильные министерства), крупные СМИ (kun.uz, gazeta.uz, daryo.uz, uza.uz), международные организации. Составь до 6 строк, по одной на строку, без маркдауна и без вступления. «ФАКТ: …» — только то, что подтверждают найденные страницы (точные условия, сроки, для кого, с какой даты). «НАБЛЮДЕНИЕ: …» — житейская ситуация без источника. Не придумывай цифры и даты; не найдено — «НЕ ПРОВЕРЕНО: …».",
    ]
      .filter(Boolean)
      .join("\n\n");
    try {
      const g = await googleFactSearch(googlePrompt, system);
      const searched = (g.grounding?.webSearchQueries?.length ?? 0) > 0 || (g.grounding?.groundingChunks?.length ?? 0) > 0;
      if (searched) {
        const grounded = groundGeminiFactLines(g.text, g.grounding, checkedAt);
        return {
          facts: grounded.facts.length > 0 ? grounded.facts : [noFacts],
          sources: mergeSources(grounded.sources, wiki.sources),
          inputTokens: 0,
          outputTokens: 0,
          usage: ZERO_USAGE,
          model: `${g.model} + Google Search`,
        };
      }
    } catch {
      // No grounded allowance or Gemini unavailable: Claude's web search below.
    }
  }

  // Without a working search the episode does not stop and nothing is
  // retried: the fact desk answers once, every claim stays «НЕ ПРОВЕРЕНО»,
  // and the writers build a scene without factual statements.
  const unverified = (why: string): FactCheckResult => ({
    facts: [
      `НЕ ПРОВЕРЕНО: ${why}; ${theses.trim() ? "факты из тезисов владельца используй как данные владельца, других цифр, дат и названий законов не добавляй" : "сценарий строится как игровая сцена без цифр, дат и названий законов"}.`,
    ],
    sources: wiki.sources,
    inputTokens: 0,
    outputTokens: 0,
    usage: ZERO_USAGE,
    model: "без поиска",
    searchUnavailable: true,
  });
  // FACTCHECK_PROVIDER=google: never pay for the fact check.
  if (provider === "google") return unverified("поиск Google недоступен, платный поиск отключён");
  if (!hasThinkingKey()) return unverified("поиск недоступен");

  const prompt = [
    `Тема выпуска для канала «В Узбекистане всё солнечно»: ${topic}`,
    coreMessage ? `Мысль, ради которой делается выпуск: ${coreMessage}` : "",
    theses ? `Тезисы и факты владельца: ${theses}` : "",
    wiki.excerpts.length > 0
      ? `Дополнительная справка из Википедии (проверено ${checkedAt}, вторичный источник):\n${wiki.excerpts.map((e) => `- ${e}`).join("\n")}`
      : "",
    [
      "Найди первоисточники поиском в интернете: сайты госорганов Узбекистана (gov.uz, lex.uz, профильные министерства), крупные СМИ (kun.uz, gazeta.uz, daryo.uz, uza.uz), международные организации.",
      "Ищи короткими запросами по-русски (при необходимости по-английски или по-узбекски латиницей). Затем составь до 6 строк, по одной на строку, без маркдауна, без вступления и без рассказа о том, как шёл поиск.",
      "Строка «ФАКТ: …» — только то, что подтверждают найденные источники (точные условия, сроки, для кого, с какой даты), и в конце строки « — ИСТОЧНИК: <точный URL найденной страницы>». Только URL из результатов поиска, ничего не придумывай. Если владелец назвал госинициативу или льготу, обязательно уточни: что изменилось, для кого, на каких условиях, с какой даты.",
      "Строка «НАБЛЮДЕНИЕ: …» — житейская ситуация, которой не нужен источник.",
      "Не придумывай цифры и даты. Если источник не найден, напиши «НЕ ПРОВЕРЕНО: …» вместо «ФАКТ».",
    ].join(" "),
  ]
    .filter(Boolean)
    .join("\n\n");

  // 2. Claude Haiku 5.5 with web search (≈ $0.04: up to 4 searches at $0.01).
  let res;
  let searchUnavailable = false;
  try {
    res = await runThinking({
      role: "factcheck",
      system,
      prompt,
      // Each search adds ~10K tokens of pages (~$0.03 with the search fee).
      webSearch: { maxUses: 4 },
      effort: "medium",
      maxTokens: 12000,
      timeoutMs: 300_000,
    });
  } catch (err) {
    // No money or no access is temporary: the order stops with the reason and
    // checks the facts again on resume. Going on without facts once wrote a
    // topical episode with no fact in it, and the stand-in answer was kept as
    // the order's facts. Only a studio without a Claude key goes on without them.
    if (err instanceof ThinkingUnavailableError && err.kind === "no_key") {
      return unverified("поиск недоступен (нет ключа Claude)");
    }
    // Web search can be switched off for an organisation in the Claude Console.
    // Without it every line is marked НЕ ПРОВЕРЕНО instead of failing the order.
    if (!(err instanceof ThinkingUnavailableError) || err.kind !== "bad_request") throw err;
    searchUnavailable = true;
    res = await runThinking({
      role: "factcheck",
      system,
      prompt: `${prompt}\n\nПоиск в интернете сейчас недоступен: опирайся только на тезисы владельца и справку выше.`,
      effort: "medium",
      maxTokens: 8000,
    });
  }

  // A fact counts only with a source the search really returned.
  const grounded = groundFactLines(res.text, [...res.citedSources, ...res.searchedSources]);
  const facts = grounded.facts;

  const sources = mergeSources(grounded.sources, res.citedSources, wiki.sources);

  return {
    facts: facts.length > 0 ? facts : [noFacts],
    sources,
    inputTokens: res.usage.inputTokens + res.usage.cacheReadTokens + res.usage.cacheWriteTokens,
    outputTokens: res.usage.outputTokens,
    usage: res.usage,
    model: res.model,
    searchUnavailable,
  };
}

export const SETTING_SHEET_IDS: readonly SettingSheetId[] = [
  "courtyard",
  "bazaar",
  "study",
  "work",
  "family",
  "leads",
];
const ALLOWED_SETTING_SHEETS = new Set<SettingSheetId>(SETTING_SHEET_IDS);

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
  usage: ThinkingUsage;
  model: string;
}

const EDIT_SCENE_SCHEMA = js.obj({
  index: js.int,
  characterId: js.str,
  visibleIds: js.arr(js.str),
  speechType: js.str,
  sceneTitleRu: js.str,
  sceneTitleUz: js.str,
  visualDirection: js.str,
  action: js.str,
  emotionBefore: js.str,
  emotionAfter: js.str,
  soundEvent: js.str,
  ruNarration: js.str,
  uzNarration: js.str,
  ruSubtitle: js.str,
  uzSubtitle: js.str,
  replyRu: js.str,
  replyUz: js.str,
  targetSeconds: js.num,
});

const EDIT_SCHEMA = js.obj({
  summary: js.str,
  changedScenes: js.arr(js.int),
  titleRu: js.str,
  titleUz: js.str,
  scenes: js.arr(EDIT_SCENE_SCHEMA),
});

export async function applyPartialEdit(
  order: VideoOrder,
  instruction: string
): Promise<PartialEditResult> {
  const castSummary = buildWriterCastCatalog(STUDIO_CAST);

  const currentScenesJson = JSON.stringify(
    order.scenes.map((s) => ({
      index: s.index,
      characterId: s.characterId,
      visibleIds: s.visibleIds,
      speechType: s.speechType,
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
      replyCharacterId: s.replyCharacterId ?? "",
      replyRu: s.replyRu ?? "",
      replyUz: s.replyUz ?? "",
      targetSeconds: s.shotSeconds ?? s.targetSeconds,
    })),
    null,
    2
  );

  const prompt = `
Владелец попросил точечную правку к готовому выпуску.

ПРАВИЛА
- Меняй ТОЛЬКО поля и сцены, которых касается правка; всё остальное верни символ-в-символ. Пример: правка только узбекских субтитров (uzSubtitle) не трогает ruNarration, uzNarration, ruSubtitle, titleRu и другие поля.
- Картинка выпуска готова и в этом режиме не меняется: characterId, visibleIds, action и visualDirection верни как есть (кто в кадре и что делает, уже нарисовано). Если владелец просит другое действие или другого героя, скажи это в summary и не меняй сцены.
- Ответ второго героя (replyRu / replyUz) можно править, если правка его касается; нового ответа там, где его не было, не добавляй.
- Новая реплика вместе с ответом укладывается в длину плана targetSeconds: примерно 2,6 слова в секунду, с запасом на действие до реплики.
- Новые реплики — живая речь героя по правилам ниже, на обоих языках.

${LIVE_SPEECH_RULES}

ВЫПУСК
Заголовок RU: ${order.titleRu}
Заголовок UZ: ${order.titleUz}
Состав студии. При правке реплики учитывай манеру речи говорящего.
${castSummary}
Проверенные факты:
${order.verifiedFacts.map((f, i) => `${i + 1}. ${f}`).join("\n") || "—"}

Текущие сцены:
${currentScenesJson}

ИНСТРУКЦИЯ ВЛАДЕЛЬЦА
"${instruction}"

Верни обновлённый массив сцен, краткое резюме правки (summary) и список 0-based индексов изменённых сцен (changedScenes).
`;

  const res = await runThinkingJson<{
    summary?: string;
    changedScenes?: number[];
    titleRu?: string;
    titleUz?: string;
    scenes?: Array<{
      index: number;
      characterId: string;
      visibleIds?: string[];
      speechType?: string;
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
      replyRu?: string;
      replyUz?: string;
      targetSeconds: number;
    }>;
  }>({
    role: "edit",
    system:
      "Ты редактор студии «В Узбекистане всё солнечно». Выполняй точечные правки предельно бережно: никогда не переписывай незатронутый язык, незатронутую озвучку или незатронутые сцены. Незатронутые поля возвращай символ-в-символ.",
    prompt,
    schema: EDIT_SCHEMA,
    effort: "medium",
    maxTokens: 24000,
  });
  const parsed = res.data;

  const scenes: SceneItem[] = (parsed.scenes ?? order.scenes).map((s, idx) => {
    const prev = order.scenes[idx];
    // The picture is finished: who is in the shot and what they do stay as drawn.
    const hero = getCharacterById(prev?.characterId ?? s.characterId);
    const speechType = normalizeSpeechType(s.speechType ?? prev?.speechType);
    const { speakerRuId, speakerUzId } = resolveSpeakersForScene({
      characterId: hero.id,
      speechType,
    });
    const visibleIds = Array.from(
      new Set(
        (prev?.visibleIds?.length ? prev.visibleIds : s.visibleIds?.length ? s.visibleIds : [hero.id]).map((id) => getCharacterById(id).id)
      )
    );
    const settingSheet = normalizeSettingSheet(prev?.settingSheet, [hero.id, ...visibleIds], order.topic);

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
      visualDirection: prev?.visualDirection ?? s.visualDirection,
      action: prev?.action || s.action || s.visualDirection,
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
      // Fields this edit does not touch stay as the writer left them.
      ...(prev?.editorialPanel ? {
        editorialPanel: prev.editorialPanel,
        visibleIds: prev.visibleIds,
        speakerRuId: prev.speakerRuId,
        speakerUzId: prev.speakerUzId,
        speechType: prev.speechType,
        targetSeconds: prev.targetSeconds,
      } : {}),
      stagingRu: prev?.stagingRu,
      cutReason: prev?.cutReason,
      sfxTags: prev?.sfxTags,
      sfxCues: prev?.sfxCues,
      shotSeconds: prev?.shotSeconds,
      ...(prev?.replyRu
        ? {
            replyCharacterId: prev.replyCharacterId,
            replyRu: s.replyRu?.trim() || prev.replyRu,
            replyUz: s.replyUz?.trim() || prev.replyUz,
            replyStartRuSec: prev.replyStartRuSec,
            replyStartUzSec: prev.replyStartUzSec,
            replyDeliveryEn: prev.replyDeliveryEn,
          }
        : {}),
      deliveryEn: prev?.deliveryEn,
      lineAtSec: prev?.lineAtSec,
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
    inputTokens: res.usage.inputTokens + res.usage.cacheReadTokens + res.usage.cacheWriteTokens,
    outputTokens: res.usage.outputTokens,
    usage: res.usage,
    model: res.model,
  };
}

/** A line of speech and the engine that actually voiced it (Azure, or the Gemini model after a fallback). */
export type SpokenLine = {
  audio: Buffer;
  engine: string;
  /** Exact word times from Azure WordBoundary, spelled as the caption text; absent when only measuring the pauses is possible. */
  words?: WordTime[];
};

export async function synthesizeSceneSpeech(
  ...args: Parameters<typeof synthesizeSceneSpeechWithEngine>
): Promise<Buffer> {
  return (await synthesizeSceneSpeechWithEngine(...args)).audio;
}

export async function synthesizeSceneSpeechWithEngine(
  text: string,
  speakerCharacterId: string,
  language: "ru" | "uz",
  /** How the line is said ("surprised, half-laughing"); every line was read in one flat manner. */
  delivery?: string,
  /** The episode's voice for this speaker when it differs from the card (see episodeVoiceMap). */
  voiceOverride?: string
): Promise<SpokenLine> {
  // Azure first when configured (own voice per hero, native RU/UZ hosts);
  // any Azure failure falls back to Gemini so a line is never lost.
  if (ttsProvider() === "azure") {
    try {
      const extra = getEpisodeExtra(speakerCharacterId);
      const voice = azureVoiceFor(speakerCharacterId, language, extra ? { gender: extra.gender, ageYears: extra.ageYears } : undefined);
      const spoken = language === "uz" ? uzbekForSpeech(text) : text;
      const how = process.env.TTS_DELIVERY === "off" ? undefined : delivery;
      const ssml = buildSsml(spoken, language, voice, how);
      // WebSocket first: same voice, plus WordBoundary. Any failure there
      // falls back to REST (sound only; words are then measured from pauses).
      if (process.env.AZURE_WORD_BOUNDARY !== "off") {
        try {
          const r = await synthesizeAzureWithWords(ssml);
          return { audio: r.audio, engine: "azure-tts", words: boundariesToWords(r.boundaries, spoken, text) };
        } catch (err) {
          console.warn(`[voice] Azure WordBoundary недоступен (${err instanceof Error ? err.message : String(err)}); озвучиваю через REST.`);
        }
      }
      return { audio: await synthesizeAzure(ssml), engine: "azure-tts" };
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      // The backup is useful only when it is configured: otherwise say what
      // really failed (Azure), not «no Gemini key».
      if (!process.env.GEMINI_API_KEY?.trim()) {
        throw new Error(`Azure не озвучил реплику (${speakerCharacterId}, ${language}) после повторов: ${why}. Запасная озвучка Gemini не настроена.`);
      }
      console.warn(`[voice] Azure не озвучил (${speakerCharacterId}, ${language}): ${why}. Озвучиваю через Gemini.`);
    }
  }
  const ai = getTtsClient();
  const hero = getCharacterById(speakerCharacterId);
  const voiceName = voiceOverride || hero.voiceName;
  const how = process.env.TTS_DELIVERY === "off" ? "" : (delivery ?? "").trim();
  // The manner goes into the style field, never into the spoken text: the
  // model read «Say it warm, patient, a little playful: …» aloud, English
  // and all, and the line took 9–12 s instead of 3 (live «Щёлк» test).
  const baseStyle = language === "ru" ? hero.speechStyleRu : hero.speechStyleUz;
  const style = how ? `${baseStyle}; this line: ${how}` : baseStyle;
  const promptText = language === "uz" ? uzbekForSpeech(text) : text;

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
                  prebuiltVoiceConfig: { voiceName },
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
  let engine = TTS_MODEL;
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
      engine = TTS_FALLBACK_MODEL;
    } else if (voiceOverride && voiceOverride !== hero.voiceName) {
      // A spare voice the model does not know: the card's voice rather than no line.
      return synthesizeSceneSpeechWithEngine(text, speakerCharacterId, language, delivery);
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

  return { audio: Buffer.from(base64Audio, "base64"), engine };
}

const AUDIT_SCHEMA = js.obj({
  retelling: js.str,
  shotNotes: js.arr(js.str),
  messageLanded: js.bool,
  passed: js.bool,
  factAlignmentNote: js.str,
  uzbekNaturalnessNote: js.str,
  warnings: js.arr(js.str),
});

const AUDIT_FRAME_TAGS: Record<string, string> = { start: "начало", mid: "середина", end: "последний момент" };

/** "audit_02_end.jpg" -> "План 3 · последний момент". */
export function auditFrameCaption(framePath: string, i: number): string {
  const m = path.basename(framePath).match(/audit_(\d+)_(start|mid|end)/);
  if (!m) return `Кадр экспорта ${i + 1}:`;
  return `План ${Number(m[1]) + 1} · ${AUDIT_FRAME_TAGS[m[2]]}:`;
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
  usage?: ThinkingUsage;
}> {
  const readable: string[] = [];
  for (const fp of framePaths.slice(0, 36)) {
    try {
      await fs.access(fp);
      readable.push(fp);
    } catch {
      // skip a missing frame
    }
  }

  const scriptDigest = order.scenes
    .map(
      (s, i) =>
        `Кадр ${i + 1} [${s.characterId} ${s.characterNameRu} · ${s.speechType}]:\nДолжно быть видно: ${s.action}\nRU (${s.speakerRuId}): ${s.ruNarration || "— без слов —"}${s.replyRu ? ` — ответ (${s.replyCharacterId}): ${s.replyRu}` : ""}\nUZ (${s.speakerUzId}): ${s.uzNarration || "— so‘zsiz —"}${s.replyUz ? ` — javob (${s.replyCharacterId}): ${s.replyUz}` : ""}`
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

${readable.length > 0 ? `Выше ${readable.length} кадров из реального RU-экспорта: по три на каждый план (начало, середина, последний момент), каждый с подписью.` : "Кадры экспорта недоступны: визуальную часть оценить нельзя, поставь passed=false."}

Оцени:
1. retelling: перескажи 2–3 предложениями, что зритель видит на кадрах, не опираясь на план.
2. shotNotes: для каждого кадра — видно ли запланированное действие, есть ли лишние или пропавшие персонажи, ключевой предмет. Формат «Кадр N: …». Сравни последний момент плана N с началом плана N+1: если крупность та же, а эмоция, поза или предмет резко другие — это скачок на стыке, отметь его.
3. messageLanded: поймёт ли зритель мысль выпуска из увиденного и услышанного без финальной морали.
${factCheckOn() ? "4. factAlignmentNote: соответствуют ли утверждения фактам; строки «НЕ ПРОВЕРЕНО» не должны звучать как факт." : "4. factAlignmentNote: фактчек выключен владельцем — напиши «Фактчек выключен» и отметь в warnings только явную выдумку (несуществующий закон, точная статистика без тезиса)."}
5. uzbekNaturalnessNote: естественность узбекских реплик; если не уверен — так и напиши, это проверит носитель.
6. warnings: конкретные дефекты с номером кадра и языком (включая скачки на стыках и след на предмете, появившийся не под инструментом); отдельно отметь, если выпуск звучит как нотация, сюсюкает или держится на плоской шутке — для зрителя этого выпуска (${AUDIENCE_LABELS[order.audience] ?? "взрослые 18–45 лет"}) это провал; детская подача в выпуске для взрослых — тоже провал.
7. passed: true только если действие видно в кадрах, лишних персонажей нет и мысль понятна.
`;

  const framesChecked = readable.length;
  const res = await runThinkingJson<{
    retelling?: string;
    shotNotes?: string[];
    messageLanded?: boolean;
    passed?: boolean;
    factAlignmentNote?: string;
    uzbekNaturalnessNote?: string;
    warnings?: string[];
  }>({
    role: "audit",
    system:
      "Ты выпускающий редактор ОТК и одновременно первый зритель. Ты строг: лучше вернуть выпуск на доработку, чем выдать слайд-шоу. Различай факт и художественную сцену.",
    prompt,
    images: readable.map((fp, i) => ({ path: fp, caption: auditFrameCaption(fp, i), maxSide: 768 })),
    schema: AUDIT_SCHEMA,
    effort: "high",
    maxTokens: 32000, // 30+ frames with thinking overran 16K on a 10-shot episode
  });
  const parsed = res.data;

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
    inputTokens: res.usage.inputTokens + res.usage.cacheReadTokens + res.usage.cacheWriteTokens,
    outputTokens: res.usage.outputTokens,
    usage: res.usage,
  };
}

/** The checker's redo instruction, kept only when it is English (it goes to the generation model). */
function englishFix(fix?: string): { fixEn?: string } {
  const t = fix?.trim();
  return t && !/[\u0400-\u04ff]/.test(t) ? { fixEn: t } : {};
}

const KEYFRAME_QA_SCHEMA = js.obj({
  passed: js.bool,
  // Who is actually in the frame, by id; the code compares it with the shot.
  // A bare yes/no let a scene-mate through as «допустимо как второй герой
  // сцены», and then every paid take of the clip failed on him («Щёлк», plan 3).
  peopleSeen: js.arr(js.str),
  unknownPeople: js.int,
  extraPeople: js.bool,
  identityOk: js.bool,
  actionReadable: js.bool,
  expressionOk: js.bool,
  causalityOk: js.bool,
  persistenceOk: js.bool,
  scaleOk: js.bool,
  propsOk: js.bool,
  notes: js.str,
  fixEn: js.str,
});

/**
 * Checks a generated start frame against the shot plan before any money is
 * spent on motion: right people only, recognisable faces/outfits, the prop and
 * start pose readable. Returns undefined when no Claude key is configured.
 */
/**
 * Who should and who should not be in a frame, from the checker's list of ids
 * it sees. Empty list: the checker gave no list, its own yes/no stands.
 */
export function peopleVerdict(
  expected: string[],
  seen: unknown,
  unknownPeople: unknown
): { extra: string[]; missing: string[]; unknown: number; note: string; fixEn: string } {
  const list = Array.isArray(seen) ? seen.map((x) => String(x).trim().toUpperCase()).filter(Boolean) : [];
  const unknown = Math.max(0, Math.round(Number(unknownPeople) || 0));
  if (!list.length) return { extra: [], missing: [], unknown, note: unknown ? `В кадре посторонних: ${unknown}.` : "", fixEn: unknown ? "Remove everyone who is not listed for this shot." : "" };
  const want = new Set(expected.map((x) => x.toUpperCase()));
  const extra = Array.from(new Set(list.filter((x) => !want.has(x))));
  const missing = expected.filter((x) => !list.includes(x.toUpperCase()));
  const name = (id: string) => {
    try {
      return getCharacterById(id).nameRu;
    } catch {
      return id;
    }
  };
  const nameEn = (id: string) => {
    try {
      return getCharacterById(id).nameUz;
    } catch {
      return id;
    }
  };
  const note = [
    extra.length ? `Лишние в кадре: ${extra.map(name).join(", ")} — по плану их в этом ракурсе нет.` : "",
    missing.length ? `Не видно: ${missing.map(name).join(", ")}.` : "",
    unknown ? `Посторонних: ${unknown}.` : "",
  ].filter(Boolean).join(" ");
  const fixEn = [
    extra.length ? `Remove ${extra.map(nameEn).join(" and ")} from this frame entirely; frame the camera so they stay outside it.` : "",
    missing.length ? `Show ${missing.map(nameEn).join(" and ")} clearly.` : "",
    unknown ? "Remove every person not listed for this shot." : "",
  ].filter(Boolean).join(" ");
  return { extra, missing, unknown, note, fixEn };
}

export async function inspectKeyframe(params: {
  keyframePath: string;
  referencePaths: Array<{ path: string; characterId: string }>;
  scene: SceneItem;
  /** Which frame of the shot this is. The end frame is judged against the end state. */
  which?: "start" | "end";
  /** For an end frame: the start frame of the same shot, to catch objects that vanish or appear. */
  startFramePath?: string;
  /** Everybody of the scene: one of them in the background is not an "extra person". */
  sceneCastIds?: string[];
  /** Master frame of the scene, to compare the size of people with the furniture. */
  masterFramePath?: string;
  /** The main hero's face with the expected expression, from the emotion sheet. */
  expressionFacePath?: string;
  /** The main hero's turnaround sheet (front, 3/4, side, back), to recognise him or her turned away. */
  turnaroundPath?: string;
  /** Fixed parts of the place (gate, doors, furniture) from the scene map: they must look as in the master frame. */
  setElements?: string[];
}): Promise<KeyframeQaReport | undefined> {
  if (!hasThinkingKey() || !aiJudgesOn()) return undefined;
  const { scene } = params;
  const plan = scene.shotPlan;
  const expected = Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])]));
  const names = expected.map((id) => `${id} (${getCharacterById(id).nameRu})`).join(", ");

  const prompt = [
    `Первое изображение — сгенерированный ${params.which === "end" ? "КОНЕЧНЫЙ кадр плана (момент после действия)" : "НАЧАЛЬНЫЙ кадр плана (момент до действия)"}. Дальше, по подписям: ${[
      params.which === "end" && params.startFramePath ? "начальный кадр этого плана" : "",
      params.masterFramePath ? "мастер-кадр сцены" : "",
      "эталонные портреты героев",
      params.turnaroundPath ? "лист поворота главного героя (спереди, 3/4, сбоку, со спины)" : "",
      params.expressionFacePath ? "эталон выражения лица главного героя в этот момент (лист эмоций)" : "",
    ]
      .filter(Boolean)
      .join(", ")}.`,
    params.sceneCastIds?.length
      ? `Обязательно видны: ${names}. Больше никого: другие герои этой сцены (${params.sceneCastIds
          .filter((id) => !expected.includes(id))
          .map((id) => `${id} (${getCharacterById(id).nameRu})`)
          .join(", ") || "—"}) в этом ракурсе быть не должны — даже частично у края кадра (плечо, колено, рукав). Такой человек — лишний (extraPeople=true): проверка клипа бракует его в каждом дубле, а видеомодель его портит.`
      : `В кадре должны быть ровно эти герои: ${names}. Больше никого.`,
    params.masterFramePath
      ? "scaleOk: сравни с мастер-кадром сцены — люди того же размера относительно мебели и друг друга; великан на переднем плане или крошечный человек — провал."
      : "scaleOk = true, если размеры людей и мебели естественны.",
    plan && carriedInfant(plan)
      ? "Младенец на руках героя, описанный в постановке рук и реквизита, — часть реквизита, а не лишний человек: его отсутствие — ошибка, его присутствие — норма."
      : "",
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
    plan?.propsInFrame
      ? `propsOk — дисциплина реквизита. Свободные предметы этого кадра — только: ${plan.propsInFrame.join("; ") || "ничего, кроме того, что держат руки"}. Провал (propsOk=false): заметный лишний предмет на столе или в руках (вторая пиала, поднос, сумка, тарелка с едой), копия предмета из списка или предмет из списка пропал. Мебель и мелочь фона, которая не бросается в глаза, — не провал.`
      : "propsOk = true (список реквизита не задан).",
    (params.which === "end" ? plan?.expressionEnd : plan?.expressionStart)
      ? `Выражение лица в этот момент (expressionOk): ${params.which === "end" ? plan?.expressionEnd : plan?.expressionStart}. Это стык с соседним планом: другое выражение даст скачок эмоции в монтаже.`
      : "Выражение лица не задано: expressionOk = true, если лицо естественно для действия.",
    params.which === "end" && plan?.toolContact
      ? `Причинность (causalityOk): ${plan.toolContact}. Новый след на предмете должен заканчиваться ровно под кончиком инструмента и быть не больше одного короткого мазка; след там, где инструмента не было, или инструмент в стороне от следа — кадр не проходит.`
      : "causalityOk = true, если в кадре нет следа от инструмента (краска, надпись, разрез), который мог бы появиться сам по себе.",
    params.which !== "end" && params.masterFramePath
      ? `persistenceOk: сравни место с мастер-кадром сцены. Неподвижные части места${params.setElements?.length ? ` (${params.setElements.join("; ")})` : ""} — стены, ворота, двери, окна, мебель — того же вида и на тех же местах; ворота или дверь исчезли, превратились в пустой проём или сменили цвет — кадр не проходит. Другая крупность кадра может обрезать часть места: ушедшее за край кадра — не провал.`
      : params.which === "end" && params.startFramePath
      ? "persistenceOk: сравни с начальным кадром этого плана — всё, что по плану не меняется (посуда, еда, пиалы, чайник, мебель), должно остаться на месте; предмет исчез или появился без причины — кадр не проходит: видеомодель доведёт клип именно до этого кадра."
      : "persistenceOk = true (сравнивать не с чем).",
    `peopleSeen: перечисли id всех героев, которых видно в кадре хотя бы частично (из: ${Array.from(new Set([...expected, ...(params.sceneCastIds ?? [])])).join(", ")}). unknownPeople: сколько в кадре людей, которых нет в этом списке (прохожие, дети, фигуры у края). Это факты, а не оценка: решение о лишних людях принимает студия по этим полям.`,
    "Проверь: лишние люди; узнаваемость лица, причёски и костюма по эталону; читается ли предмет и поза, чтобы аниматор мог показать действие; выражение лица; причинность следа.",
"fixEn: если passed = false — указание художнику-модели по-английски, одно-два коротких предложения, что нарисовать иначе (например «Draw only Zilola; remove the man on the left. Keep her burgundy floral dress.»); иначе пусто.",
    "Шкала строгости (каждый провал стоит денег и останавливает выпуск): passed=false только при настоящем дефекте — лишний или пропавший герой; лицо, причёска или костюм не узнаются; главный предмет или главное действие плана не читаются или противоречат плану; выражение лица противоположно заданному; след инструмента не под инструментом. Второстепенное (расстановка мелкой посуды, руки героев, не участвующих в действии, направление взгляда, «на пару сантиметров не там») опиши в notes, но не проваливай из-за него кадр. Пар, дым, жидкость, отражения и свет — не след инструмента.",
  ]
    .filter(Boolean)
    .join("\n");

  const res = await runThinkingJson<Partial<KeyframeQaReport> & { peopleSeen?: string[]; unknownPeople?: number }>({
    role: "keyframe_qa",
    system:
      "Ты арт-директор анимационной студии. Отвечай строго: если в кадре лишний человек или не тот предмет, кадр не проходит.",
    prompt,
    images: [
      { path: params.keyframePath, caption: "Сгенерированный кадр:", maxSide: 1024 },
      ...(params.which === "end" && params.startFramePath
        ? [{ path: params.startFramePath, caption: "Начальный кадр этого же плана (для сравнения):", maxSide: 768 }]
        : []),
      ...(params.masterFramePath
        ? [{ path: params.masterFramePath, caption: "Мастер-кадр сцены (места и размеры):", maxSide: 768 }]
        : []),
      ...params.referencePaths.slice(0, 4).map((ref) => ({
        path: ref.path,
        caption: `Эталон ${ref.characterId} (${getCharacterById(ref.characterId).nameRu}):`,
        maxSide: 768,
      })),
      ...(params.turnaroundPath
        ? [{ path: params.turnaroundPath, caption: `Лист поворота ${scene.characterId} — тот же человек с четырёх сторон:`, maxSide: 768 }]
        : []),
      ...(params.expressionFacePath
        ? [{ path: params.expressionFacePath, caption: `Эталон выражения лица ${scene.characterId} в этот момент — сравни для expressionOk:`, maxSide: 384 }]
        : []),
    ],
    schema: KEYFRAME_QA_SCHEMA,
    effort: "medium",
    maxTokens: 8000,
    timeoutMs: 180_000,
  });
  const parsed = res.data;
  const model = res.model;
  const people = peopleVerdict(expected, parsed.peopleSeen, parsed.unknownPeople);
  if (people.extra.length || people.unknown) parsed.extraPeople = true;
  if (people.missing.length) parsed.identityOk = false;
  if (people.note) parsed.notes = [people.note, parsed.notes].filter(Boolean).join(" ");
  if (people.fixEn && !parsed.fixEn?.trim()) parsed.fixEn = people.fixEn;
  return {
    passed:
      parsed.passed === true &&
      parsed.extraPeople !== true &&
      parsed.identityOk !== false &&
      parsed.actionReadable !== false &&
      parsed.expressionOk !== false &&
      parsed.causalityOk !== false &&
      parsed.persistenceOk !== false &&
      parsed.scaleOk !== false &&
      parsed.propsOk !== false,
    extraPeople: parsed.extraPeople === true,
    identityOk: parsed.identityOk !== false,
    actionReadable: parsed.actionReadable !== false,
    expressionOk: parsed.expressionOk !== false,
    causalityOk: parsed.causalityOk !== false,
    persistenceOk: parsed.persistenceOk !== false,
    scaleOk: parsed.scaleOk !== false,
    propsOk: parsed.propsOk !== false,
    notes: parsed.notes ?? "",
    ...englishFix(parsed.fixEn),
    model,
    checkedAt: new Date().toISOString(),
    costUsd: res.usage.usd,
  };
}

const MASTER_QA_SCHEMA = js.obj({
  passed: js.bool,
  allPresent: js.bool,
  identityOk: js.bool,
  positionsOk: js.bool,
  scaleOk: js.bool,
  extraPeople: js.bool,
  notes: js.str,
  fixEn: js.str,
});

/** Checks the master frame of a scene: everybody present, recognisable, at their place, at a consistent scale. */
export async function inspectMasterFrame(params: {
  framePath: string;
  map?: SceneMap;
  castIds: string[];
  /** The episode's line-up sheet: sizes are compared with it. */
  lineupPath?: string;
}): Promise<KeyframeQaReport | undefined> {
  if (!hasThinkingKey() || !aiJudgesOn()) return undefined;
  const names = params.castIds.map((id) => `${id} (${getCharacterById(id).nameRu})`).join(", ");
  const places = (params.map?.placements ?? []).map((p) => `${p.characterId}: ${p.position}`).join("; ");
  const res = await runThinkingJson<{
    passed?: boolean; allPresent?: boolean; identityOk?: boolean; positionsOk?: boolean; scaleOk?: boolean; extraPeople?: boolean; notes?: string; fixEn?: string;
  }>({
    role: "master_qa",
    system: "Ты художник-постановщик. Мастер-кадр — основа всех планов сцены: если в нём ошибка, она повторится везде.",
    prompt: [
      "Первое изображение — мастер-кадр сцены, следующие — эталонные портреты героев.",
      `В сцене ровно эти герои: ${names}. Больше никого.`,
      places ? `Места по карте сцены: ${places}.` : "",
      params.map?.keyProps?.length ? `Ключевые предметы: ${params.map.keyProps.join("; ")}.` : "",
      "Проверь: allPresent — все герои на месте; identityOk — каждого узнать по эталону; positionsOk — места совпадают с картой; scaleOk — размеры людей естественны и согласованы с мебелью и друг другом (никого-великана на переднем плане); extraPeople — есть ли лишние люди. Второстепенное опиши в notes, но не проваливай кадр из-за него.",
      params.lineupPath ? "Лист роста (последнее изображение) — все герои выпуска рядом в одном масштабе: scaleOk = false, если соотношение их роста в мастер-кадре заметно другое." : "",
      "fixEn: если passed = false — указание художнику-модели по-английски, одно-два коротких предложения, что нарисовать иначе (например «Draw only Zilola; remove the man on the left. Keep her burgundy floral dress.»); иначе пусто.",
    ]
      .filter(Boolean)
      .join("\n"),
    images: [
      { path: params.framePath, caption: "Мастер-кадр:", maxSide: 1024 },
      ...params.castIds.slice(0, 5).map((id) => ({
        path: getCharacterImageDiskPath(id),
        caption: `Эталон ${id} (${getCharacterById(id).nameRu}):`,
        maxSide: 512,
      })),
      ...(params.lineupPath ? [{ path: params.lineupPath, caption: "Лист роста выпуска:", maxSide: 768 }] : []),
    ],
    schema: MASTER_QA_SCHEMA,
    effort: "medium",
    maxTokens: 8000,
    timeoutMs: 180_000,
  });
  const p = res.data;
  return {
    passed: p.passed === true && p.allPresent !== false && p.identityOk !== false && p.positionsOk !== false && p.scaleOk !== false && p.extraPeople !== true,
    extraPeople: p.extraPeople === true,
    identityOk: p.identityOk !== false,
    actionReadable: p.positionsOk !== false,
    scaleOk: p.scaleOk !== false,
    notes: p.notes ?? "",
    ...englishFix(p.fixEn),
    model: res.model,
    checkedAt: new Date().toISOString(),
    costUsd: res.usage.usd,
  };
}

const TWIN_QA_SCHEMA = js.obj({
  sameFace: js.bool,
  sameAge: js.bool,
  sameHair: js.bool,
  sameClothes: js.bool,
  onePerson: js.bool,
  rendered3d: js.bool,
  passed: js.bool,
  notes: js.str,
  fixEn: js.str,
});

/**
 * The 3D twin of a studio portrait is made once and then used in every 3D
 * frame of every episode: if it does not look like our character, nothing
 * in 3D will. Claude compares it with the approved drawn portrait.
 */
export async function inspectTwinPortrait(params: {
  original2dPath: string;
  twinPath: string;
  name: string;
  appearance: string;
}): Promise<KeyframeQaReport | undefined> {
  if (!hasThinkingKey() || !aiJudgesOn()) return undefined;
  const res = await runThinkingJson<{
    sameFace?: boolean; sameAge?: boolean; sameHair?: boolean; sameClothes?: boolean; onePerson?: boolean; rendered3d?: boolean; passed?: boolean; notes?: string; fixEn?: string;
  }>({
    role: "twin_qa",
    system:
      "Ты художник по персонажам. Наш рисованный герой переходит в реалистичное 3D: зритель, который знает его по мультфильму, должен узнать его сразу.",
    prompt: [
      `Первое изображение — утверждённый рисованный портрет героя ${params.name}. Второе — его 3D-версия, по ней будут рисоваться все 3D-кадры.`,
      `Карточка героя: ${params.appearance}.`,
      "Проверь: sameFace — те же черты и пропорции лица (форма лица, глаза, брови, нос, усы или их отсутствие), это тот же человек; sameAge — тот же возраст; sameHair — те же причёска и головной убор; sameClothes — та же одежда, те же цвета и узоры, тот же предмет в руках; onePerson — на картинке ровно один человек, целиком; rendered3d — это объёмный реалистичный рендер, а не плоский рисунок.",
      "Смена стиля сама по себе — не ошибка: сравнивай человека, а не манеру. passed = true, только если все пункты выполнены и героя узнать сразу.",
      "notes — по-русски, коротко, что совпало и что нет. fixEn — если passed = false: одно-два коротких предложения по-английски для художника-модели, что сделать иначе (например «Keep his silver moustache thick and the dark square skullcap; make the face rounder, as in image 1.»); иначе пусто.",
    ].join("\n"),
    images: [
      { path: params.original2dPath, caption: "Утверждённый рисованный портрет:", maxSide: 768 },
      { path: params.twinPath, caption: "3D-версия:", maxSide: 768 },
    ],
    schema: TWIN_QA_SCHEMA,
    effort: "medium",
    maxTokens: 6000,
    timeoutMs: 180_000,
  });
  const p = res.data;
  const identityOk = p.sameFace !== false && p.sameAge !== false && p.sameHair !== false;
  return {
    passed: p.passed === true && identityOk && p.sameClothes !== false && p.onePerson !== false && p.rendered3d !== false,
    extraPeople: p.onePerson === false,
    identityOk,
    actionReadable: true,
    notes: p.notes ?? "",
    ...englishFix(p.fixEn),
    model: res.model,
    checkedAt: new Date().toISOString(),
    costUsd: res.usage.usd,
  };
}

const STORYBOARD_SCHEMA = js.obj({
  storyReadable: js.bool,
  storyNotes: js.str,
  junctions: js.arr(js.obj({ shot: js.int, ok: js.bool, blocking: js.bool, problem: js.str })),
  shots: js.arr(js.obj({ shot: js.int, ok: js.bool, blocking: js.bool, problem: js.str })),
  notes: js.str,
});

/**
 * Looks at the whole storyboard at once — the start and end frame of every
 * shot with its line — before any clip is paid for. Frame-by-frame checks
 * passed in «Первая пиала» while people vanished between shots, a woman grew
 * into a giant, a girl removed an unexplained object from a tray and the
 * story did not come across; only the sequence shows that.
 */
export async function inspectStoryboard(params: {
  scenes: SceneItem[];
  coreMessage: string;
  masterFramePath?: string;
  /** Everybody of the episode side by side at one scale. */
  lineupPath?: string;
  map?: SceneMap;
  /**
   * Every place of the episode with its map and master frame. Only the first
   * place used to be sent: shots in the second place were compared with the
   * first place's map and master.
   */
  places?: Array<{ locationId: string; map?: SceneMap; masterFramePath?: string }>;
}): Promise<StoryboardReport | undefined> {
  if (!hasThinkingKey() || !aiJudgesOn()) return undefined;
  const { scenes } = params;
  const places = params.places?.length
    ? params.places
    : [{ locationId: params.map?.locationId ?? scenes[0]?.shotPlan?.locationId ?? "", map: params.map, masterFramePath: params.masterFramePath }];
  const many = places.length > 1;
  const images: Array<{ path: string; caption: string; maxSide: number }> = [];
  for (const p of places) {
    if (p.masterFramePath) {
      images.push({ path: p.masterFramePath, caption: `Мастер-кадр ${many ? `места «${p.locationId}»` : "сцены"} (места и размеры людей):`, maxSide: 640 });
    }
  }
  if (params.lineupPath) {
    images.push({ path: params.lineupPath, caption: "Лист роста: все герои выпуска рядом в одном масштабе (рост в каждом кадре должен с ним сходиться):", maxSide: 640 });
  }
  scenes.forEach((scene, i) => {
    const a = scene.visualAssets;
    const who = Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])]))
      .map((id) => getCharacterById(id).nameRu)
      .join(", ");
    const line = scene.ruNarration?.trim()
      ? `реплика (${getCharacterById(scene.speakerRuId || scene.characterId).nameRu}): «${scene.ruNarration.trim()}»${
          scene.replyRu && scene.replyCharacterId ? `, ответ (${getCharacterById(scene.replyCharacterId).nameRu}): «${scene.replyRu}»` : ""
        }`
      : "без реплики";
    const what = scene.stagingRu?.trim() || scene.shotPlan?.observableAction || scene.action;
    const props = scene.shotPlan?.propsInFrame ? `; реквизит — только: ${scene.shotPlan.propsInFrame.join(", ") || "ничего"}` : "";
    const where = many && scene.shotPlan?.locationId ? `место «${scene.shotPlan.locationId}»; ` : "";
    const head = `План ${i + 1} (${where}${scene.shotPlan?.shotSize ?? "?"}; в кадре: ${who}; ${line}; действие: ${what}${props})`;
    if (a?.startFrame?.localPath) {
      const inherited = a.startFrame.operation?.startsWith("inherit:") ? " — продолжает предыдущий план тем же кадром" : "";
      images.push({ path: a.startFrame.localPath, caption: `${head} — НАЧАЛО${inherited}:`, maxSide: 512 });
    }
    if (a?.endFrame?.localPath) images.push({ path: a.endFrame.localPath, caption: `План ${i + 1} — КОНЕЦ:`, maxSide: 512 });
  });
  const mapLines = places
    .map((p) => {
      const who = (p.map?.placements ?? []).map((x) => `${getCharacterById(x.characterId).nameRu}: ${x.position}`).join("; ");
      return who ? (many ? `«${p.locationId}» — ${who}` : who) : "";
    })
    .filter(Boolean);
  const res = await runThinkingJson<{
    storyReadable?: boolean;
    storyNotes?: string;
    junctions?: Array<{ shot?: number; ok?: boolean; blocking?: boolean; problem?: string }>;
    shots?: Array<{ shot?: number; ok?: boolean; blocking?: boolean; problem?: string }>;
    notes?: string;
  }>({
    role: "storyboard_qa",
    system:
      "Ты режиссёр монтажа короткого вертикального мультфильма. Перед оплатой анимации ты смотришь всю раскадровку подряд, как зритель, и находишь то, что зритель заметит: пропавших и появившихся людей, скачки размеров, непонятные предметы и действия, историю, которую не понять.",
    prompt: [
      `Выше раскадровка выпуска: ${scenes.length} планов по порядку, у каждого начальный и конечный кадр; анимация пойдёт от начала к концу плана, планы склеиваются встык.`,
      `Главная мысль, которую должен понять зритель: «${params.coreMessage}».`,
      mapLines.length ? `${many ? "Карты мест (план сверяй с картой своего места; переход в другое место — мостик, а не пропажа людей)" : "Карта сцены"}: ${mapLines.join(". ")}.` : "",
      "Проверь:",
      "1. junctions — стык перед каждым планом со 2-го: конец плана N−1 → начало плана N. Те же люди на тех же местах (кто вне ракурса — может не попасть в кадр, но не исчезает из сцены), те же размеры людей относительно мебели, те же предметы в том же состоянии, одежда и свет те же. Новый человек появляется только если сценарий так говорит. Сам по себе смена крупности или ракурса — норма.",
      "2. shots — внутри плана: понятно ли действие и каждый важный предмет без пояснений (непонятный предмет в руках — проблема), естественны ли движения и пропорции (огромный кусок хлеба у рта — проблема), совпадают ли кадры с описанием и репликой.",
      "3. storyReadable — поймёт ли зритель историю и главную мысль по этим кадрам и репликам. В storyNotes — чего не хватает, конкретно.",
      "Перечисли в junctions все стыки (shot = номер плана после стыка, с 2), в shots — все планы (shot с 1). problem — одна конкретная фраза, что не так и что перерисовать (пусто, если ok). Мелочи, которых зритель не заметит, не проблема. В notes — общий вывод.",
      "blocking — у каждой проблемы: true, только если зритель запутается или клип не получится: человек пропал или появился без причины; в кадре человек, которого нет в списке плана (даже частично у края); героя не узнать; главный предмет пропал, раздвоился или непонятен; скачок размеров. Всё остальное — false (лицо чуть иначе нарисовано, ракурс не совсем тот, оттенок эмоции, нет конечного кадра): это записывается, но кадр не перерисовывается. Студия перерисовывает только blocking, поэтому не помечай им вкусовое.",
    ]
      .filter(Boolean)
      .join("\n"),
    images,
    schema: STORYBOARD_SCHEMA,
    effort: "high",
    maxTokens: 16000,
    timeoutMs: 300_000,
  });
  const p = res.data;
  const clean = (list: typeof p.junctions, from: number) =>
    (list ?? [])
      .map((x) => ({ shot: Math.round(Number(x?.shot)), ok: x?.ok !== false, blocking: x?.ok === false && x?.blocking !== false, problem: String(x?.problem ?? "").trim() }))
      .filter((x) => Number.isFinite(x.shot) && x.shot >= from && x.shot <= scenes.length);
  const junctions = clean(p.junctions, 2);
  const shots = clean(p.shots, 1);
  const storyReadable = p.storyReadable !== false;
  return {
    // Redrawing frames cannot fix the story or a cosmetic note; a review that
    // failed on those kept sending frames back and never converged (live «Щёлк»).
    passed: !junctions.some((j) => j.blocking) && !shots.some((s) => s.blocking),
    storyReadable,
    storyNotes: p.storyNotes ?? "",
    junctions,
    shots,
    notes: p.notes ?? "",
    framesChecked: images.length,
    model: res.model,
    checkedAt: new Date().toISOString(),
    costUsd: res.usage.usd,
  };
}

const CLIP_QA_SCHEMA = js.obj({
  passed: js.bool,
  expressionSmooth: js.bool,
  noTeleport: js.bool,
  causalityOk: js.bool,
  extraPeople: js.bool,
  notes: js.str,
  fixEn: js.str,
});

/**
 * Checks a paid clip before it goes into the edit, from frames sampled across
 * it. The pilot's clips passed the keyframe checks and still showed a face
 * snapping from worried to smiling, a bowl popping from the hands onto the
 * table, and a pattern growing away from the brush. Returns undefined when no
 * Claude key is configured.
 */
export async function inspectClip(params: {
  frames: Array<{ path: string; atSec: number }>;
  scene: SceneItem;
}): Promise<ClipQaReport | undefined> {
  if (!hasThinkingKey() || !aiJudgesOn()) return undefined;
  const { scene, frames } = params;
  const plan = scene.shotPlan;
  const expected = Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])]));
  const names = expected.map((id) => `${id} (${getCharacterById(id).nameRu})`).join(", ");
  const prompt = [
    `Выше ${frames.length} кадров одного сгенерированного клипа (${frames[frames.length - 1]?.atSec ?? 5} с), по порядку, с отметкой времени.`,
    `В кадре должны быть только: ${names}.`,
    plan && carriedInfant(plan) ? "Младенец на руках героя предусмотрен планом и лишним человеком не считается." : "",
    `Задуманное действие: ${plan?.observableAction ?? scene.action}.`,
    plan?.motionBeats?.length ? `Фазы: ${plan.motionBeats.join(" | ")}.` : "",
    plan ? `Предмет: ${plan.propStartState} → ${plan.propEndState}.` : "",
    plan?.propsInFrame
      ? `Свободные предметы плана — только: ${plan.propsInFrame.join("; ") || "ничего, кроме того, что в руках"}. Предмет, которого нет в списке и который возник по ходу клипа, копия предмета или предмет, пропавший без руки, — это noTeleport = false.`
      : "",
    plan?.expressionStart || plan?.expressionEnd
      ? `Лицо: ${plan?.expressionStart || "—"} → ${plan?.expressionEnd || "—"}; смена должна идти постепенно в середине клипа, в конце — удержание.`
      : "",
    plan?.toolContact ? `Касание инструмента в конце: ${plan.toolContact}.` : "",
    `Кадры взяты примерно через ${frames.length > 1 ? ((frames[frames.length - 1].atSec - frames[0].atSec) / (frames.length - 1)).toFixed(2) : "0.5"} с: за это время человек успевает выпрямиться, повернуться или сделать шаг, поэтому разница поз между соседними кадрами — норма, промежуточных фаз ты не видишь. Скачок — только то, что невозможно за этот интервал.`,
    "Сравни соседние кадры и оцени:",
    "- expressionSmooth: выражение меняется постепенно; нет рывка (например, испуг → улыбка между двумя соседними кадрами), нет моргания-гримасы посреди реплики;",
    "- noTeleport: нет невозможного за интервал: предмет не оказывается в другом месте, если его никто не нёс; ничего не появляется из ниоткуда и не исчезает; предмет не меняет форму; герой не меняет лицо, причёску или одежду; лишних копий предметов нет. Несыгранная второстепенная деталь (не повернул голову, не опустил взгляд) — не скачок и не провал, опиши в notes;",
    "- causalityOk: новый узор или след появляется только там, где его касается кончик инструмента, и растёт вместе с движением; узор, проступающий сам по себе или в стороне от кисти, — провал;",
    "- extraPeople: появился ли лишний человек или чужая рука, не предусмотренная планом.",
    "Проваливай клип только за заметный зрителю дефект: рывок лица, телепортацию, след без инструмента, лишнего человека, исчезнувшего героя. Мелочи, которые зритель на телефоне не заметит, опиши в notes, но passed=true. Пар, жидкость, отражения и свет — не след инструмента.",
    "notes: по-русски, коротко и конкретно, с временем кадра (например «2,1 с → 2,8 с: пиала перескакивает на стол»). passed = true, только если все проверки пройдены.",
    "fixEn: если passed = false — указание для видеомодели по-английски, одно-два коротких предложения, что сделать иначе при переделке (например «Keep the piala in her hand until 3 s; it must not jump to the table.»); иначе пусто.",
  ]
    .filter(Boolean)
    .join("\n");

  const res = await runThinkingJson<Partial<ClipQaReport>>({
    role: "clip_qa",
    system:
      "Ты монтажёр и аниматор-супервайзер. Смотришь клип покадрово и строго отмечаешь рывки, телепортацию предметов и следы без причины.",
    prompt,
    images: frames.map((f) => ({ path: f.path, caption: `t = ${f.atSec.toFixed(2)} с:`, maxSide: 512 })),
    schema: CLIP_QA_SCHEMA,
    effort: "medium",
    maxTokens: 8000,
    timeoutMs: 180_000,
  });
  const p = res.data;
  const report: ClipQaReport = {
    passed:
      p.passed === true &&
      p.expressionSmooth !== false &&
      p.noTeleport !== false &&
      p.causalityOk !== false &&
      p.extraPeople !== true,
    expressionSmooth: p.expressionSmooth !== false,
    noTeleport: p.noTeleport !== false,
    causalityOk: p.causalityOk !== false,
    extraPeople: p.extraPeople === true,
    notes: p.notes ?? "",
    ...englishFix(p.fixEn),
    framesChecked: frames.length,
    model: res.model,
    checkedAt: new Date().toISOString(),
    costUsd: res.usage.usd,
  };
  return report;
}

const TAKE_JUDGE_SCHEMA = js.obj({
  takes: js.arr(
    js.obj({
      take: js.int,
      usable: js.bool,
      score: js.int,
      bodyOk: js.bool,
      handsOk: js.bool,
      facesOk: js.bool,
      speakerOk: js.bool,
      identityOk: js.bool,
      styleOk: js.bool,
      smoothOk: js.bool,
      defects: js.str,
    })
  ),
  bestTake: js.int,
  segmentStartSec: js.num,
  notes: js.str,
  fixEn: js.str,
});

export interface TakeVerdict {
  take: number;
  usable: boolean;
  score: number;
  defects: string;
  checks: { body: boolean; hands: boolean; faces: boolean; speaker: boolean; identity: boolean; style: boolean; smooth: boolean };
}

export interface TakeJudgement {
  verdicts: TakeVerdict[];
  /** 1-based; the best usable take, else the best-scored one. */
  bestTake: number;
  /** Part of the best take that goes on screen. */
  segment: { startSec: number; endSec: number };
  /** The best take's verdict in the studio's clip-check form. */
  report: ClipQaReport;
}

/** Window of `len` seconds in a clip of `dur` seconds that starts near `want`. */
export function clampSegment(want: number, len: number, dur: number): { startSec: number; endSec: number } {
  const l = Math.min(len, dur);
  const start = Math.max(0, Math.min(Number.isFinite(want) ? want : 0, dur - l));
  return { startSec: Number(start.toFixed(2)), endSec: Number((start + l).toFixed(2)) };
}

/**
 * Best of N: Claude looks at a dense sequence of frames of every paid take of
 * one shot, marks each usable or not by the same checklist, picks the best
 * and the part of it that goes on screen. Community practice (2026-12-03):
 * about three takes, keep the best; a reviewer that sees frame sequences.
 * Returns undefined when no Claude key is configured.
 */
export async function judgeTakes(params: {
  scene: SceneItem;
  takes: Array<{ take: number; durationSec: number; frames: Array<{ path: string; atSec: number }>; meterNote?: string; meterSmooth?: boolean }>;
  /** Seconds that go on screen. */
  onScreenSeconds: number;
  /** The shot ends on a drawn end frame: the whole clip goes on screen. */
  wholeClip: boolean;
  look: "2d" | "3d";
}): Promise<TakeJudgement | undefined> {
  if (!hasThinkingKey() || !aiJudgesOn()) return undefined;
  const { scene, takes } = params;
  const plan = scene.shotPlan;
  const expected = Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])]));
  const names = expected.map((id) => `${id} (${getCharacterById(id).nameRu})`).join(", ");
  const dur = Math.min(...takes.map((t) => t.durationSec));
  const len = Math.min(params.onScreenSeconds, dur);
  const speaks = Boolean(scene.ruNarration?.trim()) && scene.speechType !== "narration" && scene.speechType !== "off_screen";
  const speaker = speaks ? getCharacterById(scene.characterId).nameRu : "";
  const replier = scene.replyRu?.trim() && scene.replyCharacterId ? getCharacterById(scene.replyCharacterId).nameRu : "";
  const step = takes[0]?.frames.length > 1 ? (takes[0].frames[takes[0].frames.length - 1].atSec - takes[0].frames[0].atSec) / (takes[0].frames.length - 1) : 0.5;
  const prompt = [
    `Выше ${takes.length} ${takes.length === 1 ? "дубль" : "дубля"} одного плана, каждый — ${takes[0]?.frames.length ?? 0} кадров по порядку, примерно через ${step.toFixed(2)} с, с подписью «дубль N, t = …».`,
    `Стиль выпуска: ${params.look === "3d" ? "реалистичный 3D (объёмный рендер, живые материалы)" : "2D, рисованный (контур, плоские цвета, двухтоновые тени)"}.`,
    `В кадре должны быть только: ${names}.`,
    plan && carriedInfant(plan) ? "Младенец на руках героя предусмотрен планом и лишним человеком не считается." : "",
    `Задуманное действие: ${plan?.observableAction ?? scene.action}.`,
    plan?.motionBeats?.length ? `Фазы: ${plan.motionBeats.join(" | ")}.` : "",
    plan?.propsInFrame?.length ? `Предметы плана: ${plan.propsInFrame.join("; ")}.` : "",
    plan?.expressionStart || plan?.expressionEnd ? `Лицо: ${plan?.expressionStart || "—"} → ${plan?.expressionEnd || "—"}.` : "",
    speaks
      ? `Речь: в кадре говорит ${speaker}${replier ? `, потом отвечает ${replier}` : ""}; у остальных рот закрыт.`
      : "Речь: в кадре никто не говорит (реплика за кадром или её нет) — у всех рот закрыт.",
    takes.some((t) => t.meterNote)
      ? `Замер ffmpeg по всем кадрам клипа (24 в секунду, а не только по показанным): ${takes.filter((t) => t.meterNote).map((t) => `дубль ${t.take} — ${t.meterNote}`).join("; ")}. Где замер говорит «ровное», разница поз и положения между показанными кадрами — движение, которого ты не видишь, а не рывок: smoothOk = true.`
      : "",
    "",
    "Оцени КАЖДЫЙ дубль по списку (true = в порядке):",
    "- bodyOk: естественная механика тела: ноги не скользят по полу, никто не едет назад «лунной походкой», не всплывает и не проваливается при вставании и посадке, суставы гнутся правильно;",
    "- handsOk: руки и предметы: пальцы целые, предмет не прилипает к руке, не двоится, не возникает и не исчезает сам, след появляется только под инструментом;",
    "- facesOk: лица и глаза целые и стабильные: глаза не плывут, не косят, не тают; черты не меняются;",
    "- speakerOk: понятно, кто говорит: двигается рот только у того, кто говорит по плану; если по плану никто не говорит — рты закрыты;",
    "- identityOk: те же люди, что в начальном кадре, никто лишний не появился и не пропал, размеры не меняются;",
    `- styleOk: стиль держится весь клип (${params.look === "3d" ? "не превращается в плоский рисунок, кожа не пластиковая" : "не превращается в объёмный 3D-рендер, контур и плоские цвета на месте"}), цвета и яркость не уходят;`,
    "- smoothOk: нет рывков: выражение меняется постепенно, ничего не телепортируется между соседними кадрами (за интервал человек успевает сделать шаг — это норма).",
    "usable = дубль можно ставить в выпуск: нет дефекта, заметного зрителю на телефоне. Слабо сыгранный второстепенный жест (едва заметный кивок, жест рукой) — не брак: снизь score и опиши в defects, но usable = true. score 0–10 — общее впечатление: насколько живо и ясно сыграно задуманное действие.",
    "defects: по-русски, коротко, с временем кадра (например «2,0–2,5 с: левая ступня скользит назад»); если всё хорошо — пусто.",
    "",
    `bestTake — номер лучшего годного дубля (если годных нет — лучшего по score).`,
    params.wholeClip
      ? "segmentStartSec = 0: план кончается нарисованным конечным кадром, в монтаж идёт весь клип."
      : `segmentStartSec — где в лучшем дубле начинается отрезок длиной ${len.toFixed(1)} с, который пойдёт на экран (от 0 до ${Math.max(0, dur - len).toFixed(1)}): главное действие читается целиком и без брака${speaks ? ", реплика помещается внутрь" : ""}; если брак в конце клипа — бери отрезок раньше.`,
    "notes: по-русски, одним-двумя предложениями: почему выбран этот дубль.",
    "fixEn: если ни один дубль не годен — указание для видеомодели по-английски, одно-два коротких утвердительных предложения, как сыграть при переделке; иначе пусто.",
  ]
    .filter(Boolean)
    .join("\n");

  const images = takes.flatMap((t) =>
    t.frames.map((f) => ({ path: f.path, caption: `дубль ${t.take}, t = ${f.atSec.toFixed(2)} с:`, maxSide: 384 }))
  );
  const res = await runThinkingJson<{
    takes?: Array<Partial<{ take: number; usable: boolean; score: number; bodyOk: boolean; handsOk: boolean; facesOk: boolean; speakerOk: boolean; identityOk: boolean; styleOk: boolean; smoothOk: boolean; defects: string }>>;
    bestTake?: number;
    segmentStartSec?: number;
    notes?: string;
    fixEn?: string;
  }>({
    role: "take_judge",
    system:
      "Ты супервайзер анимации и монтажёр. Смотришь дубли покадрово, строго бракуешь то, что заметит зритель, и выбираешь лучший дубль и лучший отрезок.",
    prompt,
    images,
    schema: TAKE_JUDGE_SCHEMA,
    maxTokens: 10000,
    timeoutMs: 240_000,
  });
  const p = res.data;
  const verdicts: TakeVerdict[] = takes.map((t) => {
    const v = p.takes?.find((x) => x.take === t.take) ?? {};
    const checks = {
      body: v.bodyOk !== false,
      hands: v.handsOk !== false,
      faces: v.facesOk !== false,
      speaker: v.speakerOk !== false,
      identity: v.identityOk !== false,
      style: v.styleOk !== false,
      // The judge sees stills 0.7 s apart; ffmpeg measured every frame. A
      // "jerk" the measurement does not have is motion between the stills:
      // live takes were redone (paid) for it twice and failed again.
      smooth: v.smoothOk !== false || t.meterSmooth === true,
    };
    const mentioned = p.takes?.some((x) => x.take === t.take) === true;
    return {
      take: t.take,
      // The checks list every defect a viewer sees. A take that passes all of
      // them is usable even if the judge found a gesture under-played: live
      // takes were redone (paid) for "the nod is barely visible" and came
      // back the same. A smoothness fail the frame meter disproves is
      // overruled above. A take the judge did not mention is not usable.
      usable: mentioned && Object.values(checks).every(Boolean),
      score: Math.max(0, Math.min(10, Math.round(Number(v.score) || 0))),
      defects: (v.defects ?? "").trim(),
      checks,
    };
  });
  const usable = verdicts.filter((v) => v.usable);
  const byScore = (xs: TakeVerdict[]) => [...xs].sort((a, b) => b.score - a.score)[0];
  const named = verdicts.find((v) => v.take === p.bestTake);
  const best = (named && (named.usable || !usable.length) ? named : undefined) ?? byScore(usable.length ? usable : verdicts);
  const bestDur = takes.find((t) => t.take === best.take)?.durationSec ?? dur;
  const segment = params.wholeClip ? { startSec: 0, endSec: Number(bestDur.toFixed(2)) } : clampSegment(Number(p.segmentStartSec), len, bestDur);
  const report: ClipQaReport = {
    passed: best.usable,
    expressionSmooth: best.checks.smooth,
    noTeleport: best.checks.hands && best.checks.identity,
    causalityOk: best.checks.hands,
    extraPeople: !best.checks.identity,
    bodyOk: best.checks.body,
    facesOk: best.checks.faces,
    speakerOk: best.checks.speaker,
    styleOk: best.checks.style,
    notes: [p.notes?.trim(), best.defects ? `Дубль ${best.take}: ${best.defects}` : ""].filter(Boolean).join(" "),
    ...(best.usable ? {} : englishFix(p.fixEn)),
    framesChecked: images.length,
    model: res.model,
    checkedAt: new Date().toISOString(),
    costUsd: res.usage.usd,
    bestTake: best.take,
    takesChecked: takes.length,
  };
  return { verdicts, bestTake: best.take, segment, report };
}

export async function probeGeminiModels(): Promise<
  Array<{ name: string; ok: boolean; detail: string }>
> {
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
      name: `${THINKING_MODEL} (${THINKING_MODEL_LABEL}, все думающие роли)`,
      run: async () => {
        const r = await runThinking({
          role: "probe",
          system: "Отвечай одним словом.",
          prompt: "Столица Узбекистана?",
          effort: "low",
          maxTokens: 400,
        });
        return `${r.text.trim() || "ok"} · $${r.usage.usd.toFixed(4)}`;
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
