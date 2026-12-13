import { randomUUID } from "node:crypto";
// Azure Speech voices for the studio (REST, no SDK).
//
// Why: Gemini TTS shares five voices among 14 heroes; Azure gives every hero
// a voice of their own that speaks both Russian and Uzbek (multilingual HD
// voices), and the hosts get native voices (uz-UZ-MadinaNeural, ru-RU-…).
//
// Azure's classic voices do not read free-text directions the way Gemini
// does, so a small "voice director" turns the script's delivery note
// ("surprised, half-laughing") into SSML: pace, pitch, loudness and pauses.
// HD voices pick the intonation from the text themselves; they get pauses
// only (prosody on them is not relied upon).
//
// Config (names only; values live in the environment):
//   AZURE_SPEECH_KEY    — key of the Speech resource (in the cloud session the
//                         proxy injects it: any placeholder works);
//   AZURE_SPEECH_REGION — e.g. switzerlandwest;
//   TTS_PROVIDER        — auto (default: Azure when configured, else Gemini),
//                         azure, gemini.
// Visemes and word timings need the WebSocket API, which the cloud proxy does
// not pass (checked 2026-12-11), so they are not used here.

export type AzureVoice = {
  name: string; // Azure ShortName
  hd?: boolean; // Dragon HD: intonation from context, no prosody
  pitch?: string; // base shift for this hero, e.g. "+10%" (classic voices only)
  rate?: string; // base pace, e.g. "+5%"
  why: string; // why this voice fits the hero (for the owner)
};

