export type OrderStatus =
  | "queued"
  | "fact_checking"
  | "scripting"
  | "script_ready"
  /** Story pitches are ready: the owner chooses one; everything else runs by itself. */
  | "concepts_ready"
  | "voicing"
  /** All frames drawn and checked as one sequence; clips are paid only after the owner approves. */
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
  voiceName: "Puck" | "Charon" | "Kore" | "Fenrir" | "Zephyr";
  speechStyleRu: string;
  speechStyleUz: string;
  sampleLineRu: string;
  sampleLineUz: string;
  /** Raw voice delivery notes from the card (sound.delivery). */
  speechDelivery?: string;
  /** Sync foley notes from the card (sound.sync_foley). */
  syncFoley?: string;
  afterMistakeLineRu?: string;
  afterMistakeLineUz?: string;
  partnerId?: string;
  partnerScene?: string;
  imageUrl: string;
  diskFilename: string;
}

/**
 * A passer-by, neighbour or customer the story needs besides the 14 studio
 * heroes. The writers describe as many as the script needs (or none); each
 * gets a portrait drawn once per episode, so it looks the same in every shot
 * and the checks do not count it as an extra person.
 */
export interface EpisodeExtra {
  /** Unique per episode, e.g. "EX1_mx4ybf". */
  id: string;
  nameRu: string;
  nameUz: string;
  gender: "female" | "male";
  ageYears: number;
  roleRu: string;
  /** English: face, hair, build, clothes — enough for a painter. */
  appearanceEn: string;
  /** Portrait drawn for this episode (after the first visual step). */
  portraitPath?: string;
}

/**
 * A full story offered to the owner before anything else: told in plain words
 * (synopsis, key moments, heroes, place, feeling), with the critic's verdict.
 */
export interface StoryPitch extends StoryConcept {
  titleRu: string;
  synopsisRu: string;
  beatsRu: string[];
  heroesRu: string;
  placesRu: string;
  feelingRu: string;
  whyFreshRu: string;
  review?: {
    scores: Record<string, number>;
    strengthsRu: string;
    risksRu: string;
    mustFix: string[];
    passed: boolean;
    /** Rewritten once by the writers after the critic's first review. */
    revised: boolean;
  };
}

/** One candidate story produced by the writers' room before any scene is written. */
export interface StoryConcept {
  logline: string;
  heroId: string;
  partnerId?: string;
  want: string;
  obstacle: string;
  choice: string;
  visibleTurn: string;
  howViewerGetsMessage: string;
  whyNotPreachy: string;
  locationIdea: string;
}

/** Independent script critic verdict (separate call from the writer). */
export interface ScriptCritique {
  verdict: "approve" | "revise";
  scores: {
    story: number;
    messageWithoutMoral: number;
    characterTruth: number;
    dialogue: number;
    filmability: number;
    facts: number;
    tone?: number;
    /** Junctions: pose, expression and prop carry over; marks appear only under the tool. */
    continuity?: number;
    /** Story readable from the lines alone and from the picture alone; actions within the generator's reach. */
    readability?: number;
    /** Technical axis: every shot can be made by the video model as written (action, props, people, cuts, timing). */
    feasibility?: number;
  };
  /** Shot-by-shot findings of the critic on both axes. */
  shotIssues?: Array<{ shot: number; axis: "content" | "feasibility"; problem: string }>;
  /** Critic rounds the script went through before reaching the owner. */
  rounds?: number;
  mustFix: string[];
  revised: boolean;
  checkedAt: string;
}

/** Vision check of a generated keyframe before paying for motion. */
export interface KeyframeQaReport {
  passed: boolean;
  extraPeople: boolean;
  identityOk: boolean;
  actionReadable: boolean;
  notes: string;
  /** If not passed: what to change in the redraw, in English (the image model reads English). */
  fixEn?: string;
  model: string;
  checkedAt: string;
  /** What this check cost on the Claude API. */
  costUsd?: number;
  /** The face shows the planned expression of this moment. */
  expressionOk?: boolean;
  /** A change on the prop sits exactly under the tool that makes it. */
  causalityOk?: boolean;
  /** End frame: nothing the shot does not change vanished or appeared compared with the start frame. */
  persistenceOk?: boolean;
  /** People keep their size relative to the furniture, as in the master frame. */
  scaleOk?: boolean;
  /** Only the shot's listed props: no prominent extra object, no copy of a prop. */
  propsOk?: boolean;
}

