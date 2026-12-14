export type OrderStatus =
  | "queued"
  | "fact_checking"
  | "scripting"
  | "script_ready"
  | "concepts_ready"
  | "voicing"
  | "storyboard_ready"
  | "visual_generating"
  | "waiting_quota"
  | "waiting_visual_review"
  | "rendering"
  | "auditing"
  | "completed"
  | "failed";

export type DurationMode = "pilot" | "standard";

export type AudienceType = "youth" | "adults" | "elders";

export type EditorialMode =
  | "auto"
  | "educational"
  | "emotional"
  | "humorous"
  | "intriguing"
  | "bold"
  | "documentary";

export type SpeechType = "on_screen" | "off_screen" | "narration";

export type SettingSheetId =
  | "courtyard"
  | "bazaar"
  | "study"
  | "work"
  | "family"
  | "leads";

export type WanMode =
  | "auto"
  | "wan_fast"
  | "wan_first_last"
  | "compare"
  | "animatic";

export type ResolvedWanMode = "wan_fast" | "wan_first_last" | "animatic";

export type VisualProvider = "gradio" | "wavespeed";

export type GenerationSourceKind =
  | "live_space"
  | "wavespeed"
  | "mock_test"
  | "animatic"
  | "gemini";

export interface CharacterCard {
  id: string;
  nameRu: string;
  nameUz: string;
  ageYears: number | null;
  occupation: string;
  kind: "lead" | "supporting" | "guest" | "background";
  roleRu: string;
  roleUz: string;
  topics: string[];
  preferredModes: string[];
  functions: string[];
  chooseWhen: string;
  personality: string;
  constructiveAction: string;
  harmfulChoiceAndRepair: string;
  wardrobe: string;
  appearanceEn?: string;
  pack?: { turnaround: string; emotions: string };
  behaviorBeats: string;
  visualLocation: string;
  voiceName: string;
  speechStyleRu: string;
  speechStyleUz: string;
  sampleLineRu: string;
  sampleLineUz: string;
  imageUrl: string;
}

export interface StyleSheetAsset {
  id: SettingSheetId;
  titleRu: string;
  descriptionRu: string;
  imageUrl: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
  snippet?: string;
  checkedAt?: string;
}

export interface ShotPlan {
  participants: string[];
  locationId: string;
  locationDescription: string;
  timeOfDay: string;
  lightingDirection: string;
  patternScaleNote: string;
  isNewLocation: boolean;
  shotSize: "wide" | "medium" | "medium_closeup" | "closeup";
  observableAction: string;
  motionBeats?: string[];
  handsAndProps?: string;
  reactionNote?: string;
  propStartState: string;
  propEndState: string;
  expressionStart?: string;
  expressionEnd?: string;
  toolContact?: string;
  propsInFrame?: string[];
  cameraMotion: string;
  envMotion: string;
  recommendedWanMode: "wan_fast" | "wan_first_last";
}

export interface VisualAssetRecord {
  kind: "backdrop" | "start_frame" | "end_frame" | "clip";
  mode?: ResolvedWanMode;
  localPath: string;
  previewUrl?: string;
  sha256: string;
  width: number;
  height: number;
  originalWidth?: number;
  originalHeight?: number;
  durationSec?: number;
  fps?: number;
  model: string;
  spaceId?: string;
  spaceRevision?: string;
  operation?: string;
  seed?: number;
  prompt?: string;
  negativePrompt?: string;
  paramsSummary?: string;
  costNote: string;
  source: GenerationSourceKind;
  cached?: boolean;
  /** A clip whose lips follow the shot's recording: edited at its own speed. */
  voiceSynced?: boolean;
  createdAt: string;
}

export interface SceneVisualAssets {
  backdrop?: VisualAssetRecord;
  startFrame?: VisualAssetRecord;
  endFrame?: VisualAssetRecord;
  clip?: VisualAssetRecord;
  comparedFastClip?: VisualAssetRecord;
  comparedFirstLastClip?: VisualAssetRecord;
  defectNote?: string;
  clipQa?: { passed: boolean; notes: string; framesChecked: number };
  keyframeQa?: { passed: boolean; notes: string };
  endFrameQa?: { passed: boolean; notes: string };
  continuity?: "continuous" | "reframe" | "new";
}

export interface StoryboardReport {
  passed: boolean;
  storyReadable: boolean;
  storyNotes: string;
  junctions: Array<{ shot: number; ok: boolean; problem: string }>;
  shots: Array<{ shot: number; ok: boolean; problem: string }>;
  notes: string;
  framesChecked: number;
  model: string;
  checkedAt: string;
  costUsd?: number;
}