/** One voice per hero for both languages, except the hosts (native voices). */
export const AZURE_VOICES: Record<string, { ru: AzureVoice; uz: AzureVoice }> = (() => {
  const both = (v: AzureVoice) => ({ ru: v, uz: v });
  const hd = (name: string, why: string): AzureVoice => ({ name, hd: true, why });
  return {
    MASHA: {
      ru: { name: "ru-RU-SvetlanaNeural", why: "ведущая RU: родной русский голос, одобрен владельцем как временный" },
      uz: { name: "uz-UZ-MadinaNeural", why: "Маша по-узбекски не говорит; на всякий случай — родной узбекский" },
    },
    MADINA: {
      ru: { name: "ru-RU-DariyaNeural", why: "Мадина по-русски не говорит; на всякий случай — родной русский" },
      uz: { name: "uz-UZ-MadinaNeural", why: "ведущая UZ: родной узбекский голос, одобрен владельцем как временный" },
    },
    P01: both(hd("en-US-Phoebe:DragonHDLatestNeural", "16 лет, тихая: молодой голос (youthful)")),
    P02: both(hd("en-GB-Ollie:DragonHDLatestNeural", "17 лет, живой: молодой тёплый мужской (cheerful, casual)")),
    P03: both(hd("en-US-Evelyn:DragonHDLatestNeural", "21 год, чёткая и быстрая: youthful, crisp")),
    P04: both(hd("en-US-Andrew:DragonHDLatestNeural", "23 года, энергичный: confident, casual, warm")),
    P05: both(hd("en-US-Ava:DragonHDLatestNeural", "29 лет, тёплая и тихая: pleasant, caring")),
    P06: both(hd("en-US-Brian:DragonHDLatestNeural", "35 лет, мягкий баритон: sincere, calm")),
    P07: both(hd("en-US-Aria:DragonHDLatestNeural", "43 года, полный голос, напор: confident, warm")),
    P08: both(hd("en-US-Adam:DragonHDLatestNeural", "51 год, низкий и сухой: deep")),
    P09: both(hd("en-US-Serena:DragonHDLatestNeural", "68 лет, тёплый низкий: mature (пожилых HD-голосов нет)")),
    P10: both(hd("en-US-Steffan:DragonHDLatestNeural", "70 лет, ровный и тихий: mature (пожилых HD-голосов нет)")),
    P11: both({ name: "zh-CN-XiaoyouMultilingualNeural", why: "9 лет, девочка: детский голос, говорит по-русски и по-узбекски" }),
    P12: both({ name: "en-US-DustinMultilingualNeural", pitch: "+12%", rate: "+6%", why: "10 лет, мальчик: детских мужских нет — молодой голос, выше и быстрее" }),
    // второй план: женщины, по возрасту
    UN03: both(hd("en-US-Tessa:DragonHDLatestNeural", "20 лет, студентка")),
    UN01: both(hd("en-US-Tiana:DragonHDLatestNeural", "21 год, однокурсница")),
    UN05: both(hd("zh-CN-Xiaochen:DragonHDLatestNeural", "21 год: friendly, casual, upbeat")),
    MK06: both(hd("en-US-Nova:DragonHDLatestNeural", "24 года, девушка на базаре")),
    ST03: both(hd("fr-FR-Vivienne:DragonHDLatestNeural", "24 года, прохожая")),
    G01: both(hd("en-GB-Ada:DragonHDLatestNeural", "26 лет, посетительница")),
    OF04: both(hd("en-US-Bree:DragonHDLatestNeural", "29 лет, коллега: sincere, calm")),
    MK01: both(hd("it-IT-Isabella:DragonHDLatestNeural", "34 года, продавщица: тёплая, живая")),
    MK03: both(hd("es-ES-Ximena:DragonHDLatestNeural", "34 года, покупательница")),
    OF01: both(hd("en-US-Jane:DragonHDLatestNeural", "34 года, сотрудница")),
    MK05: both(hd("pt-BR-Thalita:DragonHDLatestNeural", "38 лет: confident, warm")),
    G03: both(hd("en-GB-Sonia:DragonHDLatestNeural", "42 года, соседка")),
    G05: both(hd("fr-CA-Sylvie:DragonHDLatestNeural", "50 лет, жительница махалли")),
    // второй план: мужчины, по возрасту
    UN04: both(hd("en-US-Tyler:DragonHDLatestNeural", "21 год, студент в очках")),
    UN02: both(hd("en-US-Jimmie:DragonHDLatestNeural", "22 года, однокурсник")),
    UN06: both(hd("en-US-Juno:DragonHDLatestNeural", "22 года, студент")),
    G02: both(hd("ja-JP-Masaru:DragonHDLatestNeural", "26 лет, посетитель: bright, warm")),
    MK02: both(hd("fr-FR-Remy:DragonHDLatestNeural", "26 лет, покупатель")),
    ST01: both(hd("it-IT-Alessio:DragonHDLatestNeural", "28 лет, прохожий")),
    OF03: both(hd("en-GB-Ryan:DragonHDLatestNeural", "29 лет, сотрудник")),
    G04: both(hd("en-US-Vance:DragonHDLatestNeural", "32 года, сосед")),
    OF02: both(hd("de-DE-Florian:DragonHDLatestNeural", "50 лет, коллега")),
    G06: both(hd("es-ES-Tristan:DragonHDLatestNeural", "53 года, житель махалли")),
    // пожилые второго плана: обычные голоса, чтобы работали высота и темп
    ST02: both({ name: "zh-CN-XiaoyuMultilingualNeural", why: "51 год, прохожая: deep, confident" }),
    G07: both({ name: "en-US-LolaMultilingualNeural", pitch: "-6%", rate: "-6%", why: "70 лет, пожилая соседка: sincere, calm, warm; ниже и медленнее" }),
    MK04: both({ name: "fr-FR-LucienMultilingualNeural", pitch: "-6%", rate: "-5%", why: "68 лет, пожилой покупатель: warm, formal; ниже и медленнее" }),
    ST04: both({ name: "it-IT-MarcelloMultilingualNeural", pitch: "-6%", rate: "-5%", why: "67 лет, пожилой прохожий: friendly, warm; ниже и медленнее" }),
    G08: both({ name: "en-US-LewisMultilingualNeural", pitch: "-8%", rate: "-6%", why: "73 года, пожилой сосед: formal, confident; ниже и медленнее" }),
  };
})();