/** One paid take of a shot and the judge's verdict on it (best of N). */
export interface ClipTake {
  /** 1-based take number. */
  take: number;
  /** Video model the take was ordered from (the record's own model name may differ). */
  videoModel: string;
  clip: VisualAssetRecord;
  usable?: boolean;
  /** 0–10, the judge's overall mark. */
  score?: number;
  /** Russian, with frame times. */
  defects?: string;
  checks?: {
    body: boolean;
    hands: boolean;
    faces: boolean;
    speaker: boolean;
    identity: boolean;
    style: boolean;
    smooth: boolean;
  };
}

/** Claude's check of a generated clip from frames sampled across it. */
export interface ClipQaReport {
  passed: boolean;
  /** The expression changes gradually, no snap between neighbouring frames. */
  expressionSmooth: boolean;
  /** Hands, body and props do not jump between neighbouring frames. */
  noTeleport: boolean;
  /** New marks appear only where the tool touches, growing with the stroke. */
  causalityOk: boolean;
  extraPeople: boolean;
  notes: string;
  /** The same problem as an English instruction for the video model's redo (it got the Russian notes). */
  fixEn?: string;
  framesChecked: number;
  model: string;
  checkedAt: string;
  costUsd?: number;
  /** Best-of-N judge: natural body mechanics (no sliding feet, no backward glide). */
  bodyOk?: boolean;
  /** Faces and eyes stay whole and stable. */
  facesOk?: boolean;
  /** Clear who speaks (only that mouth moves), or nobody talks when nobody should. */
  speakerOk?: boolean;
  /** The order's look is held (2D stays drawn, 3D stays rendered). */
  styleOk?: boolean;
  /** Which take the report is about, of how many. */
  bestTake?: number;
  takesChecked?: number;
}

/**
 * Claude's look at the whole storyboard (start and end frame of every shot,
 * with the lines) before any clip is paid: junctions, sizes, readable
 * actions, and whether the story comes across at all.
 */
export interface StoryboardReport {
  passed: boolean;
  /** A viewer gets the story and the core message from these frames and lines. */
  storyReadable: boolean;
  storyNotes: string;
  /** Junction into shot N (1-based): people, places, sizes and objects carry over from shot N−1. */
  junctions: Array<{ shot: number; ok: boolean; problem: string; blocking?: boolean }>;
  /** Problems inside one shot: unclear object or action, unnatural movement, wrong person. */
  /** blocking: a viewer is confused or the clip fails (only these are redrawn by the system). */
  shots: Array<{ shot: number; ok: boolean; problem: string; blocking?: boolean }>;
  notes: string;
  framesChecked: number;
  model: string;
  checkedAt: string;
  costUsd?: number;
}

export interface StyleSheetAsset {
  id: SettingSheetId;
  titleRu: string;
  descriptionRu: string;
  imageUrl: string;
  diskPath: string;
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
  /**
   * Timed phases of the performance inside one clip, in English, e.g.
   * "0-1s: she re-grips the brush", "1-3s: brush tip touches the rim and draws one blue arc".
   */
  motionBeats?: string[];
  /** What the second character (or the hero) visibly does as a reaction. */
  reactionNote?: string;
  /**
   * Staging of hands and props in English: what each hand holds, where the prop
   * stands, what is inside it. Image models otherwise guess (a brush next to a
   * bowl became "dipping into a paint pot").
   */
  handsAndProps?: string;
  propStartState: string;
  propEndState: string;
  /**
   * Facial expression at the first and the last moment of the shot, in
   * English and drawable ("brows slightly knitted, lips pressed"). The start
   * of a shot repeats the end of the previous one, so emotions do not jump.
   */
  expressionStart?: string;
  expressionEnd?: string;
  /**
   * Props discipline: the only loose objects visible in this shot (English),
   * all from the place's key props, at most four. Anything else on tables or
   * in hands is clutter the video model makes appear, vanish and jump.
   */
  propsInFrame?: string[];
  /** Where the tool touches the prop at the last moment (English), so a new mark ends under it. */
  toolContact?: string;
  cameraMotion: string;
  envMotion: string;
  recommendedWanMode: "wan_fast" | "wan_first_last";
}

