import { getCharacterById } from "./cast.js";
import { hasThinkingKey, js, runThinkingJson } from "./llm.js";
import { buildDefaultShotPlan, describeCharacterAppearanceForPrompt, describeSpeech } from "./visualStyle.js";
import type { SceneItem } from "./types.js";

/**
 * The animation director: Claude looks at the frames already drawn for a shot
 * and writes the video model's task — motion only, in positive phrasing, one
 * main action, 40–80 words. The studio's own template used to retell the
 * picture and list what must not happen (≈250 words), and the model followed
 * the picture and the prohibitions rather than the performance: a backward
 * glide instead of rising, closed mouths for a speaking hero.
 *
 * Practice of the community (2026-12-03 review): describe only the motion,
 * do not re-describe the image, one action per shot, positive phrasing. The
 * code adds only the order of the reference images after this text.
 */

export interface MotionDirection {
  /** The director's English text for the video model (motion only). */
  prompt: string;
  model: string;
  costUsd?: number;
  /** Problems the text still had after the director's second try (logged, not fatal). */
  warnings: string[];
  createdAt: string;
}

const DIRECTOR_SCHEMA = js.obj({ prompt: js.str });

const NEGATION_RE = /\b(no|not|never|without|avoid|don't|doesn't|won't|can't|cannot)\b|n't\b/i;

/** What is wrong with a motion text: Cyrillic, length, prohibitions. */
export function motionPromptIssues(text: string): string[] {
  const issues: string[] = [];
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (/[Ѐ-ӿ]/.test(text)) issues.push("в тексте есть кириллица: видеомодель читает только английский");
  if (words < 25) issues.push(`слишком коротко (${words} слов, нужно 40–80)`);
  if (words > 100) issues.push(`слишком длинно (${words} слов, нужно 40–80)`);
  const neg = text.match(NEGATION_RE);
  if (neg) issues.push(`запрет «${neg[0]}»: пиши, что происходит, а не чего не должно быть`);
  return issues;
}

/** Seconds the Russian way: 3,5. */
const ru = (x: number) => x.toFixed(1).replace(".", ",");

/** People of the shot as the reference line names them. */
function nameOf(id: string): string {
  return describeCharacterAppearanceForPrompt(id).split(":")[0].replace(/\s*\(.*$/, "").trim();
}

export function buildDirectorPrompt(params: {
  scene: SceneItem;
  hasEndFrame: boolean;
  clipSeconds: number;
  onScreenSeconds: number;
  rejectNote?: string;
  previousIssues?: string[];
  /** English blocking from the shot's Blender blockout: places, walks, gestures, camera. */
  blockingNote?: string;
}): string {
  const { scene } = params;
  const plan = scene.shotPlan ?? buildDefaultShotPlan(scene);
  const ids = Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])]));
  const people = ids.map((id) => `${nameOf(id)} — ${getCharacterById(id).nameRu}, ${describeCharacterAppearanceForPrompt(id).split(":")[0].replace(/^[^(]*\(?/, "").replace(/\)$/, "")}`);
  const segment = !params.hasEndFrame && params.onScreenSeconds < params.clipSeconds - 0.25;
  const timing = params.hasEndFrame
    ? `Клип ${params.clipSeconds} с, весь идёт в монтаж. Движение должно прийти точно в конечный кадр (второе изображение) и последние ~0,7 с держать его.`
    : segment
      ? `Клип ${params.clipSeconds} с, на экран пойдёт лучший отрезок ~${ru(params.onScreenSeconds)} с. Главное действие начинается сразу (к 0,5 с) и укладывается примерно в ${ru(Math.min(params.clipSeconds - 0.5, params.onScreenSeconds + 1))} с; дальше — естественное завершение движения.`
      : `Клип ${params.clipSeconds} с, весь идёт в монтаж; последние ~0,7 с — естественное завершение движения.`;
  const small = plan.shotSize === "wide";
  return [
    `Выше — ${params.hasEndFrame ? "начальный и конечный кадры плана, уже нарисованные" : "начальный кадр плана, уже нарисованный"}. Напиши задание видеомодели: как этот кадр оживает.`,
    "",
    "ПЛАН (данные сценария; английские поля — как их написали сценаристы):",
    `- Люди в кадре: ${people.join("; ")}.`,
    `- Крупность: ${plan.shotSize}. Главное действие: ${plan.observableAction}.`,
    plan.motionBeats?.length ? `- Фазы по сценарию: ${plan.motionBeats.join(" | ")}.` : "",
    plan.handsAndProps ? `- Руки и предметы: ${plan.handsAndProps}.` : "",
    plan.propsInFrame?.length ? `- Предметы в кадре: ${plan.propsInFrame.join("; ")}.` : "",
    plan.propStartState || plan.propEndState ? `- Предмет: ${plan.propStartState || "—"} → ${plan.propEndState || "—"}.` : "",
    plan.expressionStart || plan.expressionEnd ? `- Лицо: ${plan.expressionStart || "—"} → ${plan.expressionEnd || "—"}.` : "",
    plan.reactionNote ? `- Реакция: ${plan.reactionNote}.` : "",
    `- Речь (факты о времени): ${describeSpeech(scene)}`,
    scene.ruNarration?.trim() ? `- Реплика (для понимания смысла и длины, не для видеомодели): «${scene.ruNarration.trim()}»${scene.replyRu?.trim() ? ` — ответ: «${scene.replyRu.trim()}»` : ""}.` : "",
    `- Камера: ${plan.cameraMotion || "locked"}. Фон: ${plan.envMotion || "—"}.`,
    params.blockingNote ? `- Расстановка по болванке Blender (кадры нарисованы по ней; движение должно с ней совпасть): ${params.blockingNote}.` : "",
    `- Время: ${timing}`,
    params.rejectNote ? `- Прошлый клип этого плана отбракован: ${params.rejectNote}. Сформулируй так, чтобы этого не случилось, — утвердительно.` : "",
    "",
    "КАК ПИСАТЬ:",
    "- По-английски, 40–80 слов, одним абзацем, в настоящем времени.",
    "- Только движение и изменение во времени: кто двигается, как, в каком порядке, примерно к какой секунде; камера; лёгкое движение фона. Внешность, одежду, комнату, свет и стиль не описывай — они уже на картинке.",
    "- Одно главное действие. Остальные в кадре реагируют спокойно: слушают, смотрят, дышат.",
    params.hasEndFrame || params.blockingNote
      ? `- Места людей задают ${params.hasEndFrame ? "начальный и конечный кадры" : "начальный кадр"}${params.blockingNote ? " и болванка" : ""}, а не текст сценария. Если фазы просят перемещения (пересесть, подвинуться, подойти), а человек ${params.hasEndFrame ? "в обоих кадрах" : "по болванке"} на одном и том же месте, — он остаётся на месте и играет жестом, поворотом головы и репликой. Перемещение, которого нет в кадрах, видеомодель доигрывает вставанием и скачком.`
      : "",
    "- Людей называй по имени и положению в кадре при первом упоминании (например «Anvar, the old man seated on the right»), потом по имени. Имена — как в списке выше (первое слово до тире).",
    "- Пиши, что происходит, а не чего не должно быть: без слов no, not, never, without, avoid и без списков запретов. Вместо «ноги не скользят» — «each step plants firmly on the ground».",
    "- Естественная механика тела: вставание — наклон вперёд, упор руками, выпрямление на месте; ходьба — шаги вперёд по направлению взгляда; присесть — сгибая колени. Движения ровные и законченные.",
    "- Речь: если герой говорит в кадре, он обращается к собеседнику, рот двигается естественно в такт словам, лёгкий жест; слушающий слушает с закрытым ртом. Если реплика за кадром или это закадровый текст — все в кадре молчат с сомкнутыми губами.",
    small
      ? "- План общий, лица маленькие: играй телом и поворотом головы, без игры глазами и бровями."
      : "- Лицо: смена выражения постепенная, в середине клипа; глаза открыты и смотрят туда, куда смотрит герой по плану.",
    params.previousIssues?.length ? `\nПрошлая версия твоего текста не подошла: ${params.previousIssues.join("; ")}. Исправь.` : "",
    "",
    "Ответ: JSON { prompt } — только текст задания.",
  ]
    .filter((l) => l !== "")
    .join("\n");
}