/** Spare voices for episode guests, by gender and age band; first free one wins. */
const GUEST_POOL: Record<"female" | "male", Record<"child" | "young" | "adult" | "elder", AzureVoice[]>> = {
  female: {
    child: [{ name: "zh-CN-XiaoshuangMultilingualNeural", why: "детский голос" }],
    young: [{ name: "en-US-Emma:DragonHDLatestNeural", hd: true, why: "молодой" }, { name: "en-US-NancyMultilingualNeural", why: "молодой" }],
    adult: [{ name: "en-US-Jenny:DragonHDLatestNeural", hd: true, why: "взрослый" }, { name: "de-DE-Seraphina:DragonHDLatestNeural", hd: true, why: "взрослый" }],
    elder: [{ name: "en-US-CoraMultilingualNeural", pitch: "-6%", rate: "-4%", why: "зрелый, ниже" }],
  },
  male: {
    child: [{ name: "en-US-DustinMultilingualNeural", pitch: "+15%", rate: "+6%", why: "молодой, выше" }],
    young: [{ name: "en-US-Davis:DragonHDLatestNeural", hd: true, why: "молодой спокойный" }, { name: "it-IT-GiuseppeMultilingualNeural", why: "youthful" }],
    adult: [{ name: "en-US-ChristopherMultilingualNeural", why: "deep, warm" }, { name: "en-US-SamuelMultilingualNeural", why: "expressive" }],
    elder: [{ name: "en-US-DerekMultilingualNeural", pitch: "-8%", rate: "-4%", why: "зрелый, ниже" }],
  },
};

export function azureConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.AZURE_SPEECH_KEY?.trim() && env.AZURE_SPEECH_REGION?.trim());
}

/** Which engine voices the studio: TTS_PROVIDER=azure|gemini, auto by default. */
export function ttsProvider(env: NodeJS.ProcessEnv = process.env): "azure" | "gemini" {
  const p = (env.TTS_PROVIDER ?? "auto").trim().toLowerCase();
  if (p === "gemini") return "gemini";
  if (p === "azure") return "azure";
  return azureConfigured(env) ? "azure" : "gemini";
}

/** Voice of a speaker: the hero's own, else a guest voice by gender and age not used in this episode. */
export function azureVoiceFor(
  speakerId: string,
  language: "ru" | "uz",
  guest?: { gender: "female" | "male"; ageYears?: number },
  used: Set<string> = new Set(),
): AzureVoice {
  const own = AZURE_VOICES[speakerId]?.[language];
  if (own) return own;
  const g = guest ?? { gender: "male" as const, ageYears: 35 };
  const age = g.ageYears ?? 35;
  const band = age < 13 ? "child" : age < 25 ? "young" : age < 55 ? "adult" : "elder";
  const pool = GUEST_POOL[g.gender];
  const heroes = new Set(Object.values(AZURE_VOICES).flatMap((v) => [v.ru.name, v.uz.name]));
  const order = [...pool[band], ...Object.values(pool).flat()];
  return order.find((v) => !used.has(v.name) && !heroes.has(v.name)) ?? order[0];
}

// ---- voice director: delivery note → SSML -------------------------------

export type Prosody = { rate: number; pitch: number; volume: number; leadBreakMs: number };

