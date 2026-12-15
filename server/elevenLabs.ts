// ElevenLabs: the series voices (the owner gives the key and the voice_ids
// later). Two jobs, each switched on by one environment value:
//  - synthesizeBrollVoice: Eleven v4 text-to-speech for every off-screen line
//    over a Wan 2.2 b-roll; the b-roll is then cut to the recording's length;
//  - convertMagiVoice: Speech-to-Speech (Voice Changer) of a finished MAGI-2
//    talking clip's own track into the hero's series voice — same timing,
//    so the lips stay in sync.
// Until a hero's voice_id and the key are set, nothing here is called: the
// talking clips keep MAGI-2's own voice and the b-roll slots are marked
// "pending_elevenlabs" (silent slot + caption in the cut). No error, no spend.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { CastId, Language } from "./types.js";
import { CAST, voiceIdOf } from "./castRegistry.js";

const run = promisify(execFile);

export const ELEVENLABS_API = "https://api.elevenlabs.io/v1";
/** Eleven v4 (model_id "eleven_v4"); ELEVENLABS_TTS_MODEL changes it. */
export const DEFAULT_TTS_MODEL = "eleven_v4";
/** Speech-to-Speech model; ELEVENLABS_STS_MODEL changes it. */
export const DEFAULT_STS_MODEL = "eleven_multilingual_sts_v2";
export const ELEVENLABS_ENV = ["ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_KEEPER", "ELEVENLABS_VOICE_DAUGHTER", "ELEVENLABS_VOICE_MECHANIC"] as const;

export interface ElevenLabsConfig {
  hasKey: boolean;
  voices: Record<CastId, string | undefined>;
  ttsModel: string;
  stsModel: string;
  /** ISO code sent with TTS only when set (ELEVENLABS_LANGUAGE_CODE); otherwise the model detects the language. */
  languageCode?: string;
  /** STS of MAGI clips: on when the key and the hero's voice are set; ELEVENLABS_STS=off keeps MAGI's own voice. */
  stsOn: boolean;
}

export function elevenLabsConfig(env: NodeJS.ProcessEnv = process.env): ElevenLabsConfig {
  return {
    hasKey: Boolean(env.ELEVENLABS_API_KEY?.trim()),
    voices: { keeper: voiceIdOf("keeper", env), daughter: voiceIdOf("daughter", env), mechanic: voiceIdOf("mechanic", env) },
    ttsModel: env.ELEVENLABS_TTS_MODEL?.trim() || DEFAULT_TTS_MODEL,
    stsModel: env.ELEVENLABS_STS_MODEL?.trim() || DEFAULT_STS_MODEL,
    languageCode: env.ELEVENLABS_LANGUAGE_CODE?.trim() || undefined,
    stsOn: !/^(0|off|false|no)$/i.test(env.ELEVENLABS_STS?.trim() ?? ""),
  };
}

/** Whether a hero can be voiced now, and if not, the owner-readable reason. */
export function voiceSlot(id: CastId, env: NodeJS.ProcessEnv = process.env): { ready: boolean; voiceId?: string; reason?: string } {
  const c = elevenLabsConfig(env);
  const voiceId = c.voices[id];
  if (!c.hasKey) return { ready: false, reason: "нет ELEVENLABS_API_KEY" };
  if (!voiceId) return { ready: false, reason: `нет ${CAST[id].voiceEnv}` };
  return { ready: true, voiceId };
}

export class ElevenLabsError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "ElevenLabsError";
  }
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

function key(env: NodeJS.ProcessEnv): string {
  const k = env.ELEVENLABS_API_KEY?.trim();
  if (!k) throw new ElevenLabsError("ELEVENLABS_API_KEY не задан; озвучка не запускалась.");
  return k;
}

