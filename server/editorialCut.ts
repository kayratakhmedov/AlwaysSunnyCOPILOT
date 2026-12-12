import { js, modelLabel, runThinkingJson } from "./llm.js";
import { PACK_EMOTIONS, type PackEmotion } from "./castPack.js";
import { missingLibraryTagsSync, SFX_VOCABULARY } from "./soundDesign.js";
import type { SceneItem, VideoOrder } from "./types.js";

const cuts = ["hold", "wide_detail", "detail_wide", "reaction", "motion"] as const;
type Cut = typeof cuts[number];
export interface EditorialPanel {
  cut: Cut;
  focusX: number;
  focusY: number;
  emotion: PackEmotion;
  fact: number;
  figure?: string;
  /** Last panel only: returns to the first illustration and ends on its opening frame, so the short replays seamlessly. Costs no new art. */
  loop?: boolean;
}

interface Board {
  titleRu: string;
  titleUz: string;
  /** The whole story in two sentences: what is at stake, and how it ends. */
  conflictRu: string;
  payoffRu: string;
  panels: Array<EditorialPanel & {
    ru: string; uz: string; imageEn: string; stagingRu: string;
    seconds: number; sfx: string;
  }>;
}

const schema = js.obj({
  titleRu: js.str, titleUz: js.str, conflictRu: js.str, payoffRu: js.str,
  panels: js.arr(js.obj({
    ru: js.str, uz: js.str, imageEn: js.str, stagingRu: js.str, seconds: js.int,
    cut: js.oneOf(cuts), focusX: js.num, focusY: js.num, emotion: js.oneOf(PACK_EMOTIONS),
    fact: js.int, sfx: js.str, figure: js.str, loop: js.bool,
  })),
});

export function toEditorialScenes(board: Board): SceneItem[] {
  if (!Array.isArray(board.panels) || !board.panels.length) throw Error("Сценарист вернул пустую раскадровку.");
  const first = board.panels[0];
  const last = board.panels.length - 1;
  return board.panels.map((raw, index) => {
    // A loop is the last panel coming back to the first picture: same art, same opening frame.
    const loop = index === last && index > 0 && raw.loop === true && first.cut !== "reaction" && first.cut !== "motion";
    const p = loop ? { ...raw, cut: "hold" as Cut, imageEn: first.imageEn, focusX: first.focusX, focusY: first.focusY, figure: first.figure, fact: first.fact } : raw;
    return {
    index, characterId: "MASHA", characterNameRu: "Маша", characterNameUz: "Masha",
    visibleIds: p.cut === "reaction" ? ["MASHA"] : [], speakerRuId: "MASHA", speakerUzId: "MADINA",
    speechType: "narration", settingSheet: "study",
    sceneTitleRu: p.stagingRu, sceneTitleUz: p.uz, stagingRu: p.stagingRu,
    visualDirection: p.imageEn, action: p.stagingRu, emotionBefore: "", emotionAfter: p.emotion,
    soundEvent: p.sfx, sfxTags: SFX_VOCABULARY.some(t => t === p.sfx) ? [p.sfx] : [],
    ruNarration: p.ru, ruSubtitle: p.ru, uzNarration: p.uz, uzSubtitle: p.uz, targetSeconds: p.seconds,
    editorialPanel: { cut: p.cut, focusX: p.focusX, focusY: p.focusY, emotion: p.emotion, fact: p.fact, figure: p.figure?.trim() || undefined, ...(loop ? { loop: true } : {}) },
  } as SceneItem;
  });
}

/** Panels that need their own art (a loop reuses the first illustration). */
export function paidIllustrations(scenes: SceneItem[]): number {
  return scenes.filter((s) => !s.editorialPanel?.loop).length;
}

/** Calls to action the owner does not want at the end of a short (RU and UZ). */
const CALL_TO_ACTION = /подпиш|подписыва|став(ьте|ь) лайк|лайкни|пиш(ите|и) в коммент|напиш(ите|и) в коммент|поделись|поделитесь|жми(те)? на|колокольч|obuna|layk|izoh(lar)?da|kanalimiz|kanalga/iu;

type Brief = Pick<VideoOrder, "topic" | "theses" | "coreMessage" | "verifiedFacts" | "durationMode" | "audience" | "editorialMode" | "viewerGoal" | "allowMotionInsert">;

function topicWords(s: string): string[] {
  return (s.toLowerCase().match(/[а-яёa-z]{4,}/gu) ?? [])
    .filter(w => !/^(сдел|сним|ролик|корот|видео|сюжет|расск|покаж|выпус|объяс|почему|котор|этот|этого|такой)/.test(w))
    .map(w => w.slice(0, Math.max(4, w.length - 2)));
}

