// What a viewer who swipes in 1.5 s notices first (second QA audit,
// 2026-12-13): a hook that warms up instead of starting the argument, and the
// same phrases episode after episode — the mark of "a cheap machine".
import type { SceneItem } from "./types.js";
import { normalizeUzbek } from "./uzbekScript.js";

/** A first line that introduces instead of arguing: the viewer is gone before the conflict. */
export const HOOK_WARMUP_PATTERNS: Array<{ re: RegExp; lang: "ru" | "uz" }> = [
  { lang: "ru", re: /^(всем )?(привет|здравствуйте|добрый (день|вечер))/iu },
  { lang: "ru", re: /^(сегодня|в этом (видео|выпуске)|давайте (разберёмся|поговорим|обсудим)|поговорим о|знаете ли вы|а вы знали)/iu },
  { lang: "ru", re: /^(многие (считают|думают|говорят)|есть мнение|существует (мнение|стереотип)|говорят, что)/iu },
  { lang: "uz", re: /^(assalomu alaykum|salom|xayrli (kun|kech))/iu },
  { lang: "uz", re: /^(bugun|ushbu videoda|keling,? (gaplashamiz|koʻrib chiqamiz|muhokama)|bilasizmi)/iu },
  { lang: "uz", re: /^(koʻpchilik (oʻylaydi|deydi|hisoblaydi)|degan fikr bor|aytishlaricha)/iu },
];

/** The hook must open on the stereotype itself, said by a person, not on a greeting or a topic announcement. */
export function hookWarmupIssues(scenes: Array<Pick<SceneItem, "ruNarration" | "uzNarration">>): string[] {
  const first = scenes[0];
  if (!first) return [];
  const out: string[] = [];
  for (const { re, lang } of HOOK_WARMUP_PATTERNS) {
    const line = (lang === "ru" ? first.ruNarration : normalizeUzbek(first.uzNarration ?? ""))?.trim() ?? "";
    if (re.test(line)) {
      out.push(`Хук ${lang.toUpperCase()}: «${line.slice(0, 50)}» — разгон вместо спора. Первая фраза — сам стереотип устами героя, без приветствия и объявления темы.`);
      break;
    }
  }
  return out;
}

export interface EpisodeLines { ru: string[]; uz: string[] }

const words = (t: string) => (t.toLowerCase().match(/[\p{L}ʻʼ']+/gu) ?? []).map((w) => w.replace(/['ʼ]/g, "ʻ"));
const trigrams = (t: string) => {
  const w = words(t);
  // "а не за", "и в то" are the glue of any speech, not a recognisable phrase.
  return w.slice(0, -2).map((_, i) => w.slice(i, i + 3)).filter((g) => g.some((x) => x.length > 3)).map((g) => g.join(" "));
};

/** Words that make a line sound like the last episode when they lead it or close the episode. */
const STOCK_TURNS_RU = ["считаем", "ладно", "оболочка", "суть", "вот и всё", "а вы бы"];

/**
 * The same phrases across episodes: three-word sequences shared with any
 * recent episode (in either language), and stock turns the last episodes
 * already leaned on. Two or more repeats is a pattern the audience notices.
 */
export function repetitionIssues(scenes: Array<Pick<SceneItem, "ruNarration" | "uzNarration">>, recent: EpisodeLines[]): string[] {
  if (!recent.length) return [];
  const seen = { ru: new Set(recent.flatMap((e) => e.ru.flatMap(trigrams))), uz: new Set(recent.flatMap((e) => e.uz.map((l) => normalizeUzbek(l)).flatMap(trigrams))) };
  const repeats = new Set<string>();
  for (const s of scenes) {
    for (const g of trigrams(s.ruNarration ?? "")) if (seen.ru.has(g)) repeats.add(g);
    for (const g of trigrams(normalizeUzbek(s.uzNarration ?? ""))) if (seen.uz.has(g)) repeats.add(g);
  }
  const out: string[] = [];
  if (repeats.size >= 2) out.push(`Повторы из прошлых выпусков: ${[...repeats].slice(0, 4).map((r) => `«${r}»`).join(", ")}. Зритель узнаёт шаблон — скажите своими словами этого спора.`);
  const pastText = recent.flatMap((e) => e.ru).join(" ").toLowerCase();
  const nowText = scenes.map((s) => s.ruNarration ?? "").join(" ").toLowerCase();
  const stock = STOCK_TURNS_RU.filter((w) => new RegExp(`(?<!\\p{L})${w}(?!\\p{L})`, "u").test(nowText) &&
    recent.filter((e) => new RegExp(`(?<!\\p{L})${w}(?!\\p{L})`, "u").test(e.ru.join(" ").toLowerCase())).length >= Math.min(2, recent.length));
  if (stock.length >= 2 && pastText) out.push(`Те же ходы, что в прошлых выпусках: ${stock.map((w) => `«${w}»`).join(", ")}. Найдите другой оборот.`);
  return out;
}

/** What the writer must not repeat: openings, turns and closing questions of the recent episodes. */
export function avoidForWriter(recent: EpisodeLines[]): string {
  if (!recent.length) return "";
  const pick = (e: EpisodeLines) => [e.ru[0], e.ru[1], e.ru[e.ru.length - 3], e.ru[e.ru.length - 1]].filter(Boolean);
  return `НЕ ПОВТОРЯЙ прошлые выпуски студии: их хуки, выводы и финальные вопросы уже были. Ни их обороты, ни их структуру шутки:\n${recent.slice(0, 6).map((e) => "— " + pick(e).join(" / ")).join("\n")}`;
}