const RULES: Array<{ re: RegExp; d: Partial<Prosody> }> = [
  { re: /\b(surpris|amazed|astonish|shock)/, d: { rate: 6, pitch: 8 } },
  { re: /\b(excit|thrill|eager|enthusias|delight|joy|happy|cheer|playful|laugh|giggl)/, d: { rate: 8, pitch: 6, volume: 5 } },
  { re: /\b(angry|annoy|irritat|firm|stern|indignant|insist)/, d: { rate: 4, pitch: -2, volume: 10 } },
  { re: /\b(sad|sorry|regret|tired|weary|disappoint|upset)/, d: { rate: -10, pitch: -5, volume: -8 } },
  { re: /\b(calm|soft|gentle|warm|tender|patient|reassur|sooth)/, d: { rate: -5, pitch: -2, volume: -4 } },
  { re: /\b(quiet|hush|whisper|secret|confid)/, d: { rate: -6, volume: -20 } },
  { re: /\b(hesita|unsure|uncertain|shy|embarrass|awkward|thought)/, d: { rate: -8, leadBreakMs: 250 } },
  { re: /\b(proud|confident|sure|decisive)/, d: { rate: 2, pitch: 2, volume: 6 } },
  { re: /\b(fast|quick|hurr|rush|urgent)/, d: { rate: 12 } },
  { re: /\b(slow|deliberate|measured)/, d: { rate: -10 } },
  { re: /\b(loud|shout|call(ing)? out|exclaim)/, d: { volume: 18, pitch: 4 } },
];

/** Prosody for a delivery note; each matching rule adds, totals are clamped. */
export function prosodyFor(delivery: string | undefined): Prosody {
  const p: Prosody = { rate: 0, pitch: 0, volume: 0, leadBreakMs: 0 };
  const d = (delivery ?? "").toLowerCase();
  if (!d) return p;
  for (const r of RULES) {
    if (!r.re.test(d)) continue;
    p.rate += r.d.rate ?? 0;
    p.pitch += r.d.pitch ?? 0;
    p.volume += r.d.volume ?? 0;
    p.leadBreakMs = Math.max(p.leadBreakMs, r.d.leadBreakMs ?? 0);
  }
  const clamp = (v: number, a: number) => Math.max(-a, Math.min(a, v));
  return { rate: clamp(p.rate, 20), pitch: clamp(p.pitch, 12), volume: clamp(p.volume, 30), leadBreakMs: p.leadBreakMs };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const pct = (n: number) => `${n >= 0 ? "+" : ""}${Math.round(n)}%`;
const addPct = (base: string | undefined, n: number) => pct((base ? parseFloat(base) : 0) + n);

/** Natural pauses from punctuation: dash, ellipsis, comma before a turn. */
export function withPauses(text: string): string {
  return esc(text.trim())
    .replace(/\s*(…|\.\.\.)\s*/g, ' <break time="350ms"/> ')
    .replace(/\s+[—–]\s+/g, ' <break time="220ms"/> ')
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** SSML for one line. */
export function buildSsml(text: string, language: "ru" | "uz", voice: AzureVoice, delivery?: string): string {
  const lang = language === "ru" ? "ru-RU" : "uz-UZ";
  const body = withPauses(text);
  const p = prosodyFor(delivery);
  const lead = p.leadBreakMs ? `<break time="${p.leadBreakMs}ms"/>` : "";
  // Multilingual and HD voices speak the language named by <lang>.
  const native = voice.name.startsWith(`${lang}-`);
  const inLang = (s: string) => (native ? s : `<lang xml:lang="${lang}">${s}</lang>`);
  let inner: string;
  if (voice.hd) {
    inner = inLang(lead + body);
  } else {
    const rate = addPct(voice.rate, p.rate);
    const pitch = addPct(voice.pitch, p.pitch);
    const volume = pct(p.volume);
    inner = inLang(`<prosody rate="${rate}" pitch="${pitch}" volume="${volume}">${lead}${body}</prosody>`);
  }
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${lang}"><voice name="${voice.name}">${inner}</voice></speak>`;
}

export class AzureTtsError extends Error {
  /** retryable: worth asking again (busy, server error); retryAfterMs: the service's own wait. */
  constructor(message: string, readonly retryable = false, readonly retryAfterMs?: number) {
    super(message);
  }
}

/** One line through Azure REST. Returns a 24 kHz mono 16-bit WAV. */
export async function synthesizeAzure(
  ssml: string,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<Buffer> {
  const region = env.AZURE_SPEECH_REGION?.trim();
  const key = env.AZURE_SPEECH_KEY?.trim();
  if (!region || !key) throw new AzureTtsError("Azure Speech не настроен (нужны AZURE_SPEECH_KEY и AZURE_SPEECH_REGION).");
  // A busy or briefly failing service (429, 5xx, timeout) is asked again
  // before giving up: one refused line used to drop straight to the backup
  // engine, and without a backup key the whole order stopped.
  const waits = [1_000, 3_000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await synthesizeAzureOnce(ssml, region, key, fetchImpl);
    } catch (err) {
      const retryable = err instanceof AzureTtsError ? err.retryable : true;
      if (!retryable || attempt >= waits.length) throw err;
      const after = err instanceof AzureTtsError && err.retryAfterMs !== undefined ? Math.min(10_000, err.retryAfterMs) : waits[attempt];
      await new Promise((r) => setTimeout(r, after));
    }
  }
}

async function synthesizeAzureOnce(ssml: string, region: string, key: string, fetchImpl: typeof fetch): Promise<Buffer> {
  const r = await fetchImpl(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": key,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "riff-24khz-16bit-mono-pcm",
      "User-Agent": "sunny-studio",
    },
    body: ssml,
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) {
    const detail = (await r.text().catch(() => "")).slice(0, 200);
    const retryAfter = Number(r.headers.get("retry-after"));
    throw new AzureTtsError(
      `Azure Speech: HTTP ${r.status}${detail ? ` — ${detail}` : ""}`,
      r.status === 429 || r.status >= 500,
      Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter * 1000 : undefined,
    );
  }
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 1000 || buf.subarray(0, 4).toString("ascii") !== "RIFF") throw new AzureTtsError("Azure Speech вернул не WAV.");
  return buf;
}