/** Executed for generated boards, owner revisions and approval, before purchasing artwork. */
export function editorialIssues(brief: Brief, scenes: SceneItem[]): string[] {
  const issues: string[] = [];
  const pilot = brief.durationMode === "pilot";
  const [min, max] = pilot ? [3, 4] : [7, 10];
  const total = scenes.reduce((n,s) => n + s.targetSeconds, 0);
  if (scenes.length < min || scenes.length > max || !(total >= (pilot ? 15 : 40) && total <= (pilot ? 20 : 60)))
    issues.push(`Нужно ${min}–${max} иллюстраций общей длиной ${pilot ? "15–20" : "40–60"} с.`);
  const opening = scenes.slice(0,2).map(s => s.ruNarration).join(" ").toLowerCase();
  const anchors = topicWords(brief.topic);
  if (anchors.length && !anchors.some(w => opening.includes(w))) issues.push("В первых двух репликах зритель должен услышать предмет заказа.");
  const requestedEvent = /побед|победил|чемпион|выигра|рекорд|итог[иа]|результат.{0,18}(турнир|выбор)|вступил.{0,8}силу/iu.test(brief.topic + " " + brief.theses);
  const hasFacts = brief.verifiedFacts.some(f => /^ФАКТ\s*:/iu.test(f));
  if (requestedEvent && hasFacts) {
    const middleNames = (s: string) => [...s.matchAll(/(?<=[а-яёa-z,]\s)[А-ЯЁA-Z][а-яёa-z]{3,}/gu)].map(m => m[0]);
    const inFacts = brief.verifiedFacts.filter(f => /^ФАКТ\s*:/iu.test(f)).join(" ").toLowerCase();
    const names = middleNames(brief.topic).flatMap(topicWords).filter(w => inFacts.includes(w));
    if (names.length && !names.some(w => opening.includes(w)))
      issues.push("Назовите героя или участника подтверждённого события в начале выпуска.");
  }
  if (requestedEvent && !hasFacts) issues.push("Для заявленного события нужен подтверждённый факт. Проверьте исходные тезисы и источники.");
  if (hasFacts && !scenes.slice(0,2).some(s => (s.editorialPanel?.fact ?? 0) > 0))
    issues.push("Свяжите начало с проверенным фактом по теме.");
  if (scenes.filter(s => s.editorialPanel?.cut === "reaction").length > (pilot ? 1 : 2))
    issues.push("Ведущая заслоняет предмет выпуска. Оставьте одну-две реакции.");
  if (scenes.filter(s => s.editorialPanel?.cut === "motion").length > (brief.allowMotionInsert ? 1 : 0))
    issues.push("Анимированная вставка выходит за выбранный лимит клипов.");
  const setups = new Set<string>();
  let screens = 0;
  for (const s of scenes) {
    const p = s.editorialPanel;
    const label = `План ${s.index + 1}`;
    if (!p || !cuts.includes(p.cut) || !PACK_EMOTIONS.includes(p.emotion) ||
        ![p.focusX,p.focusY].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
      issues.push(`${label}: неверно задан монтаж или точка укрупнения.`); continue;
    }
    screens += p.cut === "hold" || p.cut === "motion" ? 1 : 2;
    const image = s.visualDirection?.trim().toLowerCase();
    if (!image || !s.stagingRu?.trim() || (setups.has(image) && !p.loop)) issues.push(`${label}: нужен самостоятельный зрительный образ.`);
    setups.add(image);
    if (!Number.isInteger(s.targetSeconds) || s.targetSeconds < 3 || s.targetSeconds > (p.cut === "hold" || p.cut === "motion" ? 4 : 8))
      issues.push(`${label}: один ракурс может занимать до 4 с, пара ракурсов — до 8 с.`);
    const fact = brief.verifiedFacts[p.fact - 1] ?? "";
    if (!Number.isInteger(p.fact) || p.fact < 0 || (p.fact > 0 && !/^ФАКТ\s*:/iu.test(fact)))
      issues.push(`${label}: выберите подтверждённый факт или обозначьте пример нулём.`);
    if (p.figure) {
      const compact = (value: string) => value.replace(/\s+/gu, "").replace(/[–—]/gu, "-").replace(/,/gu, ".");
      const figure = compact(p.figure);
      const inFact = compact(fact).split(/[^\d.:/%½¼¾+-]+/u);
      if (p.cut === "motion" || !/^[-+\d½¼¾][\d .,:/%½¼¾–—+-]{0,15}$/u.test(p.figure) ||
          !inFact.some(value => value.replace(/[.,:]+$/u, "") === figure)) {
        issues.push(`${label}: экранное число или счёт должны точно совпадать с проверенным фактом.`);
      }
    }
    for (const [lang, line] of [["RU",s.ruNarration],["UZ",s.uzNarration]]) {
      if (!line?.trim() || line.trim().split(/\s+/u).length > Math.ceil(s.targetSeconds * 2.6))
        issues.push(`${label} ${lang}: фраза должна помещаться в отведённое время.`);
      const numbers = (t: string) => t.match(/\d+(?:[.,]\d+)?/g)?.map(v => v.replace(",", ".")) ?? [];
      if (numbers(line ?? "").some(n => !numbers(fact).includes(n)))
        issues.push(`${label} ${lang}: число в реплике отсутствует в указанном факте.`);
    }
  }
  if (screens && total / screens > 4) issues.push("В среднем на один ракурс приходится больше четырёх секунд.");
  // Six-beat grammar: a hook that fits in about three seconds, and no calls to action.
  const hook = (scenes[0]?.ruNarration ?? "").split(/(?<=[.!?…])\s+/u)[0] ?? "";
  if (scenes.length && hook.trim().split(/\s+/u).length > 12)
    issues.push("Хук длиннее трёх секунд: первая фраза должна быть до 12 слов — вопрос или резкое утверждение.");
  for (const s of scenes) for (const line of [s.ruNarration, s.uzNarration])
    if (CALL_TO_ACTION.test(line ?? "")) { issues.push(`План ${s.index + 1}: без призывов подписаться или писать комментарии — финал выпуска это развязка.`); break; }
  scenes.forEach((s, i) => { if (s.editorialPanel?.loop && i !== scenes.length - 1) issues.push(`План ${i + 1}: петля возможна только в последнем плане.`); });
  return issues;
}