export interface EpisodeVisualBible {
  locationId: string;
  locationDescription: string;
  timeOfDay: string;
  lightingDirection: string;
  patternScaleNote: string;
  backdropAsset?: VisualAssetRecord;
  masterAsset?: VisualAssetRecord;
  masterQa?: { passed: boolean; notes: string };
  locations?: Record<string, { locationId: string; masterAsset?: VisualAssetRecord; masterQa?: { passed: boolean; notes: string } }>;
  lineupAsset?: VisualAssetRecord;
}

export interface VisualLogEntry {
  timestamp: string;
  level: "info" | "warn" | "error";
  category:
    | "cache"
    | "space"
    | "quota"
    | "moderation"
    | "download"
    | "animatic"
    | "mock_test"
    | "sound"
    | "qa";
  source: GenerationSourceKind;
  message: string;
}

export interface HybridShot {
  shotMode: "talking_closeup" | "broll_motion";
  speakerId: "MADINA" | "P08";
  emotion: string;
  badgeText?: string;
  setting?: "uzbekistan" | "metaphor";
  visualPromptEn: string;
  motionPromptEn: string;
  location: string;
  audioDurationSec?: number;
  reshoots?: number;
  sfx?: string[];
  /** Room tone of the place (AMBIENCE_VOCABULARY tag), looped softly under the line. */
  ambience?: string;
  /** The line the recording was made from (an edited line is voiced again). */
  voicedText?: string;
  /** Owner's words for a redrawn start frame, and how many times it was redrawn. */
  redrawNote?: string;
  redraws?: number;
  /** Free ffmpeg screening of the clip (frozen, black, cut inside); never retaken automatically. */
  clipWarnings?: string[];
}

export interface SceneItem {
  hybrid?: HybridShot;
  editorialPanel?: import("../server/editorialCut.js").EditorialPanel;
  index: number;
  characterId: string;
  characterNameRu: string;
  characterNameUz: string;
  visibleIds?: string[];
  speakerRuId?: string;
  speakerUzId?: string;
  speechType?: SpeechType;
  settingSheet?: SettingSheetId;
  sceneTitleRu: string;
  sceneTitleUz: string;
  visualDirection: string;
  action?: string;
  emotionBefore?: string;
  emotionAfter?: string;
  soundEvent?: string;
  stagingRu?: string;
  ruNarration: string;
  uzNarration: string;
  ruSubtitle: string;
  uzSubtitle: string;
  /**
   * Answer in the same shot by another person in the frame (empty when
   * none): a conversation without spending a 5-second clip on every line.
   */
  replyCharacterId?: string;
  replyRu?: string;
  replyUz?: string;
  /** How the line is said, English, a few words ("surprised, half-laughing"): read by the voice model. */
  deliveryEn?: string;
  /** How the answer is said. */
  replyDeliveryEn?: string;
  /**
   * Second of the shot when the line starts: 0 at once; 1–3 when the
   * action comes first (she pours, then speaks). Every line started on the
   * first frame, over the action that was meant to lead to it.
   */
  lineAtSec?: number;
  /** Where the answer starts in the shot's recording, seconds (set by the voicing). */
  replyStartRuSec?: number;
  replyStartUzSec?: number;
  targetSeconds: number;
  actualRuSeconds?: number;
  actualUzSeconds?: number;
  shotPlan?: ShotPlan;
  visualMode?: ResolvedWanMode;
  visualAssets?: SceneVisualAssets;
}

export interface CostBreakdown {
  currency: "USD";
  totalUsd: number;
  tierLabel: string;
  inputTokens: number;
  outputTokens: number;
  ttsCharactersRu: number;
  ttsCharactersUz: number;
  renderSeconds: number;
  modelsUsed: string[];
  reusedAssetsCount?: number;
  gpuCostNote?: string;
  visualGenerationUsd?: number;
  /** Claude (fact desk, writers' room, checks, audit) spend in USD, included in totalUsd. */
  thinkingUsd?: number;
}

export interface AuditReport {
  passed: boolean;
  checkedAt: string;
  factAlignmentNote: string;
  uzbekNaturalnessNote: string;
  technicalCheckRu: string;
  technicalCheckUz: string;
  warnings: string[];
  retelling?: string;
  messageLanded?: boolean;
  framesChecked?: number;
  shotNotes?: string[];
}

export interface VideoOutputMeta {
  language: "ru" | "uz";
  ready: boolean;
  downloadUrl: string;
  subtitleUrl: string;
  durationSec: number;
  width: number;
  height: number;
  sizeBytes: number;
  sha256?: string;
  visualModeLabel?: string;
}

export interface EditHistoryEntry {
  id: string;
  instruction: string;
  appliedAt: string;
  summary: string;
  changedScenes: number[];
  preservedRuVideo?: boolean;
  preservedUzAudio?: boolean;
}

/** Checkpoint 1 verdict of a hybrid draft (POST /api/orders/:id/hybrid-check). */
export interface HybridVerdict { blocking: string[]; advice: string[]; hard: string[]; overridable: boolean; ownerEdits: number }