// ---- Exact word times (Azure WordBoundary) -------------------------------
// The REST endpoint returns sound only. The same voices over the service's
// WebSocket return each word's offset in the audio (WordBoundary), so
// captions, stamps, figures and sprite switches land on the spoken word
// instead of an estimate from pauses (owner: the estimate drifted 0.1–0.2 s).

/** The part of a WebSocket the client needs; a test or the simulator passes its own. */
export interface SpeechSocket {
  binaryType: string;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(): void;
}
export type SpeechSocketFactory = (url: string, headers: Record<string, string>) => SpeechSocket;

const defaultSocket: SpeechSocketFactory = (url, headers) =>
  new (globalThis as unknown as { WebSocket: new (u: string, o: unknown) => SpeechSocket }).WebSocket(url, { headers });

const TICKS = 10_000_000; // Azure offsets are in 100 ns

function wsMessage(path: string, contentType: string, body: string, requestId: string): string {
  return `Path: ${path}\r\nX-RequestId: ${requestId}\r\nX-Timestamp: ${new Date().toISOString()}\r\nContent-Type: ${contentType}\r\n\r\n${body}`;
}

/** Headers and body of a text frame. */
export function parseTextFrame(frame: string): { path: string; body: string } {
  const at = frame.indexOf("\r\n\r\n");
  const head = at >= 0 ? frame.slice(0, at) : frame;
  return { path: /^Path:\s*(.+)$/im.exec(head)?.[1].trim().toLowerCase() ?? "", body: at >= 0 ? frame.slice(at + 4) : "" };
}

/** Path and audio of a binary frame: 2 bytes header length (big-endian), the header, the audio. */
export function parseBinaryFrame(buf: Buffer): { path: string; audio: Buffer } {
  if (buf.length < 2) return { path: "", audio: Buffer.alloc(0) };
  const n = buf.readUInt16BE(0);
  const head = buf.subarray(2, 2 + n).toString("utf8");
  return { path: /^Path:\s*(.+)$/im.exec(head)?.[1].trim().toLowerCase() ?? "", audio: buf.subarray(2 + n) };
}