/** Content words of a line as 5-letter stems (Russian endings vary). */
function stems(line: string): Set<string> {
  return new Set((line.toLowerCase().match(/[а-яёa-z]{5,}/gu) ?? []).map((w) => w.slice(0, 5)));
}

/**
 * The owner's rule (2026-12-12): before anything is paid, the story must
 * say in one sentence what is at stake and in one how it ends, and the
 * episode must actually open on that conflict and close on that payoff.
 * A board that cannot do this is a list of facts, not a story.
 */
export function loglineIssues(logline: { conflictRu?: string; payoffRu?: string } | undefined, scenes: SceneItem[]): string[] {
  const issues: string[] = [];
  const conflict = logline?.conflictRu?.trim() ?? "";
  const payoff = logline?.payoffRu?.trim() ?? "";
  const oneSentence = (t: string) => t.split(/[.!?…]+\s+(?=[А-ЯЁA-Z])/u).length === 1 && t.split(/\s+/u).length <= 22;
  if (!conflict || !oneSentence(conflict)) issues.push("Конфликт выпуска нужно сказать одной фразой до 22 слов: что поставлено на карту.");
  if (!payoff || !oneSentence(payoff)) issues.push("Развязку нужно сказать одной фразой до 22 слов: чем всё закончилось.");
  if (issues.length || !scenes.length) return issues;
  const overlap = (a: Set<string>, text: string) => [...stems(text)].some((w) => a.has(w));
  const opening = scenes.slice(0, 3).map((s) => s.ruNarration).join(" ");
  const ending = scenes.slice(-2).map((s) => s.ruNarration).join(" ");
  if (!overlap(stems(conflict), opening)) issues.push("Первые три реплики не ставят заявленный конфликт.");
  if (!overlap(stems(payoff), ending)) issues.push("Последние две реплики не приходят к заявленной развязке.");
  return issues;
}

