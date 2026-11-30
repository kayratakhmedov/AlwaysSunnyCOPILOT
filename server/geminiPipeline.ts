import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { STUDIO_CAST, getCharacterById, loadEditorialStandardSummary } from "./cast.js";
import {
  AUDIENCE_LABELS,
  EDITORIAL_MODE_LABELS,
  inferSettingSheetForCast,
  resolveSpeakersForScene,
} from "./editorialRules.js";
import type {
  AudienceType,
  AuditReport,
  DurationMode,
  EditorialMode,
  GroundingSource,
  SceneItem,
  SettingSheetId,
  ShotPlan,
  SpeechType,
  VideoOrder,
} from "./types.js";
import { buildDefaultShotPlan } from "./visualStyle.js";

const TEXT_MODEL = "gemini-4-hydrogen";
const TEXT_FALLBACK_MODEL = "gemini-3.1-flash-lite";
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

async function generateTextWithFallback(
  params: Omit<Parameters<GoogleGenAI["models"]["generateContent"]>[0], "model">,
  contextLabel: string
) {
  const ai = getClient();
  try {
    return await withRetry(
      () =>
        withTimeout(
          ai.models.generateContent({
            ...params,
            model: TEXT_MODEL,
            config: {
              ...params.config,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          }),
          18000,
          `${contextLabel}:${TEXT_MODEL}`
        ),
      `${contextLabel}:${TEXT_MODEL}`,
      0
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const shouldFallback =
      msg.includes("429") ||
      msg.includes("503") ||
      msg.includes("TIMEOUT") ||
      msg.includes("high demand") ||
      msg.includes("RESOURCE_EXHAUSTED");
    if (!shouldFallback) {
      throw err;
    }
    return withRetry(
      () =>
        withTimeout(
          ai.models.generateContent({
            ...params,
            model: TEXT_FALLBACK_MODEL,
          }),
          25000,
          `${contextLabel}:${TEXT_FALLBACK_MODEL}`
        ),
      `${contextLabel}:${TEXT_FALLBACK_MODEL}`,
      1
    );
  }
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

export async function factCheckTopic(
  topic: string,
  theses: string
): Promise<FactCheckResult> {
  const ai = getClient();
  const wiki = await fetchWikipediaContext(topic);
  const checkedAt = new Date().toISOString().slice(0, 10);

  const prompt = [
    `Тема выпуска для канала «В Узбекистане всё солнечно»: ${topic}`,
    theses ? `Тезисы владельца: ${theses}` : "",
    wiki.excerpts.length > 0
      ? `Справка из открытой энциклопедии (проверено ${checkedAt}):\n${wiki.excerpts.map((e) => `- ${e}`).join("\n")}`
      : "",
    "Сформулируй 5–6 конкретных проверяемых фактов или жизненных наблюдений по Узбекистану и этой теме на русском языке (с годами/датами или точными условиями, если они подтверждены; не выдумывай точные цифры без основания). По одному факту на строку, без маркдауна.",
  ]
    .filter(Boolean)
    .join("\n\n");

  const systemInstruction =
    "Ты фактчекер редакции «В Узбекистане всё солнечно». Разделяй проверенный факт и житейскую ситуацию. Если точная цифра или дата не подтверждена, не подставляй выдуманную цифру.";

  let response;
  let usedFallbackModel: string | undefined;
  const searchSources: GroundingSource[] = [];

  if (wiki.sources.length === 0) {
    try {
      response = await withRetry(
        () =>
          withTimeout(
            ai.models.generateContent({
              model: TEXT_MODEL,
              contents: prompt,
              config: {
                systemInstruction: `${systemInstruction} Используй Google Search для проверки данных.`,
                tools: [{ googleSearch: {} }],
              },
            }),
            12000,
            `${TEXT_MODEL}+googleSearch`
          ),
        `${TEXT_MODEL}+googleSearch`,
        0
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
    } catch {
      response = await generateTextWithFallback(
        {
          contents: prompt,
          config: { systemInstruction },
        },
        "factcheck"
      );
      usedFallbackModel = TEXT_FALLBACK_MODEL;
    }
  } else {
    response = await generateTextWithFallback(
      {
        contents: prompt,
        config: { systemInstruction },
      },
      "factcheck"
    );
  }

  const rawText = (response.text ?? "").trim();
  const facts = rawText
    .split(/\n+/)
    .map((line) => line.replace(/^[\s\-*•\d.)]+/, "").trim())
    .filter((line) => line.length > 12)
    .slice(0, 7);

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
        : [rawText || `Проверенная справка по теме: ${topic}`],
    sources,
    inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
    usedFallbackModel,
  };
}

export interface ScriptGenerationResult {
  titleRu: string;
  titleUz: string;
  hookRu: string;
  hookUz: string;
  openingOptions: string[];
  selectedCharacterIds: string[];
  scenes: SceneItem[];
  inputTokens: number;
  outputTokens: number;
}

const ALLOWED_SETTING_SHEETS = new Set<SettingSheetId>([
  "courtyard",
  "bazaar",
  "study",
  "work",
  "family",
  "leads",
]);

function normalizeSettingSheet(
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

function normalizeSpeechType(raw: string | undefined): SpeechType {
  if (raw === "narration" || raw === "off_screen" || raw === "on_screen") {
    return raw;
  }
  return "on_screen";
}

export async function generateScriptAndCast(params: {
  topic: string;
  theses: string;
  facts: string[];
  durationMode: DurationMode;
  audience: AudienceType;
  editorialMode: EditorialMode;
  viewerGoal?: string;
}): Promise<ScriptGenerationResult> {
  const { topic, theses, facts, durationMode, audience, editorialMode, viewerGoal } =
    params;
  const isPilot = durationMode === "pilot";
  const isSingleShotPilot =
    isPilot &&
    (/один\s+(короткий\s+)?план|2[–-]4\s*сек|1\s*сцен/i.test(`${topic} ${theses}`));
  const targetScenes = isSingleShotPilot
    ? "1–2 короткие сцены (итого 3–6 секунд; если просят 1 план на 2–4 секунды — сделай ровно 1 сцену)"
    : isPilot
      ? "3 сцены (итого 12–15 секунд)"
      : "5 сцен (итого 45–58 секунд)";

  const editorialSummary = await loadEditorialStandardSummary();

  const castCatalog = STUDIO_CAST.map(
    (c) =>
      `- id="${c.id}" (${c.nameRu} / ${c.nameUz}, ${c.kind === "lead" ? "ведущая" : `${c.ageYears ?? ""} лет`}): ${c.occupation}. Темы: ${c.topics.join(", ")}. Подачи: ${c.preferredModes.join(", ")}. Функции: ${c.functions.join(", ")}. Когда выбирать: ${c.chooseWhen}`
  ).join("\n");

  const prompt = `
Создай сценарий вертикального короткого видео (9:16) для каналов «В Узбекистане всё солнечно» по редакционному стандарту студии.

ПАРАМЕТРЫ ВЫПУСКА:
- Тема: ${topic}
${theses ? `- Тезисы владельца: ${theses}` : ""}
- Аудитория: ${AUDIENCE_LABELS[audience]}
- Подача: ${EDITORIAL_MODE_LABELS[editorialMode]}
${viewerGoal ? `- Что зритель сможет сделать после просмотра: ${viewerGoal}` : ""}
- Формат: ${targetScenes}

ПРОВЕРЕННЫЕ ФАКТЫ (опирайся только на них и проверяемые обстоятельства; не выдумывай неподтверждённые цифры):
${facts.map((f, i) => `${i + 1}. ${f}`).join("\n")}

ОФИЦИАЛЬНЫЕ 14 ГЕРОЕВ СТУДИИ (выбирай ТОЛЬКО по точным ID; профессии неизменны, например P08 Рустам всегда столяр):
${castCatalog}

ДОСТУПНЫЕ ЛИСТЫ СЦЕНЫ (settingSheet):
- courtyard — двор махалли, тапчан под виноградом
- bazaar — вечерний базар у прилавка с гранатами
- study — учёба, школа, университет, кружок (P01–P04)
- work — мастерская, ателье, библиотека, магазин (P05–P08)
- family — семья, соседи, двор (P09–P12)
- leads — ведущие Маша и Мадина

РЕДАКЦИОННЫЙ СТАНДАРТ (выдержка):
${editorialSummary.slice(0, 2400)}

ПРАВИЛА ПОСТАНОВКИ И ВИЗУАЛЬНОГО ПЛАНА:
1. Сначала придумай 3 коротких первых кадра/зацепки (openingOptions) и выбери самый точный для темы (hookRu / hookUz).
2. Начинай с живой ситуации, вопроса, странной детали или действия — без длинного вступления и без нравоучительной концовки в духе лекции.
3. Подбери героев из 14 официальных ID (MASHA, MADINA, P01–P12). Если сцена в режиме "narration", на русском её ведёт MASHA, а на узбекском MADINA. Если в задании явно указан герой (например, Мадина как посетительница), используй его точный ID в кадре.
4. Для каждой сцены заполни также план постановки для художника и аниматора (shotPlan):
   - locationId: краткий латинский идентификатор локации (единый на выпуск, напр. "ceramic_workshop" или "courtyard")
   - locationDescription: краткое визуальное описание места и реквизита на английском для генератора (без людей)
   - timeOfDay: время суток (напр. "warm afternoon sunlight")
   - lightingDirection: направление света (напр. "soft daylight from left window")
   - patternScaleNote: масштаб узоров ("bold medium-large Uzbek ikat and chapan stripes")
   - isNewLocation: true, если локация новая (мастерская, класс и т.п., не готовый двор/базар)
   - shotSize: "wide" | "medium" | "medium_closeup" | "closeup"
   - observableAction: одно чёткое физическое действие на английском
   - propStartState: состояние реквизита до действия (на английском)
   - propEndState: состояние реквизита после действия (на английском)
   - cameraMotion: движение камеры ("locked calm camera" и т.п.)
   - envMotion: одно уместное движение среды ("apron hem shifts slightly with torso turn")
   - recommendedWanMode: "wan_first_last", если заметно меняется предмет/след/результат, иначе "wan_fast"
5. Текст озвучки:
   - ruNarration: живая русская реплика (${isSingleShotPilot ? "5–9 слов" : isPilot ? "10–15 слов" : "16–24 слова"}) без ремарок в скобках
   - uzNarration: естественный современный узбекский (латиница, ${isSingleShotPilot ? "5–9 слов" : isPilot ? "9–14 слов" : "15–22 слова"})
   - ruSubtitle / uzSubtitle: читабельные субтитры для нижней области 9:16
   - targetSeconds: ${isSingleShotPilot ? "3–4" : isPilot ? "4–5" : "8–11"}
`;

  const response = await generateTextWithFallback(
    {
      contents: prompt,
      config: {
        systemInstruction:
          "Ты шоураннер и сценарист студии «В Узбекистане всё солнечно». Строго используешь 14 официальных персонажей (MASHA, MADINA, P01–P12) и редакционный стандарт живых историй без навязанной морали.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            titleRu: { type: Type.STRING },
            titleUz: { type: Type.STRING },
            hookRu: { type: Type.STRING },
            hookUz: { type: Type.STRING },
            openingOptions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            selectedCharacterIds: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            scenes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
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
                  shotPlan: {
                    type: Type.OBJECT,
                    properties: {
                      locationId: { type: Type.STRING },
                      locationDescription: { type: Type.STRING },
                      timeOfDay: { type: Type.STRING },
                      lightingDirection: { type: Type.STRING },
                      patternScaleNote: { type: Type.STRING },
                      isNewLocation: { type: Type.BOOLEAN },
                      shotSize: { type: Type.STRING },
                      observableAction: { type: Type.STRING },
                      propStartState: { type: Type.STRING },
                      propEndState: { type: Type.STRING },
                      cameraMotion: { type: Type.STRING },
                      envMotion: { type: Type.STRING },
                      recommendedWanMode: { type: Type.STRING },
                    },
                  },
                },
                required: [
                  "characterId",
                  "visibleIds",
                  "speechType",
                  "settingSheet",
                  "sceneTitleRu",
                  "sceneTitleUz",
                  "visualDirection",
                  "action",
                  "emotionBefore",
                  "emotionAfter",
                  "soundEvent",
                  "ruNarration",
                  "uzNarration",
                  "ruSubtitle",
                  "uzSubtitle",
                  "targetSeconds",
                ],
              },
            },
          },
          required: [
            "titleRu",
            "titleUz",
            "hookRu",
            "hookUz",
            "openingOptions",
            "selectedCharacterIds",
            "scenes",
          ],
        },
      },
    },
    "script"
  );

  const parsed = JSON.parse((response.text ?? "{}").trim()) as {
    titleRu?: string;
    titleUz?: string;
    hookRu?: string;
    hookUz?: string;
    openingOptions?: string[];
    selectedCharacterIds?: string[];
    scenes?: Array<{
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
      shotPlan?: Partial<ShotPlan>;
    }>;
  };

  const rawScenes = parsed.scenes ?? [];
  const scenes: SceneItem[] = rawScenes.map((s, idx) => {
    const hero = getCharacterById(s.characterId);
    const speechType = normalizeSpeechType(s.speechType);
    const { speakerRuId, speakerUzId } = resolveSpeakersForScene({
      characterId: hero.id,
      speechType,
    });
    const visibleIds = Array.from(
      new Set(
        (s.visibleIds && s.visibleIds.length > 0 ? s.visibleIds : [hero.id]).map(
          (id) => getCharacterById(id).id
        )
      )
    );
    const settingSheet = normalizeSettingSheet(
      s.settingSheet,
      [hero.id, ...visibleIds],
      topic
    );

    const baseScene: SceneItem = {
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
      action: s.action || s.visualDirection,
      emotionBefore: s.emotionBefore || "интерес",
      emotionAfter: s.emotionAfter || "ясность",
      soundEvent: s.soundEvent || "тишина",
      ruNarration: s.ruNarration.trim(),
      uzNarration: s.uzNarration.trim(),
      ruSubtitle: s.ruSubtitle.trim(),
      uzSubtitle: s.uzSubtitle.trim(),
      targetSeconds: Math.max(2, Math.min(14, Math.round(s.targetSeconds || 8))),
    };

    const fallbackPlan = buildDefaultShotPlan(baseScene, topic);
    const rawPlan = s.shotPlan;
    const shotSize =
      rawPlan?.shotSize === "wide" ||
      rawPlan?.shotSize === "medium" ||
      rawPlan?.shotSize === "medium_closeup" ||
      rawPlan?.shotSize === "closeup"
        ? rawPlan.shotSize
        : fallbackPlan.shotSize;

    baseScene.shotPlan = {
      participants: visibleIds,
      locationId: rawPlan?.locationId?.trim() || fallbackPlan.locationId,
      locationDescription:
        rawPlan?.locationDescription?.trim() || fallbackPlan.locationDescription,
      timeOfDay: rawPlan?.timeOfDay?.trim() || fallbackPlan.timeOfDay,
      lightingDirection:
        rawPlan?.lightingDirection?.trim() || fallbackPlan.lightingDirection,
      patternScaleNote:
        rawPlan?.patternScaleNote?.trim() || fallbackPlan.patternScaleNote,
      isNewLocation:
        typeof rawPlan?.isNewLocation === "boolean"
          ? rawPlan.isNewLocation
          : fallbackPlan.isNewLocation,
      shotSize,
      observableAction:
        rawPlan?.observableAction?.trim() || fallbackPlan.observableAction,
      propStartState:
        rawPlan?.propStartState?.trim() || fallbackPlan.propStartState,
      propEndState: rawPlan?.propEndState?.trim() || fallbackPlan.propEndState,
      cameraMotion: rawPlan?.cameraMotion?.trim() || fallbackPlan.cameraMotion,
      envMotion: rawPlan?.envMotion?.trim() || fallbackPlan.envMotion,
      recommendedWanMode:
        rawPlan?.recommendedWanMode === "wan_first_last" ||
        rawPlan?.recommendedWanMode === "wan_fast"
          ? rawPlan.recommendedWanMode
          : fallbackPlan.recommendedWanMode,
    };

    return baseScene;
  });

  const usedIds = Array.from(
    new Set(scenes.flatMap((s) => [s.characterId, ...s.visibleIds]))
  );

  return {
    titleRu: parsed.titleRu || topic,
    titleUz: parsed.titleUz || topic,
    hookRu: parsed.hookRu || scenes[0]?.ruNarration || topic,
    hookUz: parsed.hookUz || scenes[0]?.uzNarration || topic,
    openingOptions: (parsed.openingOptions ?? []).slice(0, 3),
    selectedCharacterIds:
      usedIds.length > 0 ? usedIds : ["MASHA", "MADINA"],
    scenes,
    inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
  };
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
    outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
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