async function saveAudio(res: Response, outPath: string, what: string): Promise<void> {
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 200);
    throw new ElevenLabsError(`ElevenLabs отклонил ${what} (HTTP ${res.status}${body ? `: ${body}` : ""}).`, res.status);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < 512) throw new ElevenLabsError(`ElevenLabs вернул пустой звук (${what}).`);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, bytes);
}

/** The TTS request (pure, tested): URL and JSON body. */
export function ttsRequest(text: string, voiceId: string, config: ElevenLabsConfig): { url: string; body: Record<string, unknown> } {
  return {
    url: `${ELEVENLABS_API}/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    body: { text, model_id: config.ttsModel, ...(config.languageCode ? { language_code: config.languageCode } : {}) },
  };
}

/**
 * Off-screen line of a b-roll in the hero's series voice (Eleven v4). The
 * caller cuts the b-roll to the returned length. Throws when the slot is not
 * ready: callers check voiceSlot first and leave the slot pending.
 */
export async function synthesizeBrollVoice(p: {
  text: string;
  speaker: CastId;
  outPath: string;
  language?: Language;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: FetchLike;
}): Promise<{ path: string; durationSec: number; chars: number; voiceId: string }> {
  const env = p.env ?? process.env;
  const slot = voiceSlot(p.speaker, env);
  if (!slot.ready) throw new ElevenLabsError(`Голос ${p.speaker} не подключён: ${slot.reason}.`);
  const req = ttsRequest(p.text, slot.voiceId!, elevenLabsConfig(env));
  const res = await (p.fetchImpl ?? fetch)(req.url, {
    method: "POST",
    headers: { "xi-api-key": key(env), "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify(req.body),
    signal: AbortSignal.timeout(120_000),
  });
  await saveAudio(res, p.outPath, "озвучку реплики");
  return { path: p.outPath, durationSec: await seconds(p.outPath), chars: [...p.text].length, voiceId: slot.voiceId! };
}

/**
 * MAGI-2's own voice → the hero's series voice (Speech-to-Speech). The
 * clip's track is sent as it is; the answer is fitted to the original length
 * (pad or trim, never stretched), so every syllable stays where the lips are.
 */
export async function convertMagiVoice(p: {
  clipPath: string;
  speaker: CastId;
  outPath: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: FetchLike;
}): Promise<{ path: string; durationSec: number; voiceId: string }> {
  const env = p.env ?? process.env;
  const slot = voiceSlot(p.speaker, env);
  if (!slot.ready) throw new ElevenLabsError(`Голос ${p.speaker} не подключён: ${slot.reason}.`);
  const config = elevenLabsConfig(env);
  const srcWav = `${p.outPath}.src.wav`;
  await run("ffmpeg", ["-y", "-v", "error", "-i", p.clipPath, "-vn", "-ac", "1", "-ar", "44100", srcWav]);
  const original = await seconds(srcWav);
  const form = new FormData();
  form.append("audio", new Blob([new Uint8Array(await fs.readFile(srcWav))], { type: "audio/wav" }), "magi.wav");
  form.append("model_id", config.stsModel);
  form.append("remove_background_noise", "false");
  const res = await (p.fetchImpl ?? fetch)(`${ELEVENLABS_API}/speech-to-speech/${encodeURIComponent(slot.voiceId!)}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": key(env), Accept: "audio/mpeg" },
    body: form,
    signal: AbortSignal.timeout(180_000),
  });
  const raw = `${p.outPath}.raw.mp3`;
  await saveAudio(res, raw, "перекраску голоса");
  await run("ffmpeg", ["-y", "-v", "error", "-i", raw, "-af", `aresample=48000,apad=whole_dur=${original.toFixed(3)}`, "-t", original.toFixed(3), "-ac", "1", p.outPath]);
  await Promise.all([fs.rm(raw, { force: true }), fs.rm(srcWav, { force: true })]);
  return { path: p.outPath, durationSec: original, voiceId: slot.voiceId! };
}

async function seconds(file: string): Promise<number> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  return Number(Number(stdout.trim()).toFixed(3)) || 0;
}