export async function writeEditorialBoard(brief: Brief, revision?: { scenes: SceneItem[]; instruction: string }) {
  const { topic, theses, coreMessage, durationMode, audience, editorialMode, viewerGoal, verifiedFacts } = brief;
  const input = { topic, theses, coreMessage, durationMode, audience, editorialMode, viewerGoal, verifiedFacts };
  const missing = new Set(missingLibraryTagsSync([...SFX_VOCABULARY]));
  const sounds = SFX_VOCABULARY.filter(t => !missing.has(t));
  const res = await runThinkingJson<Board>({
    role: "editorial_script", schema, maxTokens: 5500,
    system: "Ты автор коротких иллюстрированных объяснений Sunny Studio. Пиши разговорно, конкретно и естественно на русском и узбекском (латиница).",
    prompt: `Задание и материалы фактчека: ${JSON.stringify(input)}.
Хронометраж: ${brief.durationMode === "pilot" ? "3–4 иллюстрации, всего 15–20 с" : "7–10 иллюстраций, всего 40–60 с"}. Отдельный блок дикторского текста на иллюстрацию.
Структура истории в шесть частей: 1) ХУК — первая фраза до 12 слов (≈3 с), вопрос или резкое утверждение; первая иллюстрация уже показывает главный предмет, она же обложка. 2) ЗАВЯЗКА — что поставлено на карту, кто или что против. 3) ВОПРОС — можно отдать одну иллюстрацию cut=hold на 3 с, где Маша спрашивает зрителя «а как думаете…?», с паузой перед ответом. 4) РАСКРЫТИЕ — в 2–4 шага, ставки растут, каждая иллюстрация добавляет новое. 5) ПОВОРОТ — то, чего зритель не ждал. 6) ФИНАЛ — короткая реплика, которая разрешает вопрос хука; без призывов подписаться, ставить лайк или писать комментарии. Если финал возвращается к образу начала, поставь последней иллюстрации loop=true: монтаж повторит первую иллюстрацию и закончит ролик её первым кадром, чтобы он пересматривался без шва (новый рисунок не покупается). Иначе loop=false.
conflictRu — конфликт одной фразой, payoffRu — развязка одной фразой; первые три реплики ставят этот конфликт, последние две приходят к этой развязке. Перечень фактов без конфликта — провал.
Правила монтажа: каждая иллюстрация отвечает на вопрос, который только что задала реплика; сначала буквальное (настоящий предмет, место, документ), метафора — только после; ритм — быстро в хуке и раскрытии, медленнее в завязке и финале.
Сразу назови предмет выпуска. Если речь о победе, назови человека, событие и подтверждённый результат. Раскрой, почему исход был важен или неожиданен. Разреши в финале вопрос, поставленный в начале. Другие темы выстраивай по собственной причинной логике. Без придуманного очевидца, чужих цитат и обязательной семейной сценки.
В первых двух репликах используй факт по теме, если он подтверждён. fact — номер строки ФАКТ в общем массиве verifiedFacts (нумерация с 1) или 0 для наглядной аналогии/связки. Используй цифры только из этой строки. Не выдавай аналогию за хронику. Все проверяемые утверждения опираются на указанную строку.
Каждая иллюстрация показывает новую вещь, которая помогает понять следующую реплику: улику, сравнение, последствие. imageEn — конкретная самостоятельная композиция компактно по-английски; stagingRu — что зритель заметит и зачем. Рисунок без букв, цифр и портретов реальных людей. Точные слова передаются голосом и субтитрами. figure — короткое число, процент или счёт ровно в написании строки ФАКТ, если его важно увидеть. Монтаж наберёт его поверх рисунка заранее проверенными символами. Иначе пустая строка; для motion всегда пустая строка. Избегай повторяющихся вымышленных лиц. Ведущую при необходимости добавит монтаж из утверждённого листа.
${brief.allowMotionInsert ? "Допускается одна вставка cut=motion длиной 3–4 с только для действия, которое важно увидеть в движении. Опиши одно простое движение объекта в imageEn. Остальные иллюстрации монтируются локально." : "cut=motion запрещён, лимит платных клипов нулевой."}
cut: wide_detail — открой деталь внутри общей картинки, detail_wide — покажи контекст детали, reaction — после факта появится реакция Маши, hold — один короткий акцент до 4 с. Выбери по смыслу, чередуй. Один ракурс 2–4 с, пара до 8 с. focusX и focusY — положение значимой детали в пределах кадра от 0 до 1. Для reaction укажи emotion. Не больше ${brief.durationMode === "pilot" ? 1 : 2} реакций. Короткая речь с запасом на паузу. sfx — один подходящий звук из ${sounds.join(", ")} либо пустая строка.
${revision ? "Редактор просит: " + revision.instruction + ". Предыдущая раскадровка: " + JSON.stringify(revision.scenes.map(s => ({ ru:s.ruNarration, uz:s.uzNarration, imageEn:s.visualDirection, stagingRu:s.stagingRu, seconds:s.targetSeconds, ...s.editorialPanel }))) : ""}`,
  });
  return {
    scenes: toEditorialScenes(res.data), titleRu: res.data.titleRu, titleUz: res.data.titleUz,
    logline: { conflictRu: res.data.conflictRu?.trim() ?? "", payoffRu: res.data.payoffRu?.trim() ?? "" },
    model: modelLabel(res), usage: res.usage,
  };
}
