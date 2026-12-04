# server/styleDuel.ts

Тест «Щёлк»: один сценарий в 2D и 3D, сметы шагов, жёсткий лимит, отчёт и лист сравнения.

Полный текст файла `server/styleDuel.ts` из репозитория `kayratakhmedov/AlwaysSunnyCOPILOT`, ветка `feature/wavespeed-provider`, коммит `baf896e`, 2026-12-04. 934 строк. Обзор студии — в `sonnet-studio-overview.md`.

```typescript
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { getCharacter2dPortraitPath, getCharacterById } from "./cast.js";
import { fileReady, placeSample3dPath, portrait3dPath } from "./look.js";
import {
  approveStoryboard,
  cloneOrderForLook,
  createScriptedOrder,
  estimateSceneClipUsd,
  getOrder,
  getOrderDir,
  initOrderStore,
  redrawStartFrames,
  restyleStoryboard,
  revoiceOrder,
  resumeOrder,
  runOrderFromCheckpoint,
  takesFor,
} from "./orderStore.js";
import { requiredSoundTags, resolveSoundFile } from "./soundDesign.js";
import { environmentSheetFor } from "./styleReference.js";
import type { SceneItem, SceneMap, VideoOrder } from "./types.js";
import { needsEndFrame } from "./visualStyle.js";
import {
  DEFAULT_ORDER_IMAGE_MODEL,
  clipSecondsFor,
  ledgerSummary,
  resolveWaveSpeedImageModel,
  resolveWaveSpeedVideoModel,
} from "./waveSpeed.js";
import { normalizeSceneMaps, normalizeScenes } from "./writersRoom.js";

const exec = promisify(execFile);

/**
 * The 2D/3D comparison «Щёлк»: one short scene, the same request in both
 * looks. Hard on purpose, in the places our clips used to fail: a grandfather
 * rises from a low seat (not a backward glide), a wrist flick read on a hand,
 * a spinning top that has to stay one object, a boy who speaks while the
 * other listens. Everything else follows the studio's rules: short shots,
 * best of three takes chosen by Claude, the director's motion-only texts, no
 * end frames (none of the shots needs a fixed final pose).
 *
 * The same request in both looks means: the same script, the same voice
 * files, the same motion texts, the same compositions (the 3D storyboard is
 * the 2D one re-rendered one to one), the same number of takes and the same
 * judge. Only the look differs.
 */
type RawScene = Parameters<typeof normalizeScenes>[0][number];

const PLACE = {
  locationId: "courtyard",
  locationDescription:
    "sunny Uzbek mahalla courtyard: a low wooden tapchan with a red kurpacha cushion on the left under a grapevine trellis, a packed-earth yard in the middle, a blue metal gate in the back wall",
  timeOfDay: "late afternoon",
  lightingDirection: "warm low sun from the left",
  patternScaleNote: "bold medium-large ikat pattern on the red kurpacha",
  cameraMotion: "locked",
};

const TOP = "a small painted wooden spinning top with a white cord";

export const DUEL_SCRIPT: {
  topic: string;
  coreMessage: string;
  titleRu: string;
  titleUz: string;
  hookRu: string;
  hookUz: string;
  ambience: string;
  sceneMaps: unknown[];
  scenes: RawScene[];
} = {
  topic: "Щёлк: дедушка Анвар учит внука Азиза запускать волчок",
  coreMessage: "Опыт передаётся из рук в руки",
  titleRu: "Щёлк",
  titleUz: "Chirt",
  hookRu: "Не плечом. Запястьем!",
  hookUz: "Yelkadan emas. Bilakdan!",
  ambience: "courtyard",
  sceneMaps: [
    {
      locationId: "courtyard",
      roomLayout:
        "mahalla courtyard in late afternoon: a low wooden tapchan with a red kurpacha on the left under a grapevine trellis, a packed-earth yard in the middle, a blue metal gate in the back wall; camera at the front right",
      placements: [
        { characterId: "P10", position: "sits on the front edge of the tapchan on the left, feet on the ground, facing right toward Aziz" },
        { characterId: "P12", position: "stands in the middle of the yard, an arm's length from the tapchan, facing left toward his grandfather" },
      ],
      keyProps: [TOP, "the low wooden tapchan with the red kurpacha"],
      ambience: "courtyard",
    },
  ],
  scenes: [
    {
      characterId: "P10",
      visibleIds: ["P10", "P12"],
      speechType: "on_screen",
      settingSheet: "courtyard",
      sceneTitleRu: "Урок",
      sceneTitleUz: "Dars",
      stagingRu:
        "Средний план через плечо Азиза. Анвар сидит на краю тапчана слева и показывает внуку резкий щелчок запястьем; Азиз держит волчок со шнуром.",
      action: "Анвар наклоняется к внуку и один раз резко щёлкает запястьем.",
      emotionBefore: "терпение",
      emotionAfter: "азарт",
      soundEvent: "шорох рукава",
      ruNarration: "Не плечом. Запястьем — щёлк!",
      uzNarration: "Yelkadan emas. Bilakdan — chirt!",
      deliveryEn: "warm, patient, a little playful",
      lineAtSec: 0.5,
      targetSeconds: 4,
      cutReason: "opening",
      sfxCues: [{ tag: "fabric_slide", atSec: 1.5 }],
      shotPlan: {
        ...PLACE,
        isNewLocation: true,
        shotSize: "medium",
        observableAction:
          "Anvar, seated on the edge of the tapchan, leans toward Aziz and flicks his right wrist once, sharply, showing how to throw the top",
        motionBeats: [
          "Anvar leans forward toward Aziz",
          "Anvar lifts his right hand and flicks the wrist once, sharply",
          "Anvar holds the hand up and smiles",
        ],
        handsAndProps: `Aziz holds ${TOP} in his right hand, the cord wound around it; Anvar's hands are empty`,
        propsInFrame: [TOP, "the low wooden tapchan with the red kurpacha"],
        expressionStart: "patient, focused",
        expressionEnd: "warm smile",
        reactionNote: "Aziz watches the wrist closely, lips closed",
        envMotion: "grape leaves sway slightly in the breeze",
        recommendedWanMode: "wan_fast",
      },
    },
    {
      characterId: "P12",
      visibleIds: ["P12"],
      speechType: "on_screen",
      settingSheet: "courtyard",
      sceneTitleRu: "Вот так?",
      sceneTitleUz: "Shunaqami?",
      stagingRu:
        "Средне-крупный план Азиза. Он повторяет щелчок свободной левой рукой и спрашивает, глядя вверх-влево, на дедушку.",
      action: "Азиз повторяет щелчок запястьем и спрашивает дедушку.",
      emotionBefore: "сосредоточенность",
      emotionAfter: "надежда",
      soundEvent: "тишина двора",
      ruNarration: "Щёлк… Вот так, бобо?",
      uzNarration: "Chirt… Shunaqami, bobo?",
      deliveryEn: "concentrated, then hopeful",
      lineAtSec: 0.5,
      targetSeconds: 3,
      cutReason: "reaction",
      shotPlan: {
        ...PLACE,
        isNewLocation: false,
        shotSize: "medium_closeup",
        observableAction:
          "Aziz copies the wrist flick with his free left hand, then looks up to the left at his grandfather and asks",
        motionBeats: [
          "Aziz looks at his own left hand",
          "Aziz flicks his left wrist once",
          "Aziz looks up to the left and asks, eyebrows raised",
        ],
        handsAndProps: `the top stays in his right hand, wound in the cord`,
        propsInFrame: [TOP],
        expressionStart: "concentrated",
        expressionEnd: "hopeful, questioning",
        envMotion: "grape leaves sway slightly in the breeze",
        recommendedWanMode: "wan_fast",
      },
    },
    {
      characterId: "P12",
      visibleIds: ["P12"],
      speechType: "on_screen",
      settingSheet: "courtyard",
      sceneTitleRu: "Бросок",
      sceneTitleUz: "Otish",
      stagingRu:
        "Средний план. Азиз резко бросает волчок вниз, на утоптанную землю двора, и тянет шнур назад; волчок крутится у его ног.",
      action: "Азиз бросает волчок, тот крутится у его ног.",
      emotionBefore: "решимость",
      emotionAfter: "восторг",
      soundEvent: "волчок ударяется о землю",
      ruNarration: "",
      uzNarration: "",
      targetSeconds: 3,
      cutReason: "continue_action",
      shotPlan: {
        ...PLACE,
        isNewLocation: false,
        shotSize: "medium",
        observableAction:
          "Aziz throws the spinning top down with a sharp flick of the wrist; it lands on the packed earth and spins upright at his feet",
        motionBeats: [
          "Aziz raises the wound top to chest height",
          "Aziz throws it down with a sharp wrist flick, pulling the cord back",
          "the top lands and spins steadily at his feet",
        ],
        handsAndProps: "the cord stays in Aziz's right hand after the throw",
        propsInFrame: [TOP],
        propStartState: "the top wound in the cord in Aziz's right hand",
        propEndState: "the top spinning upright on the packed earth, the cord hanging from Aziz's hand",
        expressionStart: "determined",
        expressionEnd: "delighted surprise",
        envMotion: "a little dust rises where the top lands",
        recommendedWanMode: "wan_fast",
      },
    },
    {
      characterId: "P10",
      visibleIds: ["P10"],
      speechType: "on_screen",
      settingSheet: "courtyard",
      sceneTitleRu: "Запястье помнит",
      sceneTitleUz: "Bilak unutmaydi",
      stagingRu:
        "Средний план. Анвар на тапчане смотрит вниз, на волчок, поднимается, смеётся и говорит, показывая на волчок.",
      action: "Анвар встаёт с тапчана, смеётся и гордо говорит.",
      emotionBefore: "удивление",
      emotionAfter: "гордость",
      soundEvent: "шорох одежды, смех",
      ruNarration: "Сорок лет за баранкой — запястье помнит!",
      uzNarration: "Qirq yil rul ushlaganman — bilak unutmaydi!",
      deliveryEn: "proud, laughing",
      lineAtSec: 1.5,
      targetSeconds: 4,
      cutReason: "reaction",
      sfxCues: [{ tag: "fabric_slide", atSec: 0.6 }],
      shotPlan: {
        ...PLACE,
        isNewLocation: false,
        shotSize: "medium",
        observableAction:
          "Anvar rises from the tapchan: he leans forward, pushes on his knees with both hands and straightens up in place, then laughs and speaks, pointing down at the spinning top",
        motionBeats: [
          "Anvar leans forward and puts both hands on his knees",
          "Anvar pushes up and straightens in place",
          "Anvar laughs and speaks, pointing down at the top",
        ],
        // He looks and points at the top: it has to be in the frame. Without
        // it the review sent plan 4 back in both looks («the gaze points at
        // nothing»), live «Щёлк» test.
        handsAndProps: "Anvar's hands are empty; the spinning top is on the ground in front of the tapchan",
        propsInFrame: [`${TOP}, spinning upright on the packed earth in front of the tapchan`],
        propStartState: "the top spinning upright on the packed earth in front of Anvar, where Aziz threw it",
        propEndState: "the top still spinning on the packed earth",
        expressionStart: "surprised",
        expressionEnd: "proud laugh",
        envMotion: "grape leaves sway slightly in the breeze",
        recommendedWanMode: "wan_fast",
      },
    },
  ],
};

