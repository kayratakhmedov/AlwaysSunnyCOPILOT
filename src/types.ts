// The screen sees the server's own types (one source of truth).
export type { CastId, Language, Order, Scene, SceneVoice, ShotMode, VoiceStatus } from "../server/types";

export interface Verdict { blocking: string[]; advice: string[]; hard: string[]; overridable: boolean }
export interface VoiceSlotInfo { id: string; nameRu: string; env: string; ready: boolean; reason?: string }
export interface Health {
  ok: boolean;
  authorized: boolean;
  accessRequired: boolean;
  ffmpeg: boolean;
  language: "uz" | "ru";
  claudeConfigured: boolean;
  wavespeedConfigured: boolean;
  elevenLabs: { env: string[]; keyConfigured: boolean; slots: VoiceSlotInfo[] };
  castMissing: string[];
}
export interface CastCard { id: string; nameRu: string; nameUz: string; role: string; pictures: Record<string, string> }
