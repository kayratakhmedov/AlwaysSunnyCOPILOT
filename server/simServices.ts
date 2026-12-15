// Stand-ins for the paid services, for the tests and the free simulation.
// They only replace the network: every check, prompt, cut and caption runs
// in the studio's own code. Pictures are flat ffmpeg colours, b-roll is a
// moving test pattern, a talking clip has air → a tone where the speech is →
// air (as MAGI-2 clips do), ElevenLabs answers with a tone of the line's length.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import type { KeyframeParams, MotionClipParams } from "./waveSpeed.js";
import type { CastId, Language, VisualAssetRecord } from "./types.js";
import type { VoiceBackend } from "./hybridPipeline.js";
import { estimateSpeechSec } from "./hybridScript.js";
import { probeMedia, sha256Hex } from "./media.js";

const run = promisify(execFile);
const ff = (args: string[]) => run("ffmpeg", ["-y", "-v", "error", ...args], { maxBuffer: 32 * 1024 * 1024 });

/** Air MAGI-2 leaves before and after the line (live clips: 0.4–0.9 s). */
export const SIM_AIR_BEFORE = 0.6;
/** Like live MAGI-2 takes, each simulated take speaks at its own level (0.3–0.7 of full scale, from the line). */
export const simTakeVolume = (line: string): number => 0.3 + ([...line].reduce((a, c) => a + c.charCodeAt(0), 0) % 5) / 10;
/** Like ElevenLabs recordings: a little silence before and after the voice. */
export const SIM_TTS_LEAD = 0.2;
export const SIM_TTS_TAIL = 0.15;

export interface SimLog { frames: KeyframeParams[]; clips: MotionClipParams[]; tts: string[]; sts: string[] }

export function simVisualService(opts: { size?: { w: number; h: number }; speechOf?: (prompt: string) => number } = {}) {
  const log: Pick<SimLog, "frames" | "clips"> = { frames: [], clips: [] };
  const { w, h } = opts.size ?? { w: 540, h: 960 };
  const record = async (kind: "start_frame" | "clip", file: string, p: { prompt: string; negativePrompt?: string }, model: string, durationSec?: number): Promise<VisualAssetRecord> => {
    const info = await probeMedia(file);
    return { kind, localPath: file, sha256: sha256Hex(await fs.readFile(file)), width: info.width, height: info.height, durationSec, model, prompt: p.prompt, negativePrompt: p.negativePrompt, source: "simulation", createdAt: new Date().toISOString() };
  };
  return {
    log,
    async generateKeyframe(p: KeyframeParams): Promise<VisualAssetRecord> {
      log.frames.push(p);
      for (const img of p.inputImages) await fs.access(img.path);
      await fs.mkdir(path.dirname(p.destPath), { recursive: true });
      const hue = (log.frames.length * 47) % 360;
      await ff(["-f", "lavfi", "-i", `color=c=0x2E6E8E:s=${w}x${h}`, "-vf", `hue=h=${hue},drawbox=x=iw*0.3:y=ih*0.2:w=iw*0.4:h=ih*0.35:color=0xE9A23B@0.9:t=fill`, "-frames:v", "1", p.destPath]);
      return record("start_frame", p.destPath, p, p.imageModelId ?? "sim-image");
    },
    async generateMotionClip(p: MotionClipParams): Promise<VisualAssetRecord> {
      log.clips.push(p);
      await fs.mkdir(path.dirname(p.destPath), { recursive: true });
      const sec = p.durationSeconds ?? 5;
      if (p.withAudio) {
        const line = /saying exactly: "([^"]*)"/.exec(p.prompt)?.[1] ?? "";
        const speech = Math.min(sec - SIM_AIR_BEFORE - 0.2, opts.speechOf?.(line) ?? estimateSpeechSec(line, "uz"));
        await ff(["-loop", "1", "-i", p.startFramePath, "-f", "lavfi", "-i", `sine=frequency=210:duration=${speech.toFixed(3)}:sample_rate=48000`,
          "-filter_complex", `[1:a]volume=${simTakeVolume(line)},adelay=${Math.round(SIM_AIR_BEFORE * 1000)}:all=1,apad=whole_dur=${sec}[a];[0:v]scale=${w}:${h},zoompan=z='1+0.0015*in':d=1:s=${w}x${h}:fps=30,format=yuv420p[v]`,
          "-map", "[v]", "-map", "[a]", "-t", String(sec), "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", p.destPath]);
      } else {
        await ff(["-f", "lavfi", "-i", `testsrc2=size=${w}x${h}:rate=30:duration=${sec}`, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", p.destPath]);
      }
      return record("clip", p.destPath, p, p.videoModelId ?? "sim-video", sec);
    },
  };
}

/** ElevenLabs stand-in: ready for the given heroes; a tone as long as the spoken line. */
export function simVoices(ready: CastId[], log: Pick<SimLog, "tts" | "sts"> = { tts: [], sts: [] }): VoiceBackend & { log: Pick<SimLog, "tts" | "sts"> } {
  return {
    log,
    slot: (speaker) => (ready.includes(speaker) ? { ready: true } : { ready: false, reason: "нет ELEVENLABS_API_KEY" }),
    async tts(p: { text: string; speaker: CastId; outPath: string; language: Language }) {
      log.tts.push(p.text);
      await fs.mkdir(path.dirname(p.outPath), { recursive: true });
      const sec = estimateSpeechSec(p.text, p.language);
      await ff(["-f", "lavfi", "-i", `sine=frequency=260:duration=${sec}:sample_rate=44100`, "-af", `volume=0.5,adelay=${SIM_TTS_LEAD * 1000}:all=1,apad=pad_dur=${SIM_TTS_TAIL}`, p.outPath]);
      return { path: p.outPath, durationSec: Number((sec + SIM_TTS_LEAD + SIM_TTS_TAIL).toFixed(3)), chars: [...p.text].length, voiceId: `sim-${p.speaker}` };
    },
    async sts(p: { clipPath: string; speaker: CastId; outPath: string }) {
      log.sts.push(p.clipPath);
      await fs.mkdir(path.dirname(p.outPath), { recursive: true });
      await ff(["-i", p.clipPath, "-vn", "-ac", "1", "-ar", "48000", "-af", "asetrate=48000*1.05,aresample=48000", p.outPath]);
      return { path: p.outPath, durationSec: (await probeMedia(p.outPath)).durationSec, voiceId: `sim-${p.speaker}` };
    },
  };
}