/** The script as the studio's writers would hand it over: cleaned, with maps. */
export function buildDuelScript(): { scenes: SceneItem[]; sceneMaps: SceneMap[] } {
  const scenes = normalizeScenes(DUEL_SCRIPT.scenes, DUEL_SCRIPT.topic, { maxSeconds: 6 });
  return { scenes, sceneMaps: normalizeSceneMaps(DUEL_SCRIPT.sceneMaps, scenes) };
}

/* ------------------------------ limits ------------------------------ */

export type DuelStep = "storyboard" | "fix" | "revoice" | "video";

export interface DuelPlan {
  step: DuelStep;
  /** Paid jobs the step plans, and the most it may make (redraws included). */
  images: { planned: number; max: number };
  videos: { planned: number; max: number };
  audio: { planned: number; max: number };
  estimateUsd: number;
  lines: string[];
}

const STORYBOARD_IMAGES_PER_LOOK = (shots: number) => shots + 3; // line-up, empty place, master, start frames

/** What a step of the duel will pay for, from the script and the studio's own price table. */
export async function planDuelStep(step: DuelStep, takes: number, duel?: DuelState): Promise<DuelPlan> {
  const { scenes } = buildDuelScript();
  const shots = scenes.length;
  // The image model a new order gets (createOrder's rule).
  const image = resolveWaveSpeedImageModel(process.env.WAVESPEED_IMAGE_MODEL ?? DEFAULT_ORDER_IMAGE_MODEL);
  const lines: string[] = [];
  if (step === "storyboard") {
    const ids = Array.from(new Set(scenes.flatMap((s) => [s.characterId, ...(s.visibleIds ?? [])])));
    const missingTwins =
      ids.filter((id) => !fileReady(portrait3dPath(id))).length +
      Array.from(new Set(scenes.map((s) => environmentSheetFor(s.settingSheet)))).filter((s) => !fileReady(placeSample3dPath(s))).length;
    const per = STORYBOARD_IMAGES_PER_LOOK(shots);
    const planned = per * 2 + missingTwins;
    // Each frame may be redrawn once after a failed check, the master too.
    const max = planned + per * 2;
    const estimateUsd = planned * image.approxPriceUsd;
    lines.push(
      `2D: ${per} кадров (лист роста, пустой двор, мастер-кадр, ${shots} начальных) × $${image.approxPriceUsd.toFixed(3)}`,
      `3D: ${missingTwins} 3D-двойников (портреты и образец места, один раз навсегда) + ${per} кадров, перерисованных из 2D один к одному`,
      `Перерисовки после проверки: до ${max - planned} кадров (только если Claude забракует)`,
      "Видео в этом шаге запрещено (лимит видеозаданий = 0)."
    );
    return { step, images: { planned, max }, videos: { planned: 0, max: 0 }, audio: { planned: 0, max: 0 }, estimateUsd, lines };
  }
  const model = resolveWaveSpeedVideoModel(undefined);
  let clips = 0;
  let clipUsd = 0;
  // The clip follows the recorded voice, not the script's seconds: the first
  // live video step was quoted at 5 s a clip and paid for 12 s and 9 s ones.
  // With the orders at hand each look is priced from its own shot lengths.
  // The store must be loaded first: the CLI quoted the second video step
  // before anything had read data/orders.json, every order looked missing,
  // and the plan silently fell back to the script's 5 s (paid: a 6 s plan 4).
  // Inputs are counted by the studio's own estimateSceneClipUsd.
  if (duel) await initOrderStore();
  const looks = [duel?.order2d, duel?.order3d].map((id) => (id ? getOrder(id) : undefined));
  const haveOrders = looks.every(Boolean);
  if (duel && !haveOrders) lines.push("Заказы дуэли не найдены: длина клипов взята из сценария, а не из записанных голосов.");
  const lengths: string[] = [];
  for (const [i, s] of scenes.entries()) {
    const perLook: number[] = [];
    for (const o of haveOrders ? looks : [undefined, undefined]) {
      const sc = o?.scenes[i] ?? s;
      const n = takesFor(sc, { clipTakes: o?.clipTakes ?? takes });
      clips += n;
      clipUsd += n * estimateSceneClipUsd(model, sc);
      perLook.push(clipSecondsFor(model, sc.shotSeconds ?? sc.targetSeconds));
    }
    lengths.push(perLook[0] === perLook[1] ? String(perLook[0]) : perLook.join("|"));
  }
  const sfx = requiredSoundTags(scenes, DUEL_SCRIPT.ambience);
  let missingSounds = 0;
  for (const tag of sfx) if (!(await resolveSoundFile(tag))) missingSounds += 1;
  // Music once per look (+ the fallback model if the first one fails), sounds missing from the library once.
  const audioPlanned = 2 + missingSounds;
  const audioMax = 4 + missingSounds;
  const estimateUsd = clipUsd + 2 * 0.02 + missingSounds * 0.03;
  lines.push(
    `${clips} клипов ${model.label.split(":")[0]}, длина клипа по планам ${lengths.join("/")} с (${takes} дубля на план × ${shots} планов × 2 стиля) ≈ $${clipUsd.toFixed(2)}`,
    `Звук: музыка ×2, недостающих звуков библиотеки: ${missingSounds} (шумы по видео выключены: WAVESPEED_SFX=library)`,
    "Кадры в этом шаге запрещены (лимит изображений = 0): раскадровка уже утверждена."
  );
  return { step, images: { planned: 0, max: 0 }, videos: { planned: clips, max: clips }, audio: { planned: audioPlanned, max: audioMax }, estimateUsd, lines };
}