export interface VisualAssetRecord {
  kind: "backdrop" | "start_frame" | "end_frame" | "clip";
  /** Illustrated format: what the picture depicts (artContentKey); kept while it matches. */
  contentKey?: string;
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
  /** Illustrated pair cut: the macro close-up of the subject, a generation of its own. */
  detailFrame?: VisualAssetRecord;
  endFrame?: VisualAssetRecord;
  clip?: VisualAssetRecord;
  comparedFastClip?: VisualAssetRecord;
  comparedFirstLastClip?: VisualAssetRecord;
  keyframeQa?: KeyframeQaReport;
  endFrameQa?: KeyframeQaReport;
  clipQa?: ClipQaReport;
  startAttempts?: number;
  endAttempts?: number;
  /** Automatic re-generations of the clip after a failed clip check (for the current frames). */
  clipAttempts?: number;
  /**
   * Bumped whenever the clip must be generated anew (frame redrawn, clip
   * rejected). Part of the WaveSpeed reservation key: an old key would
   * download the previous task's result instead of a new clip.
   */
  clipGeneration?: number;
  clipRejectNote?: string;
  /** Why the previous start/end frame was rejected; fed into the redraw prompt. */
  startRejectNote?: string;
  endRejectNote?: string;
  /** How this shot's start frame was obtained relative to the previous shot. */
  continuity?: "new" | "continuous" | "reframe";
  /** The animation director's motion task (Claude), written from the drawn frames. */
  motionPrompt?: { text: string; model: string; createdAt: string; warnings?: string[]; rejectNote?: string };
  /** Every paid take of the current clip generation, with the judge's verdicts. */
  clipTakes?: ClipTake[];
  /** Part of the chosen take that goes on screen (seconds of the clip). */
  clipSegment?: { startSec: number; endSec: number };
  /**
   * A continuous shot starts from the real last frame of the part of the
   * previous clip that went on screen, not from a drawn guess of it.
   */
  realStartFrame?: VisualAssetRecord;
  /** Blender blockout of the shot (free): first/last frame, measured layout, blocking note. */
  previs?: PrevisAsset;
  /** People boxes the framing check found in the start frame (for the background check of the end frame). */
  startPeopleBoxes?: Array<[number, number, number, number]>;
  /** Why the frames of this shot were not compared with the blockout (no vision key…); the self-check reports it. */
  previsCheckSkipped?: string;
  defectNote?: string;
}

export interface PrevisAsset {
  setId: string;
  dir: string;
  firstPng: string;
  lastPng: string;
  layoutJson: string;
  mp4?: string;
  sig: string;
  /** English blocking: who stands or sits where, who walks where, the camera. */
  note: string;
}

/**
 * Where everybody of the scene is. All shots of the scene are drawn from one
 * master frame built from this map, so nobody vanishes from their seat and
 * nobody changes size between shots.
 */
export interface SceneMap {
  /** Location this map describes (shotPlan.locationId); one map per place of the episode. */
  locationId?: string;
  /** English: the room, furniture, door or kitchen, where the camera usually stands. */
  roomLayout: string;
  /**
   * English position of every character of the scene at its start, and the
   * named spot of the place's blockout file (previs/sets: seat_main, door,
   * left…) — the same spot in Blender and in every drawing.
   */
  placements: Array<{ characterId: string; position: string; anchor?: string }>;
  /** English: 2–4 objects that matter for the story and where they are. */
  keyProps: string[];
  /** Who comes in or goes out during this scene, in which shot, and how (through which door). */
  entrances?: Array<{ characterId: string; shot: number; how: string }>;
  /** Background sound of this place (ambience vocabulary); the episode's ambience when empty. */
  ambience?: string;
}

/** Empty plate and master frame of one place of the episode. */
export interface LocationPlates {
  locationId: string;
  locationDescription: string;
  timeOfDay: string;
  lightingDirection: string;
  patternScaleNote: string;
  backdropAsset?: VisualAssetRecord;
  /** Wide frame with every character of the scene at their place; every shot is drawn from it. */
  masterAsset?: VisualAssetRecord;
  masterQa?: KeyframeQaReport;
  masterAttempts?: number;
  masterRejectNote?: string;
  /** Blender blockout of the whole place with everybody at their spot (wide camera). */
  previsMaster?: PrevisAsset;
}

/**
 * The episode's look. Its own fields are the plates of the first place
 * (older episodes have only that one); other places are in `locations`.
 */
