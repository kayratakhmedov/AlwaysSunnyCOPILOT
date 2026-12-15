// Data of the studio's one production flow: the hybrid episode
// (Nano Banana start frames → Wan 2.2 b-roll + MAGI-2 talking close-ups →
// one ffmpeg cut), Uzbek Latin by default.

export type CastId = "keeper" | "daughter" | "mechanic";
export type Language = "uz" | "ru";
export type ShotMode = "talking_closeup" | "broll_motion";
export type Setting = "uzbekistan" | "metaphor";

export interface VisualAssetRecord {
  kind: "start_frame" | "clip";
  mode?: "wan_fast" | "wan_first_last";
  localPath: string;
  previewUrl?: string;
  sha256: string;
  width: number;
  height: number;
  originalWidth?: number;
  originalHeight?: number;
  durationSec?: number;
  model: string;
  operation?: string;
  prompt: string;
  negativePrompt?: string;
  paramsSummary?: string;
  costNote?: string;
  source: "wavespeed" | "simulation" | "upload";
  createdAt: string;
  voiceSynced?: boolean;
  /** Start frames: hash of what the frame was drawn from (a changed prompt buys a new one). */
  contentKey?: string;
}

/** Where a scene's voice comes from. */
export type VoiceStatus =
  /** MAGI-2's own voice in the talking clip (always the base track). */
  | "native_magi"
  /** MAGI-2's voice recoloured by ElevenLabs Speech-to-Speech into the series voice. */
  | "elevenlabs_sts"
  /** Off-screen line voiced by ElevenLabs text-to-speech. */
  | "elevenlabs_tts"
  /** Off-screen line waiting for ElevenLabs (no key or voice_id yet): the cut keeps a silent slot and the caption. */
  | "pending_elevenlabs";

export interface SceneVoice {
  status: VoiceStatus;
  /** The recording the cut plays (ElevenLabs file, or the converted MAGI track). */
  path?: string;
  durationSec?: number;
  voiceId?: string;
  /** The line the recording says (a changed line is voiced again). */
  text?: string;
  note?: string;
}

export interface Scene {
  index: number;
  shotMode: ShotMode;
  /** Who says the line: on camera (talking_closeup) or off screen over the b-roll. */
  speaker: CastId;
  /** Heroes drawn in the frame (from their sheets). Talking: the speaker; b-roll: none or heroes in a wide shot. */
  onScreen: CastId[];
  emotion: string;
  setting: Setting;
  location: string;
  /** The spoken line in the order's language (Uzbek Latin by default). */
  line: string;
  visualPromptEn: string;
  motionPromptEn: string;
  ambience?: string;
  sfx?: string[];
  // Production state.
  frame?: VisualAssetRecord;
  clip?: VisualAssetRecord;
  voice?: SceneVoice;
  /** Measured speech of a talking clip (seconds of the clip). */
  speech?: { start: number; end: number; duration: number; levelDb?: number };
  clipWarnings?: string[];
  redraws?: number;
  redrawNote?: string;
  reshoots?: number;
}

export interface EpisodeMeta {
  hookSummary: string;
  oneLinePremise: string;
  locationsList: string[];
  writerPasses?: number;
  ownerEdits?: number;
  overriddenIssues?: string[];
}

/**
 * Lifecycle of an order. Two owner stops: the script, then every start
 * frame; nothing paid for video starts before both are approved.
 */
export type OrderStatus =
  | "generating_script"
  | "awaiting_script_approval"
  | "generating_frames"
  | "awaiting_frames_approval"
  | "generating_media"
  | "rendering"
  | "completed"
  | "failed";

/** The stages whose result is kept (a failed run resumes after the last one). */
export type OrderStage = "script" | "frames" | "media";

export interface CostEstimate {
  baseUsd: number;
  withReserveUsd: number;
  lines: Array<{ label: string; usd: number }>;
  note: string;
}

export interface OrderCost {
  claudeUsd: number;
  wavespeedUsd: number;
  elevenLabsChars: number;
  totalUsd: number;
}

export interface OrderOutput {
  ready: boolean;
  language: Language;
  downloadUrl: string;
  subtitleUrl?: string;
  durationSec: number;
  width: number;
  height: number;
  sizeBytes: number;
  sha256: string;
  /** Off-screen lines still waiting for ElevenLabs (silent in this cut). */
  voicePending: number;
}

export interface Order {
  id: string;
  createdAt: string;
  updatedAt: string;
  topic: string;
  theses: string[];
  coreMessage: string;
  language: Language;
  imageModel: string;
  status: OrderStatus;
  stageMessage: string;
  progressPercent: number;
  errorMessage?: string;
  /** false (default): stop for the owner after the script and after the frames; true: full automatic run. */
  autoApprove: boolean;
  scriptApproved: boolean;
  storyboardApproved: boolean;
  /** A run holds the order (persisted, so a reload shows it; cleared at start-up). */
  inProgress?: boolean;
  /** The last stage whose result is complete and kept. */
  lastStage?: OrderStage;
  /** The stage that failed (the order resumes there, reusing everything already paid). */
  failedStatus?: OrderStatus;
  title?: string;
  meta?: EpisodeMeta;
  scriptModel?: string;
  scenes: Scene[];
  costEstimate?: CostEstimate;
  cost: OrderCost;
  output?: OrderOutput;
  log: Array<{ at: string; level: "info" | "warn" | "error"; message: string }>;
}
