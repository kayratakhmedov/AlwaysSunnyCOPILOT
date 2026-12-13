import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** One spoken word and where it sits in its recording, seconds. */
export interface WordTime { w: string; t0: number; t1: number }
interface Span { t0: number; t1: number }

const VOWELS = /[аеёиоуыэюяaeiouаоуэыяюеёиʻ’'`]/giu;
const BREAK_AFTER = /[,.!?…:;—–)»"]$/u;

/** Words of a line; a dash or other punctuation standing alone stays with the word before it. */
export function lineWords(text?: string): string[] {
  const out: string[] = [];
  for (const t of (text ?? "").trim().split(/\s+/u).filter(Boolean)) {
    if (/[\p{L}\p{N}]/u.test(t) || !out.length) out.push(t);
    else out[out.length - 1] += " " + t;
  }
  return out.filter((w) => /[\p{L}\p{N}]/u.test(w));
}

/** Spoken weight of a word: its vowels (syllables), never zero. Digits read as about two syllables each group. */
export function wordWeight(word: string): number {
  const bare = word.replace(/[^\p{L}\p{N}]/gu, "");
  const digits = (bare.match(/\d+/g) ?? []).reduce((n, g) => n + Math.min(6, g.length * 2), 0);
  const v = (bare.replace(/[ʻ’'`]/g, "").match(VOWELS) ?? []).length;
  return Math.max(1, v + digits) + 0.35;
}

/**
 * Speech islands of a recording from ffmpeg's silence report.
 * Gaps shorter than `minGap` are not treated as pauses.
 */
export function speechIslands(silences: Span[], duration: number, minGap = 0.12): Span[] {
  const out: Span[] = [];
  let cursor = 0;
  for (const s of [...silences].sort((a, b) => a.t0 - b.t0)) {
    if (s.t1 - s.t0 < minGap) continue;
    if (s.t0 - cursor > 0.04) out.push({ t0: cursor, t1: Math.min(s.t0, duration) });
    cursor = Math.max(cursor, s.t1);
  }
  if (duration - cursor > 0.04) out.push({ t0: cursor, t1: duration });
  return out;
}

/**
 * Words placed on the islands of their recording. The phrases are matched to
 * the pauses (a pause after a comma or full stop is preferred), and inside an
 * island each word takes time in proportion to its syllables.
 */
export function alignWords(text: string, islands: Span[]): WordTime[] {
  const words = lineWords(text);
  if (!words.length || !islands.length) return [];
  let isl = islands.filter((s) => s.t1 > s.t0);
  // More islands than words: close the shortest gaps first.
  while (isl.length > words.length) {
    let k = 0;
    for (let i = 1; i < isl.length - 1; i++) if (isl[i + 1].t0 - isl[i].t1 < isl[k + 1].t0 - isl[k].t1) k = i;
    isl = [...isl.slice(0, k), { t0: isl[k].t0, t1: isl[k + 1].t1 }, ...isl.slice(k + 2)];
  }
  const weights = words.map(wordWeight);
  const total = weights.reduce((a, b) => a + b, 0);
  const speech = isl.reduce((a, s) => a + s.t1 - s.t0, 0);
  const rate = total / speech; // weight per second of speech
  const prefix = [0];
  for (const w of weights) prefix.push(prefix[prefix.length - 1] + w);
  const W = words.length, K = isl.length;
  // cost[k][j]: best split of the first j words over the first k islands.
  const cost = Array.from({ length: K + 1 }, () => new Array<number>(W + 1).fill(Infinity));
  const back = Array.from({ length: K + 1 }, () => new Array<number>(W + 1).fill(-1));
  cost[0][0] = 0;
  for (let k = 1; k <= K; k++) {
    const want = (isl[k - 1].t1 - isl[k - 1].t0) * rate;
    for (let j = k; j <= W - (K - k); j++) {
      for (let i = k - 1; i < j; i++) {
        if (cost[k - 1][i] === Infinity) continue;
        const got = prefix[j] - prefix[i];
        const miss = (got - want) / Math.max(1, want);
        const brk = k < K && !BREAK_AFTER.test(words[j - 1]) ? 0.08 : 0;
        const c = cost[k - 1][i] + miss * miss + brk;
        if (c < cost[k][j]) { cost[k][j] = c; back[k][j] = i; }
      }
    }
  }
  const cuts: number[] = [];
  for (let k = K, j = W; k > 0; k--) { cuts.unshift(j); j = back[k][j]; }
  const out: WordTime[] = [];
  let from = 0;
  cuts.forEach((to, k) => {
    const s = isl[k];
    const sum = prefix[to] - prefix[from];
    let t = s.t0;
    for (let i = from; i < to; i++) {
      const d = ((s.t1 - s.t0) * weights[i]) / sum;
      out.push({ w: words[i], t0: round(t), t1: round(t + d) });
      t += d;
    }
    from = to;
  });
  return out;
}

const round = (x: number) => Math.round(x * 1000) / 1000;

/** Word times of one recording (ffmpeg, local, no service). Empty when there is no text or no speech. */
export async function measureWordTimes(wavPath: string, text: string): Promise<WordTime[]> {
  if (!text.trim()) return [];
  const { stderr } = await run("ffmpeg", ["-v", "info", "-i", wavPath, "-af", "silencedetect=noise=-38dB:d=0.12", "-f", "null", "-"],
    { maxBuffer: 8 * 1024 * 1024 });
  const duration = Number(/Duration: (\d+):(\d+):([\d.]+)/.exec(stderr)?.slice(1).reduce((a, x, i) => a + Number(x) * [3600, 60, 1][i], 0) ?? 0);
  const starts = [...stderr.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Math.max(0, Number(m[1])));
  const ends = [...stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  const silences = starts.map((t0, i) => ({ t0, t1: ends[i] ?? duration }));
  return alignWords(text, speechIslands(silences, duration));
}

/** Second (in the recording) when the word holding `figure`'s digits starts. */
export function figureWordAt(words: WordTime[] | undefined, figure: string | undefined): number | undefined {
  const digits = figure?.match(/\d+/g);
  if (!words?.length || !digits) return undefined;
  const hit = words.find((w) => digits.some((d) => w.w.replace(/\D/g, " ").split(" ").includes(d)));
  return hit?.t0;
}

/** The pause between phrases closest to the middle of the line, seconds; undefined when the line has no pause. */
export function phraseBreakNear(words: WordTime[] | undefined, at: number): number | undefined {
  if (!words || words.length < 2) return undefined;
  let best: number | undefined;
  for (let i = 0; i < words.length - 1; i++) {
    if (!BREAK_AFTER.test(words[i].w)) continue;
    const t = (words[i].t1 + words[i + 1].t0) / 2;
    if (best === undefined || Math.abs(t - at) < Math.abs(best - at)) best = t;
  }
  return best;
}

/**
 * Caption pieces built from word times: at most `maxChars` and `maxWords` per piece, ending
 * after punctuation when it can. Each piece is on screen from its first word
 * until the next piece starts (or its last word ends).
 */
export function captionChunks(words: WordTime[], maxChars = 28, maxWords = Infinity): Array<{ text: string; from: number; to: number }> {
  const out: Array<{ text: string; from: number; to: number; last: number }> = [];
  let cur: WordTime[] = [];
  const flush = () => {
    if (!cur.length) return;
    out.push({ text: cur.map((w) => w.w).join(" "), from: cur[0].t0, to: cur[cur.length - 1].t1, last: cur[cur.length - 1].t1 });
    cur = [];
  };
  for (const w of words) {
    const len = [...cur, w].map((x) => x.w).join(" ").length;
    if (cur.length && (len > maxChars || cur.length >= maxWords)) {
      // Break after the last punctuation inside the piece; else move a one- or
      // two-letter word (у, к, в, и) to the next piece instead of leaving it hanging.
      let cut = -1;
      for (let k = cur.length - 2; k >= 0; k--) if (BREAK_AFTER.test(cur[k].w)) { cut = k; break; }
      const keep = cut >= 0 ? cut + 1 : cur.length > 1 && /^[\p{L}]{1,2}$/u.test(cur[cur.length - 1].w) ? cur.length - 1 : cur.length;
      const carry = cur.slice(keep);
      cur = cur.slice(0, keep);
      flush();
      cur = carry;
    }
    cur.push(w);
    if (BREAK_AFTER.test(w.w) && cur.map((x) => x.w).join(" ").length >= maxChars * 0.45) flush();
  }
  flush();
  return out.map((c, i) => ({ text: c.text, from: c.from, to: i + 1 < out.length ? Math.max(c.last, out[i + 1].from) : c.last }));
}

/** Silence kept inside an explainer line (owner's brief: 100–150 ms): 70 ms after a word and 70 ms before the next. */
const INNER_PAUSE = { detect: 0.05, keep: 0.07, lead: 0.03 };
/** Micro-fade at every cut (second QA audit): a hard cut in a breath or room tone clicks on a phone speaker. */
export const JOIN_FADE_SEC = 0.012;

/**
 * Pieces of a recording to keep: the silence before the first word goes but
 * for 30 ms, every inner silence longer than 0.14 s shrinks to 0.14 s, the
 * tail keeps 70 ms. Each cut lies inside kept silence, so the fades at the
 * cuts never touch a word.
 */
export function pauseCuts(silences: Span[], duration: number): Span[] {
  const pieces: Span[] = [];
  let from = 0;
  for (const { t0, t1 } of silences) {
    if (t0 <= 0.001) { from = Math.max(from, t1 - INNER_PAUSE.lead); continue; }
    if (t1 >= duration - 0.001) { pieces.push({ t0: from, t1: Math.min(duration, t0 + INNER_PAUSE.keep) }); return pieces; }
    if (t1 - t0 <= 2 * INNER_PAUSE.keep) continue;
    pieces.push({ t0: from, t1: t0 + INNER_PAUSE.keep });
    from = t1 - INNER_PAUSE.keep;
  }
  pieces.push({ t0: from, t1: duration });
  return pieces.filter((p) => p.t1 - p.t0 > 2 * JOIN_FADE_SEC);
}

/** ffmpeg graph that keeps the pieces, each faded in and out by JOIN_FADE_SEC, and joins them. */
export function pieceGraph(pieces: Span[]): string {
  const f = JOIN_FADE_SEC;
  const parts = pieces.map((p, i) => {
    const len = p.t1 - p.t0;
    return `[0:a]atrim=${p.t0.toFixed(4)}:${p.t1.toFixed(4)},asetpts=PTS-STARTPTS,afade=t=in:d=${f},afade=t=out:st=${(len - f).toFixed(4)}:d=${f}[p${i}]`;
  });
  return `${parts.join(";")};${pieces.map((_, i) => `[p${i}]`).join("")}concat=n=${pieces.length}:v=0:a=1[out]`;
}

/**
 * Shortens every silence in a recording to about 0.14 s and drops the
 * silence before the first word (the edit adds the gap between lines). The
 * voice keeps its words; Azure's 0.3–0.7 s sentence and comma pauses go.
 * Every cut gets a 12 ms fade, so no join clicks. In place; a failure leaves
 * the file as it was.
 */
export async function tightenSpeechPauses(wavPath: string): Promise<void> {
  const sidecar = await readWordsSidecar(wavPath);
  const tmp = wavPath.replace(/\.wav$/u, "") + ".tight.wav";
  try {
    const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", wavPath, "-af",
      `silencedetect=noise=-45dB:d=${INNER_PAUSE.detect}`, "-f", "null", "-"], { maxBuffer: 16 * 1024 * 1024 });
    const probe = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wavPath]);
    const duration = Number(probe.stdout.trim());
    const starts = [...stderr.matchAll(/silence_start: ([\d.e-]+)/g)].map((m) => Math.max(0, Number(m[1])));
    const ends = [...stderr.matchAll(/silence_end: ([\d.e-]+)/g)].map((m) => Number(m[1]));
    if (!(duration > 0)) throw Error("no duration");
    const silences = starts.map((t0, i) => ({ t0, t1: ends[i] ?? duration }));
    const pieces = pauseCuts(silences, duration);
    if (!pieces.length) throw Error("silent");
    await run("ffmpeg", ["-y", "-v", "error", "-i", wavPath, "-filter_complex", pieceGraph(pieces), "-map", "[out]",
      "-ar", "24000", "-ac", "1", tmp]);
    const { rename, writeFile } = await import("node:fs/promises");
    await rename(tmp, wavPath);
    // Exact Azure word times follow the cut: each word is moved by the silence
    // removed before it, never re-estimated, so no error builds up to the end.
    if (sidecar) await writeFile(wordsSidecarPath(wavPath), JSON.stringify(remapWordTimes(sidecar, pieces)));
  } catch {
    const { rm } = await import("node:fs/promises");
    await rm(tmp, { force: true });
  }
}

/** Word times spread over [from, to] by spoken weight: for a caption whose voice was not measured. */
export function proportionalWords(text: string, from: number, to: number): WordTime[] {
  const words = lineWords(text);
  const total = words.reduce((n, w) => n + wordWeight(w), 0) || 1;
  let t = from;
  return words.map((w) => {
    const d = ((to - from) * wordWeight(w)) / total;
    const out = { w, t0: t, t1: t + d };
    t += d;
    return out;
  });
}

const spoken = lineWords;

/**
 * The measured words split into the line and the answer, or undefined when
 * they no longer match the text (the line was edited after the voicing).
 */
export function wordsOfLine(words: WordTime[] | undefined, line: string, reply?: string): { line: WordTime[]; reply: WordTime[] } | undefined {
  const n = spoken(line).length, m = spoken(reply).length;
  if (!words?.length || words.length !== n + m) return undefined;
  return { line: words.slice(0, n), reply: words.slice(n) };
}

/** Same words with the caption's spelling (digits, Uzbek alphabet) when the caption has the same number of words. */
export function respell(words: WordTime[], caption: string): WordTime[] {
  const c = spoken(caption);
  return c.length === words.length ? words.map((w, i) => ({ ...w, w: c[i] })) : words;
}

/** Pauses in a shot where no language is speaking, at least `minLen` long. */
export function speechGaps(lists: Array<WordTime[] | undefined>, duration: number, minLen = 0.25): Span[] {
  const spans = lists.flatMap((l) => l ?? []).map((w) => ({ t0: w.t0, t1: w.t1 })).sort((a, b) => a.t0 - b.t0);
  const gaps: Span[] = [];
  let cursor = 0;
  for (const s of spans) {
    if (s.t0 - cursor >= minLen) gaps.push({ t0: cursor, t1: s.t0 });
    cursor = Math.max(cursor, s.t1);
  }
  if (duration - cursor >= minLen) gaps.push({ t0: cursor, t1: duration });
  return gaps;
}

/**
 * Where a sound cue should play: in the nearest pause of speech within
 * `maxShift` seconds (a sound fully under speech is masked whatever its
 * level), else where it was planned.
 */
export function cueInGap(at: number, gaps: Span[], maxShift: number): number {
  let best = at, dist = Infinity;
  for (const g of gaps) {
    const pos = Math.min(Math.max(at, g.t0 + 0.03), Math.max(g.t0 + 0.03, g.t1 - 0.2));
    const d = Math.abs(pos - at);
    if (d < dist) { dist = d; best = pos; }
  }
  return dist <= maxShift ? Math.round(best * 1000) / 1000 : at;
}

/**
 * Word times against the recording they belong to. Timings measured on a file
 * that was trimmed afterwards (pauses cut, a silence removed) run ahead of the
 * voice; this catches that class: every word inside the file, in order.
 */
export function wordTimesIssues(words: WordTime[], durationSec: number): string[] {
  const out: string[] = [];
  words.forEach((w, i) => {
    if (!(w.t0 >= 0 && w.t1 > w.t0)) out.push(`слово «${w.w}»: неверный интервал ${w.t0}–${w.t1}`);
    if (w.t1 > durationSec + 0.05) out.push(`слово «${w.w}» кончается на ${w.t1.toFixed(2)} с, а запись ${durationSec.toFixed(2)} с — тайминги сняты не с этого файла`);
    if (i > 0 && w.t0 < words[i - 1].t1 - 0.02) out.push(`слово «${w.w}» начинается раньше конца предыдущего`);
  });
  return out;
}

/** A word as the speech service reported it (Azure WordBoundary), seconds into the line's audio. */
export interface Boundary { text: string; t0: number; t1: number }

/** Letters and digits of a word, lower case; Uzbek apostrophes (oʻ, gʻ, ') and punctuation dropped. */
export function wordKey(w: string): string {
  return w.toLowerCase().replace(/[ʻʼ’‘'`´]/gu, "").replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * Azure word boundaries grouped into the words of the text that was spoken.
 * Azure may report «oʻzbek» as «o» + «zbek» or skip punctuation; pieces are
 * joined until their letters make the word, so a word with an apostrophe is
 * one word (one caption), never two. When the spoken text was respelled for
 * the voice (Uzbek alphabet), the times are given to the caption's words by
 * position, which needs the same number of words. Undefined when the
 * boundaries do not spell the text: the caller measures the recording instead.
 */
export function boundariesToWords(boundaries: Boundary[], spokenText: string, captionText = spokenText): WordTime[] | undefined {
  const target = lineWords(spokenText);
  const caption = lineWords(captionText);
  if (!target.length || caption.length !== target.length) return undefined;
  const parts = boundaries.filter((b) => wordKey(b.text)).sort((a, b) => a.t0 - b.t0);
  const out: WordTime[] = [];
  let k = 0;
  for (let i = 0; i < target.length; i++) {
    const want = wordKey(target[i]);
    if (!want) return undefined;
    let got = "";
    let t0 = NaN, t1 = NaN;
    while (k < parts.length && got.length < want.length) {
      const key = wordKey(parts[k].text);
      if (!want.startsWith(got + key)) break;
      if (!got) t0 = parts[k].t0;
      got += key;
      t1 = parts[k].t1;
      k++;
    }
    if (got !== want) return undefined;
    out.push({ w: caption[i], t0: round(t0), t1: round(Math.max(t1, t0 + 0.02)) });
  }
  return k === parts.length ? out : undefined;
}

/**
 * Word times after the recording was cut into `pieces` and joined: a time
 * inside a kept piece moves by exactly the silence removed before it; a time
 * inside a removed gap goes to the join. Exact per word, so the last word of
 * a long line is as accurate as the first.
 */
export function remapWordTimes(words: WordTime[], pieces: Span[]): WordTime[] {
  const map = (t: number) => {
    let cum = 0;
    for (const p of pieces) {
      if (t < p.t0) return cum;
      if (t <= p.t1) return cum + (t - p.t0);
      cum += p.t1 - p.t0;
    }
    return cum;
  };
  return words.map((w) => {
    const t0 = map(w.t0);
    return { w: w.w, t0: round(t0), t1: round(Math.max(map(w.t1), t0 + 0.02)) };
  });
}

/** Where a recording keeps the word times the speech service gave for it. */
export const wordsSidecarPath = (wavPath: string) => `${wavPath}.words.json`;

export async function readWordsSidecar(wavPath: string): Promise<WordTime[] | undefined> {
  const { readFile } = await import("node:fs/promises");
  try {
    const v = JSON.parse(await readFile(wordsSidecarPath(wavPath), "utf8"));
    return Array.isArray(v) && v.every((w) => typeof w?.w === "string" && Number.isFinite(w.t0) && Number.isFinite(w.t1)) ? v : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reported word times against the sound itself: each word must start where
 * there is voice (within 60 ms of a speech island). Catches times taken from
 * another take, or not moved after a cut.
 */
export function wordsOffVoice(words: WordTime[], islands: Span[], tol = 0.06): string[] {
  return words.flatMap((w) =>
    islands.some((s) => w.t0 >= s.t0 - tol && w.t0 <= s.t1 + tol) ? [] : [`слово «${w.w}» на ${w.t0.toFixed(2)} с попадает в тишину`]);
}

/** Speech islands of a recording (ffmpeg). */
export async function voiceIslands(wavPath: string): Promise<Span[]> {
  const { stderr } = await run("ffmpeg", ["-v", "info", "-i", wavPath, "-af", "silencedetect=noise=-38dB:d=0.05", "-f", "null", "-"],
    { maxBuffer: 8 * 1024 * 1024 });
  const duration = Number(/Duration: (\d+):(\d+):([\d.]+)/.exec(stderr)?.slice(1).reduce((a, x, i) => a + Number(x) * [3600, 60, 1][i], 0) ?? 0);
  const starts = [...stderr.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Math.max(0, Number(m[1])));
  const ends = [...stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  return speechIslands(starts.map((t0, i) => ({ t0, t1: ends[i] ?? duration })), duration, 0.05);
}
