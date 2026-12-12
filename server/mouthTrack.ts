// Кукольный рот без «стробоскопа».
// Рот героя — смена готовых спрайтов (заплатки формы губ из базы героя), а не
// деформация лица. Если переключать их по сырой громкости на каждом кадре,
// рот дёргается на каждом слоге и придыхании. Здесь дорожка рта строится по
// интервалам слов: формы губ из букв слова, каждая держится не меньше
// MOUTH_MIN_HOLD_SEC, короткие паузы между словами рот не закрывают, границы
// стоят на сетке кадров.
import type { WordTime } from "./wordTiming.js";

export const VISEMES = ["rest", "a", "o", "e", "f", "mid"] as const;
export type Viseme = (typeof VISEMES)[number];
export interface MouthSegment { from: number; to: number; shape: Viseme }

/** Минимальное удержание одной формы рта (120–150 мс — меньше глаз видит как мигание). */
export const MOUTH_MIN_HOLD_SEC = 0.12;
/** Пауза между словами короче этого рот не закрывает. */
export const MOUTH_CLOSE_GAP_SEC = 0.18;

const SHAPE_OF: Array<[RegExp, Viseme]> = [
  [/^(?:oʻ|o‘|o'|o`|[оёуюўou])/iu, "o"],
  [/^[аяa]/iu, "a"],
  [/^[еэиыeiy]/iu, "e"],
  [/^[фвfvw]/iu, "f"],
  [/^[мбпmbp]/iu, "rest"],
];

/** Формы губ слова по буквам (русский и узбекская латиница); подряд одинаковые сливаются. */
export function wordVisemes(word: string): Viseme[] {
  const w = word.toLowerCase().replace(/[^\p{L}ʻ‘'`]/gu, "");
  const out: Viseme[] = [];
  for (let i = 0; i < w.length; i++) {
    const rest = w.slice(i);
    const hit = SHAPE_OF.find(([re]) => re.test(rest));
    const shape: Viseme = hit ? hit[1] : /[ʻ‘'`ьъ]/u.test(w[i]) ? out[out.length - 1] ?? "mid" : "mid";
    if (hit && /^o[ʻ‘'`]/iu.test(rest)) i++;
    if (out[out.length - 1] !== shape) out.push(shape);
  }
  // A word never ends on a closed mouth mid-speech: the closing is the gap's job.
  return out.length ? out : ["mid"];
}

/**
 * At most k shapes for a word that only has room for k holds: vowels carry
 * the word (a closure inside a short word is not seen), spread evenly.
 */
function fitShapes(shapes: Viseme[], k: number): Viseme[] {
  if (shapes.length <= k) return shapes;
  const vowels = shapes.filter((s) => s === "a" || s === "o" || s === "e");
  const pool = vowels.length ? vowels : shapes.filter((s) => s !== "rest").length ? shapes.filter((s) => s !== "rest") : shapes;
  const picked = pool.length <= k ? pool : Array.from({ length: k }, (_, i) => pool[Math.floor(((i + 0.5) * pool.length) / k)]);
  return picked.filter((s, i) => i === 0 || s !== picked[i - 1]);
}

const snap = (t: number, fps: number) => Math.round(t * fps) / fps;

/**
 * Дорожка рта по пословным таймингам. Каждая форма держится не меньше
 * minHold (короткие поглощаются соседней гласной), паузы короче closeGap рот
 * держит приоткрытым, всё на сетке кадров fps.
 */
export function mouthTrack(words: WordTime[], duration: number, fps = 30, minHold = MOUTH_MIN_HOLD_SEC, closeGap = MOUTH_CLOSE_GAP_SEC): MouthSegment[] {
  const raw: MouthSegment[] = [];
  const push = (from: number, to: number, shape: Viseme) => {
    if (to - from <= 1e-6) return;
    const last = raw[raw.length - 1];
    if (last && last.shape === shape && Math.abs(last.to - from) < 1e-6) last.to = to;
    else raw.push({ from, to, shape });
  };
  let t = 0;
  const sorted = [...words].filter((w) => w.t1 > w.t0).sort((a, b) => a.t0 - b.t0);
  for (const w of sorted) {
    const t0 = Math.max(t, Math.min(w.t0, duration)), t1 = Math.min(w.t1, duration);
    if (t1 <= t0) continue;
    if (t0 > t) push(t, t0, t0 - t >= closeGap || raw.length === 0 ? "rest" : raw[raw.length - 1].shape);
    const shapes = fitShapes(wordVisemes(w.w), Math.max(1, Math.floor((t1 - t0) / minHold + 1e-6)));
    const step = (t1 - t0) / shapes.length;
    shapes.forEach((s, i) => push(t0 + i * step, i === shapes.length - 1 ? t1 : t0 + (i + 1) * step, s));
    t = t1;
  }
  if (duration > t) push(t, duration, "rest");

  // Frame grid, then absorb anything shorter than the hold into a neighbour
  // (the longer one keeps its shape), until no short segment is left.
  const hold = Math.max(1, Math.ceil(minHold * fps - 1e-6)) / fps;
  let segs = raw.map((s) => ({ ...s, from: snap(s.from, fps), to: snap(s.to, fps) })).filter((s) => s.to - s.from > 1e-6);
  for (let guard = 0; guard < 10000; guard++) {
    const i = segs.findIndex((s) => s.to - s.from < hold - 1e-6);
    if (i < 0 || segs.length === 1) break;
    const prev = segs[i - 1], next = segs[i + 1];
    const into = !prev ? next : !next ? prev : (prev.to - prev.from >= next.to - next.from ? prev : next);
    if (into === prev) prev.to = segs[i].to; else next.from = segs[i].from;
    segs.splice(i, 1);
    segs = segs.reduce<MouthSegment[]>((acc, s) => {
      const last = acc[acc.length - 1];
      if (last && last.shape === s.shape) last.to = s.to; else acc.push({ ...s });
      return acc;
    }, []);
  }
  return segs;
}

/** Для нынешних листов (рот только «говорит / молчит»): открыт = любая форма, кроме rest; с тем же удержанием. */
export function openCloseTrack(words: WordTime[], duration: number, fps = 30, minHold = MOUTH_MIN_HOLD_SEC): Array<{ from: number; to: number; open: boolean }> {
  const segs = mouthTrack(words, duration, fps, minHold);
  const out: Array<{ from: number; to: number; open: boolean }> = [];
  for (const s of segs) {
    const open = s.shape !== "rest";
    const last = out[out.length - 1];
    if (last && last.open === open) last.to = s.to; else out.push({ from: s.from, to: s.to, open });
  }
  return out;
}

/** Самопроверка дорожки: покрывает время без дыр, ни одна форма не короче удержания, переключений не больше 8 в секунду. */
export function mouthTrackIssues(segs: MouthSegment[], duration: number, fps = 30, minHold = MOUTH_MIN_HOLD_SEC): string[] {
  const out: string[] = [];
  const hold = Math.max(1, Math.ceil(minHold * fps - 1e-6)) / fps;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (segs.length > 1 && s.to - s.from < hold - 1e-6) out.push(`форма рта «${s.shape}» на ${s.from.toFixed(2)} с держится ${Math.round((s.to - s.from) * 1000)} мс — меньше ${Math.round(hold * 1000)} мс`);
    if (i > 0 && Math.abs(segs[i - 1].to - s.from) > 1e-6) out.push(`дыра в дорожке рта на ${s.from.toFixed(2)} с`);
  }
  if (segs.length && (Math.abs(segs[0].from) > 1e-6 || Math.abs(segs[segs.length - 1].to - snap(duration, fps)) > 1 / fps)) out.push("дорожка рта не покрывает реплику целиком");
  if (duration > 0 && segs.length / duration > 8) out.push(`рот переключается ${(segs.length / duration).toFixed(1)} раз в секунду — мигание`);
  return out;
}