/**
 * The hard limit of one paid step. The ledger is shared by all orders, so the
 * budget and every call cap are set as "what is already held + this step":
 * whatever happens inside the pipeline, WaveSpeed refuses the first job past
 * the limit, before any money is spent on it. Returns what it set.
 */
export async function armDuelLimits(plan: DuelPlan, confirmUsd: number): Promise<{ heldUsd: number; budgetUsd: number; lines: string[] }> {
  if (!(confirmUsd > 0)) throw new Error("Нужен --confirm-usd: сколько долларов разрешено потратить на этот шаг.");
  if (confirmUsd + 1e-9 < plan.estimateUsd) {
    throw new Error(`Разрешено $${confirmUsd.toFixed(2)}, а шаг по смете стоит $${plan.estimateUsd.toFixed(2)}. Ничего не запущено.`);
  }
  const ledger = await ledgerSummary();
  const budgetUsd = ledger.heldUsd + confirmUsd;
  if (budgetUsd > 20) throw new Error("Общий лимит журнала WaveSpeed не может быть больше $20. Ничего не запущено.");
  const caps = {
    WAVESPEED_MAX_QWEN_CALLS: ledger.calls.image + plan.images.max,
    WAVESPEED_MAX_VIDEO_CALLS: ledger.calls.video + plan.videos.max,
    WAVESPEED_MAX_AUDIO_CALLS: ledger.calls.audio + plan.audio.max,
  };
  if (caps.WAVESPEED_MAX_VIDEO_CALLS > 100 || caps.WAVESPEED_MAX_QWEN_CALLS > 200 || caps.WAVESPEED_MAX_AUDIO_CALLS > 200) {
    throw new Error("Лимит числа заданий в журнале исчерпан. Ничего не запущено.");
  }
  // The env readers take positive numbers only: on an empty ledger a class
  // with nothing allowed gets 1, and the budget is what stops it.
  process.env.WAVESPEED_BUDGET_USD = budgetUsd.toFixed(4);
  for (const [k, v] of Object.entries(caps)) process.env[k] = String(Math.max(1, v));
  process.env.WAVESPEED_SFX = "library";
  return {
    heldUsd: ledger.heldUsd,
    budgetUsd,
    lines: [
      `Журнал WaveSpeed: уже удержано $${ledger.heldUsd.toFixed(4)} (все прошлые заказы).`,
      `Лимит этого шага: $${confirmUsd.toFixed(2)} → общий потолок журнала $${budgetUsd.toFixed(4)}.`,
      `Новых заданий не больше: изображений ${plan.images.max}, видео ${plan.videos.max}, звука ${plan.audio.max}.`,
    ],
  };
}