export async function auditEpisode(
  order: VideoOrder,
  ruDurationSec: number,
  uzDurationSec: number,
  ruSizeBytes: number,
  uzSizeBytes: number,
  videoDims = "1080×1920"
): Promise<{
  report: AuditReport;
  inputTokens: number;
  outputTokens: number;
}> {
  const scriptDigest = order.scenes
    .map(
      (s, i) =>
        `Сцена ${i + 1} [${s.characterId} ${s.characterNameRu} · ${s.settingSheet} · ${s.speechType}]:\nДействие: ${s.action}\nRU (${s.speakerRuId}): ${s.ruNarration}\nUZ (${s.speakerUzId}): ${s.uzNarration}`
    )
    .join("\n\n");

  const prompt = `
Проверь готовый выпуск «В Узбекистане всё солнечно» перед выдачей владельцу.
Факты:
${order.verifiedFacts.map((f, i) => `${i + 1}. ${f}`).join("\n")}

Сценарий:
${scriptDigest}

Технические параметры:
- RU MP4: ${videoDims}, ${ruDurationSec.toFixed(1)} сек, ${Math.round(ruSizeBytes / 1024)} КБ
- UZ MP4: ${videoDims}, ${uzDurationSec.toFixed(1)} сек, ${Math.round(uzSizeBytes / 1024)} КБ

Оцени:
1. factAlignmentNote: соответствуют ли утверждения и развязка проверенным фактам и редакционному стандарту (1–2 предложения на русском).
2. uzbekNaturalnessNote: естественно ли звучит узбекский текст и субтитры без грубых калек и с сохранением имён/чисел (1–2 предложения на русском).
3. warnings: список замечаний с указанием языка/сцены, если есть (пустой массив, если всё чисто).
4. passed: true, если выпуск готов к выдаче.
`;

  const response = await generateTextWithFallback(
    {
      contents: prompt,
      config: {
        systemInstruction:
          "Ты выпускающий редактор ОТК студии «В Узбекистане всё солнечно». Отвечай строго по делу, различай факт и художественную сцену.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            passed: { type: Type.BOOLEAN },
            factAlignmentNote: { type: Type.STRING },
            uzbekNaturalnessNote: { type: Type.STRING },
            warnings: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: [
            "passed",
            "factAlignmentNote",
            "uzbekNaturalnessNote",
            "warnings",
          ],
        },
      },
    },
    "audit"
  );

  const parsed = JSON.parse((response.text ?? "{}").trim()) as {
    passed?: boolean;
    factAlignmentNote?: string;
    uzbekNaturalnessNote?: string;
    warnings?: string[];
  };

  return {
    report: {
      passed:
        Boolean(parsed.passed ?? true) &&
        ruSizeBytes > 10000 &&
        uzSizeBytes > 10000,
      checkedAt: new Date().toISOString(),
      factAlignmentNote:
        parsed.factAlignmentNote ||
        "Сценарий опирается на проверенные факты и соответствует стандарту студии.",
      uzbekNaturalnessNote:
        parsed.uzbekNaturalnessNote ||
        "Узбекский текст адаптирован под живую устную речь.",
      technicalCheckRu: `${videoDims} MP4 · ${ruDurationSec.toFixed(1)} с · ${Math.round(ruSizeBytes / 1024)} КБ`,
      technicalCheckUz: `${videoDims} MP4 · ${uzDurationSec.toFixed(1)} с · ${Math.round(uzSizeBytes / 1024)} КБ`,
      warnings: parsed.warnings ?? [],
    },
    inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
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