export interface VideoOrder {
  productionFormat?: "illustrated" | "animated" | "hybrid";
  hybridMeta?: { hookSummary: string; oneLinePremise: string; locationsList: string[]; narrativeMode?: "storyteller" | "debate"; writerPasses?: number; ownerEdits?: number; overriddenIssues?: string[] };
  narrativeMode?: "storyteller" | "debate" | "auto";
  allowMotionInsert?: boolean;
  /** Illustrated edit: short (45–65 s) or deep (85–115 s). */
  lengthMode?: "short" | "deep";
  /** Illustrated edit: the two heroes chosen by the owner (the writer decides who is hero 1). */
  duoIds?: [string, string];
  logline?: { conflictRu: string; payoffRu: string; subjectEn?: string; titlesRu?: string[]; titlesUz?: string[] };
  id: string;
  topic: string;
  theses: string;
  durationMode: DurationMode;
  audience?: AudienceType;
  editorialMode?: EditorialMode;
  viewerGoal?: string;
  coreMessage?: string;
  videoModel?: string;
  imageModel?: string;
  approveScriptBeforeVisuals?: boolean;
  scriptApproved?: boolean;
  storyboardApproved?: boolean;
  pitchFirst?: boolean;
  storyPitches?: Array<{
    titleRu: string;
    logline: string;
    synopsisRu: string;
    beatsRu: string[];
    heroesRu: string;
    placesRu: string;
    feelingRu: string;
    whyFreshRu: string;
    review?: { scores: Record<string, number>; strengthsRu: string; risksRu: string; mustFix: string[]; passed: boolean; revised: boolean };
  }>;
  chosenPitchIndex?: number;
  scriptConverged?: boolean;
  storyboardReview?: StoryboardReport;
  /** Shots the first storyboard check sent back for an automatic redraw, and why. */
  storyboardAutoRedrawn?: Array<{ shot: number; reason: string }>;
  scriptRevisions?: Array<{ instruction: string; appliedAt: string; summary: string }>;
  costEstimate?: {
    baseUsd: number;
    withReserveUsd: number;
    provider: "gradio" | "wavespeed";
    imageModel?: string;
    videoModel?: string;
    shots: number;
    note: string;
  };
  uzReview?: { status: "pending" | "approved"; note?: string; updatedAt: string };
  wanMode?: WanMode;
  visualProvider?: VisualProvider;
  visualOnly?: boolean;
  visualReviewPending?: boolean;
  visualReviewSceneIndex?: number;
  styleProfileVersion?: string;
  status: OrderStatus;
  stageMessage: string;
  progressPercent: number;
  createdAt: string;
  updatedAt: string;
  errorMessage?: string;
  quotaResetAt?: string;
  quotaPauseStep?: string;
  quotaErrorMessage?: string;
  verifiedFacts: string[];
  sources: GroundingSource[];
  selectedCharacterIds: string[];
  titleRu: string;
  titleUz: string;
  hookRu: string;
  hookUz: string;
  openingOptions?: string[];
  storyConcepts?: Array<{
    logline: string;
    heroId: string;
    partnerId?: string;
    howViewerGetsMessage: string;
  }>;
  chosenConceptIndex?: number;
  conceptChoiceReason?: string;
  scriptCritique?: {
    verdict: "approve" | "revise";
    scores: Record<string, number>;
    mustFix: string[];
    revised: boolean;
    rounds?: number;
  };
  extras?: Array<{ id: string; nameRu: string; roleRu: string; appearanceEn: string }>;
  scriptModel?: string;
  episodeVisualBible?: EpisodeVisualBible;
  scenes: SceneItem[];
  cost: CostBreakdown;
  audit?: AuditReport;
  visualTrackHash?: string;
  visualLogs?: VisualLogEntry[];
  outputs: {
    ru?: VideoOutputMeta;
    uz?: VideoOutputMeta;
  };
  editHistory: EditHistoryEntry[];
}

export interface GradioSpaceHealth {
  id: string;
  role: string;
  sha?: string;
  runtimeStage?: string;
  reachable: boolean;
}

export interface HfAccountHealth {
  configured: boolean;
  valid?: boolean;
  username?: string;
  fullname?: string;
  isPro?: boolean;
  tierLabel: string;
  error?: string;
}

export interface HealthStatus {
  ok: boolean;
  geminiConfigured: boolean;
  /** ANTHROPIC_API_KEY is set: Claude runs every thinking role. */
  claudeConfigured?: boolean;
  hfTokenConfigured?: boolean;
  hfAccount?: HfAccountHealth;
  ffmpegAvailable: boolean;
  passcodeProtected: boolean;
  authorized: boolean;
  studioPaused: boolean;
  assetsVerified: boolean;
  assetsSummary: {
    characters: number;
    portraits: number;
    styleSheets: number;
    mode: string;
  } | null;
  gradioSpaces?: GradioSpaceHealth[];
}