/* ------------------------------ state ------------------------------ */

export interface DuelState {
  id: string;
  createdAt: string;
  updatedAt: string;
  takes: number;
  order2d: string;
  order3d?: string;
  storyboardSheet?: string;
  sideBySide?: string;
  notes: string[];
}

const dataRoot = () => path.resolve(process.env.STUDIO_DATA_DIR?.trim() || path.join(process.cwd(), "data"));
export const duelDir = (id: string) => path.join(dataRoot(), "duels", id);

async function saveDuel(d: DuelState): Promise<DuelState> {
  d.updatedAt = new Date().toISOString();
  await fs.mkdir(duelDir(d.id), { recursive: true });
  await fs.writeFile(path.join(duelDir(d.id), "duel.json"), JSON.stringify(d, null, 2));
  return d;
}

export async function loadDuel(id?: string): Promise<DuelState | undefined> {
  const root = path.join(dataRoot(), "duels");
  const ids = id ? [id] : (await fs.readdir(root).catch(() => [] as string[])).sort().reverse();
  for (const k of ids) {
    try {
      return JSON.parse(await fs.readFile(path.join(root, k, "duel.json"), "utf8")) as DuelState;
    } catch {
      /* next */
    }
  }
  return undefined;
}

const STOPS = new Set(["storyboard_ready", "waiting_visual_review", "completed", "failed", "script_ready", "concepts_ready"]);

