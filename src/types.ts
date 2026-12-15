// The screen sees the server's own types (one source of truth).
export type { CastId, Language, Order, OrderStatus, Scene, SceneVoice, ShotMode, VoiceStatus } from "../server/types";
import type { Order } from "../server/types";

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

/** An order as the server shows it: the check, the price of the video step, the subtitles as the viewer reads them. */
export interface OrderView extends Order {
  running?: boolean;
  check?: Verdict;
  mediaEstimate?: { lines: Array<{ label: string; usd: number }>; totalUsd: number };
  captions?: string[];
  /** Estimated seconds of each line (measured once voiced) and the windows of the two video models. */
  lineSec?: number[];
  lineLimits?: { talking: [number, number]; brollMax: number };
}

/** The studio's view of the owner's unsaved edits (POST …/script/preview). */
export interface ScriptPreview {
  check?: Verdict;
  lineSec: number[];
  captions: string[];
  onScreen: string[][];
  emotion: string[];
}