/**
 * Writes the motion task for one shot. Returns undefined when no Claude key
 * is configured (tests, simulation without Claude): the caller then uses the
 * studio's template.
 */
export async function directMotion(params: {
  scene: SceneItem;
  startFramePath: string;
  endFramePath?: string;
  clipSeconds: number;
  onScreenSeconds: number;
  rejectNote?: string;
  blockingNote?: string;
}): Promise<MotionDirection | undefined> {
  if (!hasThinkingKey()) return undefined;
  const images = [
    { path: params.startFramePath, caption: "Начальный кадр плана:", maxSide: 768 },
    ...(params.endFramePath ? [{ path: params.endFramePath, caption: "Конечный кадр плана:", maxSide: 768 }] : []),
  ];
  let issues: string[] = [];
  let cost = 0;
  let model = "";
  let text = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await runThinkingJson<{ prompt?: string }>({
      role: "animation_director",
      system:
        "Ты режиссёр анимации. Видеомодель уже видит кадр; твоя задача — коротко и точно сказать ей, как кадр оживает: одно действие, естественная механика тела, утвердительные формулировки.",
      prompt: buildDirectorPrompt({
        scene: params.scene,
        hasEndFrame: Boolean(params.endFramePath),
        clipSeconds: params.clipSeconds,
        onScreenSeconds: params.onScreenSeconds,
        rejectNote: params.rejectNote,
        previousIssues: attempt ? issues : undefined,
        blockingNote: params.blockingNote,
      }),
      images,
      schema: DIRECTOR_SCHEMA,
      maxTokens: 6000,
      timeoutMs: 120_000,
    });
    cost += res.usage.usd;
    model = res.model;
    text = (res.data.prompt ?? "").replace(/\s+/g, " ").trim();
    issues = motionPromptIssues(text);
    if (!issues.length) break;
  }
  // Cyrillic or a wrong length cannot go to the video model; a stray "no"
  // can (logged as a warning).
  const fatal = issues.filter((i) => !i.startsWith("запрет"));
  if (fatal.length) throw new Error(`Режиссёр анимации не справился: ${fatal.join("; ")}`);
  return { prompt: text, model, costUsd: cost, warnings: issues, createdAt: new Date().toISOString() };
}

/**
 * The text that goes to the video model: the director's motion, then only
 * what the code knows and the picture cannot say — which frame is first and
 * last, and the order of the reference images.
 */
export function composeDirectedPrompt(params: {
  motion: string;
  hasEndFrame: boolean;
  /** Reference images in order: "master" or a character id. */
  references: string[];
}): string {
  const refs = params.references;
  return [
    params.motion.trim(),
    params.hasEndFrame ? "The opening keyframe is the first frame and the ending keyframe is the last frame of the shot." : "",
    refs.length
      ? `Reference images in order: ${refs
          .map((r, k) => {
            if (r === "master") return `${k + 1} — master shot of this room (places and sizes)`;
            const [id, view] = r.split("@");
            return view ? `${k + 1} — ${nameOf(id)}, ${view.replace("_", "-")} view` : `${k + 1} — ${nameOf(id)}`;
          })
          .join("; ")}.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}