export interface EpisodeVisualBible extends LocationPlates {
  /** Plates of every further place of the episode (the street after the home…). */
  locations?: Record<string, LocationPlates>;
  /**
   * Everybody of the episode standing side by side at one scale: the size
   * reference for every master frame of every place, so nobody grows into a
   * giant when the scene moves.
   */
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

/** Hybrid RU pipeline (owner, 2026-12-14): how one beat is shot. */
export type HybridShotMode = "talking_closeup" | "broll_motion";
export interface HybridShot {
  shotMode: HybridShotMode;
  /** Who speaks the line (on camera in talking_closeup, off camera in broll_motion): MADINA or P08 (Rustam). */
  speakerId: "MADINA" | "P08";
  emotion: string;
  /** Off by default: only a badge the owner typed in at checkpoint 1. */
  badgeText?: string;
  /** "metaphor": a parable, a world or sports example — no Uzbek setting forced into the frame. */
  setting?: "uzbekistan" | "metaphor";
  visualPromptEn: string;
  motionPromptEn: string;
  location: string;
  /** Exact length of the RU line (ffprobe), set after voicing. */
  audioDurationSec?: number;
  /** Times the owner asked to reshoot this scene's clip. */
  reshoots?: number;
  /** Library sound effects (file names in sound/library without .wav). */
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
export type HybridNarrativeMode = "storyteller" | "debate" | "auto";
export interface HybridMeta {
  hookSummary: string;
  oneLinePremise: string;
  locationsList: string[];
  /** The delivery the writer used (for "auto" orders: the one it chose). */
  narrativeMode?: Exclude<HybridNarrativeMode, "auto">;
  /** Writer passes spent: 1, or 2 when the automatic fix pass ran. */
  writerPasses?: number;
  /** Text fields the owner changed by hand at checkpoint 1 (lets them approve over advisory-style blocks). */
  ownerEdits?: number;
  /** The owner approved over these blocking notes (their own call, recorded). */
  overriddenIssues?: string[];
}

export interface SceneItem {
  hybrid?: HybridShot;
  editorialPanel?: import("../server/editorialCut.js").EditorialPanel;
  index: number;
  characterId: string;
  characterNameRu: string;
  characterNameUz: string;
  visibleIds: string[];
  speakerRuId: string;
  speakerUzId: string;
  speechType: SpeechType;
  settingSheet: SettingSheetId;
  sceneTitleRu: string;
  sceneTitleUz: string;
  visualDirection: string;
  action: string;
  emotionBefore: string;
  emotionAfter: string;
  soundEvent: string;
  /**
   * Shot described for a human reader in Russian: framing, who is where, what
   * is in the hands, how the action unfolds, the reaction, what changes in the
   * prop. Must match the English technical fields used for the AI models.
   */
  stagingRu?: string;
  /**
   * Why the edit cuts to this shot: opening, continue_action (the movement
   * goes on from the previous shot), reaction (to a line or an action),
   * reveal (what someone looks at), scene_change (a bridge to another place),
   * time_jump. A cut without a reason reads as a jump.
   */
  cutReason?: string;
  /**
   * Length of the shot in the edit (seconds), fixed at voicing: the voice
   * plus a breath, or the planned length. Models with a duration range make
   * the clip exactly this long, so nothing is cut and nothing is frozen.
   */
  shotSeconds?: number;
  /** Tags from SFX_VOCABULARY; resolved to files in sound/library by the mixer. */
  sfxTags?: string[];
  /** Sync sounds with the second inside the shot when the action makes them. */
  sfxCues?: Array<{ tag: string; atSec: number }>;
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
  /** Each spoken word and its seconds in the shot's recording (narration, then the answer). Set by the voicing. */
  ruWords?: Array<{ w: string; t0: number; t1: number }>;
  uzWords?: Array<{ w: string; t0: number; t1: number }>;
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
  /** How the auditor retells the episode from real exported frames (viewer test). */
  retelling?: string;
  /** Whether the core message is understandable from what is on screen. */
  messageLanded?: boolean;
  /** Number of real frames from the export the auditor actually looked at (0 = text-only). */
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

export interface VideoOrder {
  productionFormat?: "illustrated" | "animated" | "hybrid";
  /** Hybrid RU pipeline: the writer's self-check shown at checkpoint 1. */
  hybridMeta?: HybridMeta;
  /** Hybrid delivery chosen at the order: one storyteller, a live debate, or the writer's choice. */
  narrativeMode?: "storyteller" | "debate" | "auto";
  allowMotionInsert?: boolean;
  /** Illustrated edit: the story in two sentences, checked before anything is paid. */
  logline?: {
    conflictRu: string; payoffRu: string;
    /** The object of the dispute, in the first picture (the cover at 0:00). */
    subjectEn?: string;
    /** 3–5 titles as a life situation or pain («Когда…», «Ловушка…»). */
    titlesRu?: string[]; titlesUz?: string[];
  };
  /** Illustrated edit: short (45–65 s, Reels/TikTok) or deep (85–115 s, YouTube Shorts); none — the writer picks 45–115 s. */
  lengthMode?: "short" | "deep";
  /** Illustrated edit: the two heroes chosen by the owner (the writer decides who is hero 1). */
  duoIds?: [string, string];
  id: string;
  /** Voice of each speaker per language, fixed at the first voicing (no two speakers share one). */
  episodeVoices?: { ru?: Record<string, string>; uz?: Record<string, string> };
  idempotencyKey?: string;
  topic: string;
  theses: string;
  durationMode: DurationMode;
  audience: AudienceType;
  editorialMode: EditorialMode;
  viewerGoal?: string;
  /** The single thought the viewer should arrive at by themselves. */
  coreMessage?: string;
  wanMode?: WanMode;
  visualProvider?: VisualProvider;
  /** WaveSpeed video model id for this order (see WAVESPEED_VIDEO_MODELS). */
  videoModel?: string;
  /** WaveSpeed keyframe (image edit) model id (see WAVESPEED_IMAGE_MODELS). */
  imageModel?: string;
  /** The order's look (look.ts): the approved 2D sheets, or their realistic 3D twins. Default 2d. */
  look?: "2d" | "3d";
  /** Paid takes per action or speech shot, best one chosen by Claude (default WAVESPEED_TAKES, else 1 in the draft quality profile, 3 in standard). */
  clipTakes?: number;
  /**
   * Script-first flow: stop after the writers' room (status "script_ready")
   * so the owner reads and corrects the script before anything is paid for.
   */
  approveScriptBeforeVisuals?: boolean;
  scriptApproved?: boolean;
  /** Owner chooses a story among pitches first (default for orders from the studio screen). */
  pitchFirst?: boolean;
  storyPitches?: StoryPitch[];
  chosenPitchIndex?: number;
  /** Owner's words with the choice ("make the father older"). */
  pitchChoiceNote?: string;
  /** Owner's wish for new pitches ("more humour", "another hero"). */
  pitchRequestNote?: string;
  /** Titles the owner has already seen and not chosen. */
  previousPitchTitles?: string[];
  /** The critic approved the script and no automatic check is left: production goes on without the owner. */
  scriptConverged?: boolean;
  /** Owner approved the storyboard: clips may be paid for. */
  storyboardApproved?: boolean;
  storyboardReview?: StoryboardReport;
  /** Shots the first storyboard check sent back for an automatic redraw, and why. */
  storyboardAutoRedrawn?: Array<{ shot: number; reason: string }>;
  /** Automatic redraw rounds after a failed storyboard check (max 1). */
  storyboardAttempts?: number;
  scriptRevisions?: Array<{ instruction: string; appliedAt: string; summary: string }>;
  /** Times the studio shortened lines after voicing (illustrated). */
  voicePaceFixes?: number;
  costEstimate?: {
    baseUsd: number;
    withReserveUsd: number;
    provider: "gradio" | "wavespeed";
    imageModel?: string;
    videoModel?: string;
    shots: number;
    note: string;
  };
  /** Native-speaker check of the Uzbek version. */
  uzReview?: {
    status: "pending" | "approved";
    note?: string;
    updatedAt: string;
  };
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
  storyConcepts?: StoryConcept[];
  chosenConceptIndex?: number;
  conceptChoiceReason?: string;
  scriptCritique?: ScriptCritique;
  /** Model that actually wrote the script (to expose silent fallbacks). */
  scriptModel?: string;
  /** Who is where in the scene (from the writers); the master frame is drawn from it. */
  sceneMap?: SceneMap;
  /** One map per location of the episode (home, then the street…); sceneMap is the first. */
  sceneMaps?: SceneMap[];
  /** Passers-by, neighbours, customers the story needs besides the 14 heroes. */
  extras?: EpisodeExtra[];
  /** What the sound bed actually contains; warnings go into the final report. */
  soundReport?: {
    usedTags: string[];
    missingTags: string[];
    cues: number;
    foleyFromPicture: boolean;
    /** Effects generated from the edited picture (voices removed). */
    sfxFromPicture?: boolean;
    music?: { model: string; moodRu: string; tags: string; author: string };
    warnings: string[];
  };
  ambience?: string;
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