async function waitForStop(id: string, log: (s: string) => void, timeoutMs = 3 * 60 * 60 * 1000): Promise<VideoOrder> {
  const t0 = Date.now();
  let last = "";
  for (;;) {
    const o = getOrder(id);
    if (!o) throw new Error(`Заказ ${id} пропал`);
    const msg = `${o.status}: ${o.stageMessage}`;
    if (msg !== last) {
      log(`  [${o.look ?? "2d"}] ${msg}`);
      last = msg;
    }
    if (STOPS.has(o.status)) return o;
    if (Date.now() - t0 > timeoutMs) throw new Error(`Заказ ${id} не дошёл до остановки за ${Math.round(timeoutMs / 60000)} мин`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** WaveSpeed refused a job past the limit: never retried, the owner decides. */
const LIMIT_REFUSAL = /лимит|баланс|Потерян резерв/i;

/**
 * Continues an order that stopped, at most once per order and step: a
 * failure resumes from its checkpoint (paid results are kept and not paid
 * again), a pause only when the owner allowed it. A refusal by the limit
 * during this run is not retried (the duel resumed a refused order again and
 * again before: found by the simulation; free, but endless); one that ended
 * an earlier run is, once: the owner has just set a new limit.
 */
function makeProceed(acceptPaused: boolean, log: (s: string) => void, failedBefore: Set<string>) {
  const tried = new Set<string>();
  return async (o: VideoOrder): Promise<boolean> => {
    if (tried.has(o.id)) return false;
    if (o.status === "failed") {
      if (LIMIT_REFUSAL.test(o.errorMessage ?? "") && !failedBefore.has(o.id)) return false;
      tried.add(o.id);
      log(`  [${o.look ?? "2d"}] продолжаем с сохранённого шага после ошибки: ${o.errorMessage ?? o.stageMessage}`);
      await resumeOrder(o.id);
      return true;
    }
    if (o.status === "waiting_visual_review" && acceptPaused) {
      tried.add(o.id);
      log(`  [${o.look ?? "2d"}] пауза принята владельцем («Продолжить»): ${o.stageMessage}`);
      await resumeOrder(o.id);
      return true;
    }
    return false;
  };
}

/** Why a look stopped, in the owner's words (the error itself when there is one). */
function stopNote(o: VideoOrder): string {
  const look = (o.look ?? "2d").toUpperCase();
  if (o.status === "failed") return `${look} остановлен ошибкой: ${o.errorMessage ?? o.stageMessage}`;
  if (o.status === "waiting_visual_review") return `${look} ждёт решения владельца: ${o.stageMessage} (продолжить: тот же шаг с --accept-paused)`;
  return `${look}: ${o.status}: ${o.stageMessage}`;
}

function failedNow(duel: DuelState | undefined): Set<string> {
  return new Set([duel?.order2d, duel?.order3d].filter((id): id is string => Boolean(id && getOrder(id)?.status === "failed")));
}

/* ------------------------------ steps ------------------------------ */

/**
 * Paid step 1: the 2D storyboard (drawn and checked as usual), its 3D copy
 * (the same frames re-rendered in 3D and checked again), and one sheet with
 * both storyboards side by side. Stops before any clip.
 */
export async function duelStoryboard(opts: { takes?: number; duelId?: string; acceptPaused?: boolean; log?: (s: string) => void } = {}): Promise<DuelState> {
  const log = opts.log ?? ((s: string) => console.log(s));
  await initOrderStore();
  let duel = opts.duelId ? await loadDuel(opts.duelId) : undefined;
  const proceed = makeProceed(Boolean(opts.acceptPaused), log, failedNow(duel));
  if (duel) duel.notes = [];
  if (!duel) {
    const id = `shchyolk_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}`;
    const { scenes, sceneMaps } = buildDuelScript();
    const o = await createScriptedOrder({
      topic: DUEL_SCRIPT.topic,
      coreMessage: DUEL_SCRIPT.coreMessage,
      titleRu: DUEL_SCRIPT.titleRu,
      titleUz: DUEL_SCRIPT.titleUz,
      hookRu: DUEL_SCRIPT.hookRu,
      hookUz: DUEL_SCRIPT.hookUz,
      scenes,
      sceneMaps,
      ambience: DUEL_SCRIPT.ambience,
      look: "2d",
      clipTakes: opts.takes ?? 3,
      idempotencyKey: `duel:${id}:2d`,
    });
    duel = await saveDuel({ id, createdAt: new Date().toISOString(), updatedAt: "", takes: opts.takes ?? 3, order2d: o.id, notes: [] });
    log(`Дуэль ${id}: 2D-заказ ${o.id}`);
  }

  // 2D: drawn and checked by the studio's own pipeline.
  let o2 = await waitForStop(duel.order2d, log);
  while (o2.status !== "storyboard_ready" && (await proceed(o2))) o2 = await waitForStop(duel.order2d, log);
  if (o2.status !== "storyboard_ready") {
    duel.notes.push(stopNote(o2));
    return saveDuel(duel);
  }

  // 3D: the same frames, re-rendered one to one, then checked in 3D.
  if (!duel.order3d) {
    const c = await cloneOrderForLook(duel.order2d, "3d");
    duel.order3d = c.id;
    await saveDuel(duel);
    log(`Дуэль ${duel.id}: 3D-заказ ${c.id} (копия сценария, голосов и заданий режиссёра)`);
  }
  let o3 = getOrder(duel.order3d)!;
  if (o3.status !== "storyboard_ready" && o3.status !== "waiting_visual_review") {
    const restyled = o3.scenes.every((s) => s.visualAssets?.startFrame?.operation?.startsWith("restyle:") || s.visualAssets?.startFrame?.operation?.startsWith("inherit:"));
    if (!restyled || o3.status === "queued") {
      try {
        if (!restyled) await restyleStoryboard(duel.order2d, duel.order3d);
      } catch (err) {
        // A 3D twin that is not our character, or the limit: stop here, nothing more is drawn.
        duel.notes.push(`3D остановлен до раскадровки: ${err instanceof Error ? err.message : String(err)}`);
        log(`  [3d] ${duel.notes[duel.notes.length - 1]}`);
        duel.storyboardSheet = await storyboardSheet(duel);
        await writeDuelReport(duel);
        return saveDuel(duel);
      }
      void runOrderFromCheckpoint(duel.order3d);
    } else {
      await proceed(o3);
    }
  }
  o3 = await waitForStop(duel.order3d, log);
  while (o3.status !== "storyboard_ready" && (await proceed(o3))) o3 = await waitForStop(duel.order3d, log);
  if (o3.status !== "storyboard_ready") duel.notes.push(stopNote(o3));

  duel.storyboardSheet = await storyboardSheet(duel);
  await writeDuelReport(duel);
  return saveDuel(duel);
}

/* ------------------------------ fix ------------------------------ */

export interface DuelFixTarget {
  orderId: string;
  look: "2d" | "3d";
  sceneIndex: number;
  note?: string;
}

/**
 * The frames to draw again before the clips: every shot the whole-storyboard
 * review marked (its shot verdict or the junction into it), and every shot
 * whose frame that review already sent back without the money to redraw it.
 */
export function duelFixTargets(duel: DuelState): DuelFixTarget[] {
  const out: DuelFixTarget[] = [];
  for (const id of [duel.order2d, duel.order3d]) {
    const o = id ? getOrder(id) : undefined;
    if (!o || o.storyboardApproved) continue;
    const notes = new Map<number, string[]>();
    const add = (i: number, note?: string) => {
      if (!o.scenes[i]) return;
      const list = notes.get(i) ?? [];
      if (note?.trim() && !list.includes(note.trim())) list.push(note.trim());
      notes.set(i, list);
    };
    // Only what blocks: a cosmetic note is kept in the report, not redrawn.
    for (const s of o.storyboardReview?.shots ?? []) if (!s.ok && s.blocking !== false) add(s.shot - 1, s.problem);
    for (const j of o.storyboardReview?.junctions ?? []) if (!j.ok && j.blocking !== false) add(j.shot - 1, j.problem);
    o.scenes.forEach((s, i) => {
      if (!s.visualAssets?.startFrame) add(i, s.visualAssets?.startRejectNote);
    });
    for (const [sceneIndex, list] of [...notes.entries()].sort((a, b) => a[0] - b[0])) {
      out.push({ orderId: o.id, look: o.look === "3d" ? "3d" : "2d", sceneIndex, note: list.join(" ") || undefined });
    }
  }
  return out;
}

/** Paid «fix» step: only the marked frames, one image each (+ its end frame where the shot has one). */
export async function planDuelFix(duel: DuelState): Promise<DuelPlan & { targets: DuelFixTarget[] }> {
  await initOrderStore();
  const targets = duelFixTargets(duel);
  let planned = 0;
  let estimateUsd = 0;
  const lines: string[] = [];
  for (const t of targets) {
    const o = getOrder(t.orderId)!;
    const image = resolveWaveSpeedImageModel(o.imageModel);
    const n = 1 + (needsEndFrame(o.scenes[t.sceneIndex]) ? 1 : 0);
    planned += n;
    estimateUsd += n * image.approxPriceUsd;
    const note = (t.note ?? "по замечанию проверки").replace(/\s+/g, " ");
    lines.push(`${t.look.toUpperCase()}, план ${t.sceneIndex + 1}: ${note.length > 150 ? `${note.slice(0, 150)}…` : note}`);
  }
  lines.push(
    `Перерисовки после проверки: до ${planned} кадров (только если Claude забракует)`,
    "Видео в этом шаге запрещено (лимит видеозаданий = 0)."
  );
  return {
    step: "fix",
    images: { planned, max: planned * 2 },
    videos: { planned: 0, max: 0 },
    audio: { planned: 0, max: 0 },
    estimateUsd,
    lines,
    targets,
  };
}

/** Draws the marked frames again in both looks, checks them, rebuilds the sheet and the report. */
export async function duelFix(opts: { duelId?: string; acceptPaused?: boolean; log?: (s: string) => void } = {}): Promise<DuelState> {
  const log = opts.log ?? ((s: string) => console.log(s));
  await initOrderStore();
  const duel = await loadDuel(opts.duelId);
  if (!duel) throw new Error("Дуэль не найдена: сначала шаг storyboard.");
  duel.notes = [];
  const targets = duelFixTargets(duel);
  // The orders are resumed here on purpose: a failure later in this run is
  // continued once, a refusal by the new limit never.
  const proceed = makeProceed(Boolean(opts.acceptPaused), log, new Set());
  const ids = Array.from(new Set(targets.map((t) => t.orderId)));
  for (const id of ids) {
    const items = targets.filter((t) => t.orderId === id).map((t) => ({ sceneIndex: t.sceneIndex, note: t.note }));
    log(`  [${getOrder(id)?.look ?? "2d"}] перерисовываем планы ${items.map((x) => x.sceneIndex + 1).join(", ")}`);
    await redrawStartFrames(id, items);
  }
  for (const id of ids) {
    let o = await waitForStop(id, log);
    while (o.status !== "storyboard_ready" && (await proceed(o))) o = await waitForStop(id, log);
    if (o.status !== "storyboard_ready") duel.notes.push(stopNote(o));
  }
  duel.storyboardSheet = await storyboardSheet(duel);
  await writeDuelReport(duel);
  return saveDuel(duel);
}

/**
 * Free step after a voice fix: both looks are voiced again (the frames stay),
 * each shot gets its length from the new recordings, clips made for the old
 * lengths are dropped, the director and the storyboard review run again.
 * The CLI arms a limit of zero new images and clips around it.
 */
export async function duelRevoice(opts: { duelId?: string; log?: (s: string) => void } = {}): Promise<DuelState> {
  const log = opts.log ?? ((s: string) => console.log(s));
  await initOrderStore();
  const duel = await loadDuel(opts.duelId);
  if (!duel?.order3d) throw new Error("Дуэль не найдена или её раскадровка не готова: сначала шаг storyboard.");
  duel.notes = [];
  for (const id of [duel.order2d, duel.order3d]) {
    log(`  [${getOrder(id)?.look ?? "2d"}] переозвучка: голоса заново, длина планов по новым записям`);
    await revoiceOrder(id);
    const o = await waitForStop(id, log);
    if (o.status !== "storyboard_ready") duel.notes.push(stopNote(o));
    const sec = o.scenes.map((s) => (s.shotSeconds ?? 0).toFixed(1)).join(" / ");
    log(`  [${o.look ?? "2d"}] длина планов теперь: ${sec} с`);
  }
  duel.storyboardSheet = await storyboardSheet(duel);
  await writeDuelReport(duel);
  return saveDuel(duel);
}

/**
 * Paid step 2: both storyboards approved, clips (best of N, Claude picks),
 * the release of each look, and one video with both side by side.
 */
export async function duelVideo(opts: { duelId?: string; acceptPaused?: boolean; log?: (s: string) => void } = {}): Promise<DuelState> {
  const log = opts.log ?? ((s: string) => console.log(s));
  await initOrderStore();
  const duel = await loadDuel(opts.duelId);
  const proceed = makeProceed(Boolean(opts.acceptPaused), log, failedNow(duel));
  if (duel) duel.notes = [];
  if (!duel?.order3d) throw new Error("Дуэль не найдена или её раскадровка не готова: сначала шаг storyboard.");
  // One look after the other: if the first one hits the limit, the second is not started.
  for (const id of [duel.order2d, duel.order3d]) {
    let o = getOrder(id)!;
    if (o.status === "storyboard_ready") {
      await approveStoryboard(id);
      o = await waitForStop(id, log);
    } else if (o.status !== "completed") {
      if (await proceed(o)) o = await waitForStop(id, log);
    }
    while (o.status !== "completed" && (await proceed(o))) o = await waitForStop(id, log);
    if (o.status !== "completed") {
      duel.notes.push(stopNote(o));
      await writeDuelReport(duel);
      return saveDuel(duel);
    }
  }
  duel.sideBySide = await sideBySide(duel);
  await writeDuelReport(duel);
  return saveDuel(duel);
}

/* ------------------------------ outputs ------------------------------ */

/** Rows: portraits, master frames, then every shot's start frame; left 2D, right 3D. */
export async function storyboardSheet(duel: DuelState): Promise<string | undefined> {
  const a = getOrder(duel.order2d);
  const b = duel.order3d ? getOrder(duel.order3d) : undefined;
  if (!a || !b) return undefined;
  // First the people: each drawn portrait next to its 3D twin (likeness at a glance).
  const ids = Array.from(new Set(a.scenes.flatMap((s) => [s.characterId, ...(s.visibleIds ?? [])])));
  // A shot whose frame the checks rejected (and the limit kept from redrawing)
  // shows its last rejected version in a red frame instead of a grey gap.
  type Cell = string | { rejected: string } | undefined;
  const startOf = async (o: VideoOrder, i: number): Promise<Cell> => {
    const p = o.scenes[i]?.visualAssets?.startFrame?.localPath;
    if (p && fileReady(p)) return p;
    const dir = path.join(getOrderDir(o.id), "visuals");
    const last = (await fs.readdir(dir).catch(() => [] as string[]))
      .filter((f) => f.startsWith(`scene_${i}_start.png.rejected_`))
      .sort()
      .pop();
    return last ? { rejected: path.join(dir, last) } : undefined;
  };
  const rows: Array<[Cell, Cell]> = [
    ...ids.map((id): [Cell, Cell] => [getCharacter2dPortraitPath(id), portrait3dPath(id)]),
    [a.episodeVisualBible?.masterAsset?.localPath, b.episodeVisualBible?.masterAsset?.localPath],
  ];
  for (let i = 0; i < a.scenes.length; i++) rows.push([await startOf(a, i), await startOf(b, i)]);
  const inputs: string[] = [];
  const parts: string[] = [];
  let k = 0;
  const cell = async (c: Cell) => {
    const p = typeof c === "string" ? c : c?.rejected;
    const ok = p && (await fs.stat(p).then(() => true).catch(() => false));
    if (ok) inputs.push("-i", p!);
    else inputs.push("-f", "lavfi", "-i", "color=c=gray:s=360x640:d=1");
    const mark = ok && typeof c === "object" ? ",drawbox=x=0:y=0:w=iw:h=ih:color=red:t=10" : "";
    parts.push(`[${k}:v]scale=360:640:force_original_aspect_ratio=decrease,pad=360:640:(ow-iw)/2:(oh-ih)/2:color=white,setsar=1${mark}[c${k}]`);
    return `[c${k++}]`;
  };
  const rowLabels: string[] = [];
  for (let r = 0; r < rows.length; r++) {
    const l = await cell(rows[r][0]);
    const rr = await cell(rows[r][1]);
    parts.push(`${l}${rr}hstack=inputs=2[r${r}]`);
    rowLabels.push(`[r${r}]`);
  }
  parts.push(`${rowLabels.join("")}vstack=inputs=${rows.length}[out]`);
  const out = path.join(duelDir(duel.id), "storyboard_2d_vs_3d.png");
  await fs.mkdir(path.dirname(out), { recursive: true });
  await exec("ffmpeg", ["-v", "error", "-y", ...inputs, "-filter_complex", parts.join(";"), "-map", "[out]", "-frames:v", "1", out]);
  return out;
}

/** Both releases side by side (RU), the 2D version's sound: the voices are the same files. */
async function sideBySide(duel: DuelState): Promise<string | undefined> {
  const left = path.join(getOrderDir(duel.order2d), "video-ru.mp4");
  const right = path.join(getOrderDir(duel.order3d!), "video-ru.mp4");
  const out = path.join(duelDir(duel.id), "side_by_side_ru.mp4");
  await exec("ffmpeg", [
    "-v", "error", "-y", "-i", left, "-i", right,
    "-filter_complex", "[0:v]scale=540:960,setsar=1[a];[1:v]scale=540:960,setsar=1[b];[a][b]hstack=inputs=2[v]",
    "-map", "[v]", "-map", "0:a?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out,
  ]);
  return out;
}

interface LookSummary {
  look: string;
  orderId: string;
  status: string;
  wavespeedUsd: number;
  claudeUsd: number;
  framesChecked: number;
  framesPassed: number;
  framesRedrawn: number;
  /** Shots left without a checked start frame (rejected and not redrawn). */
  framesUnchecked: number;
  storyboardPassed?: boolean;
  storyboardNotes?: string;
  takes: number;
  usableTakes: number;
  shots: Array<{
    shot: number;
    frame: string;
    takes: Array<{ take: number; usable?: boolean; score?: number; defects?: string }>;
    chosen?: number;
    segment?: string;
    clipNotes?: string;
    motionPrompt?: string;
  }>;
}

function summarize(o: VideoOrder, spent: Record<string, number>): LookSummary {
  let framesChecked = 0;
  let framesPassed = 0;
  let framesRedrawn = 0;
  let takes = 0;
  let usableTakes = 0;
  const shots = o.scenes.map((s, i) => {
    const a = s.visualAssets ?? {};
    for (const qa of [a.keyframeQa, a.endFrameQa]) {
      if (!qa) continue;
      framesChecked += 1;
      if (qa.passed) framesPassed += 1;
    }
    // The whole-storyboard redraw bumps the end counter of a shot that has no
    // end frame too (it is a reservation-key suffix): count it only where one is drawn.
    framesRedrawn += (a.startAttempts ?? 0) + (needsEndFrame(s) ? (a.endAttempts ?? 0) : 0);
    const t = (a.clipTakes ?? []).map((x) => ({ take: x.take, usable: x.usable, score: x.score, defects: x.defects }));
    takes += t.length;
    usableTakes += t.filter((x) => x.usable).length;
    return {
      shot: i + 1,
      frame: a.keyframeQa ? `${a.keyframeQa.passed ? "принят" : "НЕ принят"}: ${a.keyframeQa.notes}` : "не проверялся",
      takes: t,
      chosen: a.clipQa?.bestTake,
      segment: a.clipSegment ? `${a.clipSegment.startSec.toFixed(1)}–${a.clipSegment.endSec.toFixed(1)} с` : undefined,
      clipNotes: a.clipQa?.notes,
      motionPrompt: a.motionPrompt?.text,
    };
  });
  const m = o.episodeVisualBible?.masterQa;
  if (m) {
    framesChecked += 1;
    if (m.passed) framesPassed += 1;
  }
  framesRedrawn += o.episodeVisualBible?.masterAttempts ?? 0;
  return {
    look: o.look ?? "2d",
    orderId: o.id,
    status: o.status,
    wavespeedUsd: Number((spent[o.id] ?? 0).toFixed(4)),
    claudeUsd: Number((o.cost.thinkingUsd ?? 0).toFixed(4)),
    framesChecked,
    framesPassed,
    framesRedrawn,
    framesUnchecked: o.scenes.filter((s) => !s.visualAssets?.keyframeQa).length,
    // A review that sent shots back for redrawing is cleared with them: its
    // reasons stay in storyboardAutoRedrawn.
    storyboardPassed: o.storyboardReview?.passed ?? (o.storyboardAutoRedrawn?.length ? false : undefined),
    storyboardNotes:
      o.storyboardReview?.notes ??
      (o.storyboardAutoRedrawn?.length
        ? `Отправлены на перерисовку: ${o.storyboardAutoRedrawn.map((r) => `план ${r.shot} — ${r.reason}`).join(" ")}`
        : undefined),
    takes,
    usableTakes,
    shots,
  };
}

export async function writeDuelReport(duel: DuelState): Promise<{ json: string; md: string }> {
  const ledger = await ledgerSummary();
  const looks = [duel.order2d, duel.order3d]
    .filter((x): x is string => Boolean(x))
    .map((id) => getOrder(id))
    .filter((o): o is VideoOrder => Boolean(o))
    .map((o) => summarize(o, ledger.byOrderUsd));
  const dir = duelDir(duel.id);
  await fs.mkdir(dir, { recursive: true });
  const json = path.join(dir, "report.json");
  await fs.writeFile(json, JSON.stringify({ duel, looks }, null, 2));
  const md: string[] = [
    `# Дуэль стилей «Щёлк» — ${duel.id}`,
    "",
    "Один и тот же запрос в двух стилях: тот же сценарий, те же голоса, те же задания режиссёра анимации, те же композиции (3D-раскадровка — перерисовка 2D один к одному), одинаковое число дублей и тот же судья.",
    "",
    "| | 2D, рисованный | 3D, реалистичный |",
    "|---|---|---|",
  ];
  const [a, b] = [looks.find((l) => l.look === "2d"), looks.find((l) => l.look === "3d")];
  const row = (name: string, f: (l: LookSummary) => string) => md.push(`| ${name} | ${a ? f(a) : "—"} | ${b ? f(b) : "—"} |`);
  const STATUS_RU: Record<string, string> = {
    completed: "готово",
    storyboard_ready: "раскадровка ждёт утверждения",
    waiting_visual_review: "пауза: ждёт решения",
    failed: "остановлен",
  };
  row("Статус", (l) => STATUS_RU[l.status] ?? l.status);
  row("WaveSpeed, $", (l) => l.wavespeedUsd.toFixed(3));
  row("Claude, $", (l) => l.claudeUsd.toFixed(3));
  row("Кадры прошли проверку Claude", (l) => `${l.framesPassed} из ${l.framesChecked}${l.framesUnchecked ? `, без проверки ${l.framesUnchecked}` : ""}; перерисовок ${l.framesRedrawn}`);
  row("Раскадровка целиком", (l) => (l.storyboardPassed === undefined ? "—" : l.storyboardPassed ? "без замечаний" : "есть замечания"));
  row("Годных дублей", (l) => (l.takes ? `${l.usableTakes} из ${l.takes} (${Math.round((100 * l.usableTakes) / l.takes)}%)` : "—"));
  for (const l of looks) {
    md.push("", `## ${l.look === "3d" ? "3D, реалистичный" : "2D, рисованный"} — ${l.orderId}`);
    if (l.storyboardNotes) md.push("", `Раскадровка: ${l.storyboardNotes}`);
    for (const s of l.shots) {
      md.push("", `**План ${s.shot}.** Кадр: ${s.frame}`);
      if (s.takes.length) {
        md.push(`Дубли: ${s.takes.map((t) => `${t.take}${t.usable ? " ✓" : " ✗"}${t.score !== undefined ? ` (${t.score})` : ""}${t.defects ? ` — ${t.defects}` : ""}`).join("; ")}.`);
        md.push(`Выбран дубль ${s.chosen ?? "—"}${s.segment ? `, на экран ${s.segment}` : ""}.${s.clipNotes ? ` ${s.clipNotes}` : ""}`);
      }
    }
  }
  // Likeness of the 3D twins to our drawn characters (the check kept next to each twin).
  const heroes = Array.from(new Set((getOrder(duel.order2d)?.scenes ?? []).flatMap((s) => [s.characterId, ...(s.visibleIds ?? [])])));
  const twinLines: string[] = [];
  for (const id of heroes) {
    const qaPath = portrait3dPath(id).replace(/\.png$/, ".qa.json");
    const rec = await fs.readFile(qaPath, "utf8").then((t) => JSON.parse(t) as { qa?: { passed?: boolean; notes?: string } | null }).catch(() => undefined);
    const name = getCharacterById(id).nameRu;
    twinLines.push(
      !fileReady(portrait3dPath(id))
        ? `- ${name}: 3D-портрета нет.`
        : rec?.qa
          ? `- ${name}: сходство с рисованным героем ${rec.qa.passed ? "подтверждено" : "НЕ подтверждено"}. ${rec.qa.notes ?? ""}`
          : `- ${name}: 3D-портрет есть, проверка сходства не записана.`
    );
  }
  if (twinLines.length) md.push("", "## 3D-портреты героев", "", ...twinLines);
  if (duel.notes.length) md.push("", "## Остановки", "", ...duel.notes.map((n) => `- ${n}`));
  md.push("", "Файлы: storyboard_2d_vs_3d.png (слева 2D, справа 3D; сверху портреты героев, затем мастер-кадр и начальные кадры планов; в красной рамке — кадр, забракованный проверкой и не перерисованный), side_by_side_ru.mp4 (после шага video).");
  const mdPath = path.join(dir, "report.md");
  await fs.writeFile(mdPath, `${md.join("\n")}\n`);
  return { json, md: mdPath };
}
```