/** Word boundaries of one audio.metadata body, seconds. */
export function wordBoundaries(body: string): Array<{ text: string; t0: number; t1: number }> {
  try {
    const meta = JSON.parse(body)?.Metadata ?? [];
    return meta
      .filter((m: any) => m?.Type === "WordBoundary" && Number.isFinite(m?.Data?.Offset))
      .map((m: any) => ({
        text: String(m.Data.text?.Text ?? ""),
        t0: m.Data.Offset / TICKS,
        t1: (m.Data.Offset + (m.Data.Duration ?? 0)) / TICKS,
      }))
      .filter((b: { text: string }) => b.text && String(b.text).length);
  } catch {
    return [];
  }
}

/** 24 kHz mono 16-bit WAV around raw PCM. */
export function pcmToWav(pcm: Buffer, rate = 24000): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/**
 * One line through Azure's WebSocket: the same WAV as synthesizeAzure plus
 * the time of every word. Throws on any failure; the caller then uses REST
 * and measures the words from the pauses.
 */
export async function synthesizeAzureWithWords(
  ssml: string,
  env: NodeJS.ProcessEnv = process.env,
  connect: SpeechSocketFactory = defaultSocket,
  timeoutMs = 30_000,
): Promise<{ audio: Buffer; boundaries: Array<{ text: string; t0: number; t1: number }> }> {
  const region = env.AZURE_SPEECH_REGION?.trim();
  const key = env.AZURE_SPEECH_KEY?.trim();
  if (!region || !key) throw new AzureTtsError("Azure Speech не настроен (нужны AZURE_SPEECH_KEY и AZURE_SPEECH_REGION).");
  const rid = randomUUID().replace(/-/g, "");
  const url = `wss://${region}.tts.speech.microsoft.com/cognitiveservices/websocket/v1?X-ConnectionId=${randomUUID().replace(/-/g, "")}`;
  return await new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const boundaries: Array<{ text: string; t0: number; t1: number }> = [];
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* already closed */ }
      if (err) return reject(err);
      const pcm = Buffer.concat(chunks);
      if (pcm.length < 1000) return reject(new AzureTtsError("Azure Speech (WebSocket) не вернул звук."));
      resolve({ audio: pcmToWav(pcm), boundaries });
    };
    const timer = setTimeout(() => finish(new AzureTtsError("Azure Speech (WebSocket): нет ответа", true)), timeoutMs);
    const ws = connect(url, { "Ocp-Apim-Subscription-Key": key, "User-Agent": "sunny-studio" });
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      ws.send(wsMessage("speech.config", "application/json", JSON.stringify({
        context: { system: { name: "SpeechSDK", version: "1.0", build: "JavaScript", lang: "JavaScript" }, os: { platform: "Node", name: "sunny-studio", version: "1" } },
      }), rid));
      ws.send(wsMessage("synthesis.context", "application/json", JSON.stringify({
        synthesis: { audio: { metadataOptions: { wordBoundaryEnabled: true, sentenceBoundaryEnabled: false, punctuationBoundaryEnabled: false }, outputFormat: "raw-24khz-16bit-mono-pcm" } },
      }), rid));
      ws.send(wsMessage("ssml", "application/ssml+xml", ssml, rid));
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        const { path, body } = parseTextFrame(ev.data);
        if (path === "audio.metadata") boundaries.push(...wordBoundaries(body));
        else if (path === "turn.end") finish();
        return;
      }
      const buf = Buffer.isBuffer(ev.data) ? ev.data : Buffer.from(ev.data as ArrayBuffer);
      const { path, audio } = parseBinaryFrame(buf);
      if (path === "audio" && audio.length) chunks.push(audio);
    };
    ws.onerror = () => finish(new AzureTtsError("Azure Speech (WebSocket): ошибка соединения", true));
    ws.onclose = (ev) => finish(done ? undefined : new AzureTtsError(`Azure Speech (WebSocket) закрыл соединение${ev?.code ? ` (${ev.code}${ev.reason ? `: ${String(ev.reason).slice(0, 120)}` : ""})` : ""}`, true));
  });
}
