# server/musicDirector.ts

«Музыкант»: запрос фоновой музыки по сценарию и таймингу монтажа.

Полный текст файла `server/musicDirector.ts` из репозитория `kayratakhmedov/AlwaysSunnyCOPILOT`, ветка `feature/wavespeed-provider`, коммит `baf896e`, 2026-12-04. 133 строк. Обзор студии — в `sonnet-studio-overview.md`.

```typescript
/**
 * The studio's musician: turns the approved script and the real timing of
 * the edit into a request for a background-music model, so the music fits
 * the episode instead of being a generic loop. Background only: instrumental,
 * sparse, never competing with the dialogue; Uzbek / Central Asian colour
 * whenever it suits the story.
 */
import { getCharacterById } from "./cast.js";
import { hasThinkingKey, js, modelLabel, runThinkingJson } from "./llm.js";
import type { SceneItem } from "./types.js";

export interface MusicBrief {
  /** ACE-Step: comma-separated English tags (genre, instruments, mood, tempo). */
  tags: string;
  /** Sonilo text-to-music (fallback): one to three English sentences with the arc over time. */
  prompt: string;
  /** Russian, for the owner: what the music does and why. */
  moodRu: string;
  tempoBpm: number;
  /** Who wrote the brief: a model label, or "default" without a key. */
  author: string;
  costUsd?: number;
}

/** Instruments that give the Uzbek / Central Asian colour (English names the music models know). */
export const CENTRAL_ASIAN_INSTRUMENTS = ["dutar", "doira", "nay flute", "tanbur", "rubab", "gijjak", "chang", "sato"];

const MUSIC_SCHEMA = js.obj({
  tags: js.str,
  prompt: js.str,
  moodRu: js.str,
  tempoBpm: js.int,
});

/**
 * Makes a brief safe for background use whoever wrote it: instrumental, no
 * vocals, a Central Asian instrument, a sane tempo, nothing that tells the
 * model to be loud or busy.
 */
export function normalizeMusicBrief(raw: Partial<MusicBrief>, author: string): MusicBrief {
  const tempo = Math.max(60, Math.min(120, Math.round(Number(raw.tempoBpm) || 80)));
  const parts = String(raw.tags ?? "")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t && !/vocal|voice|sing|lyric|choir|rap|loud|epic|aggressive|drop|edm|dubstep|\bbpm\b|^\d+$/.test(t));
  const required = ["instrumental", "no vocals", "background underscore", "soft dynamics", "sparse arrangement"];
  if (!parts.some((t) => CENTRAL_ASIAN_INSTRUMENTS.some((i) => t.includes(i.split(" ")[0])))) {
    parts.push("dutar", "soft doira");
  }
  parts.push("central asian folk colour");
  const tags = Array.from(new Set([...required, ...parts, `${tempo} bpm`])).slice(0, 24).join(", ");
  const basePrompt = String(raw.prompt ?? "").trim() ||
    `Gentle instrumental underscore with Uzbek dutar and soft doira, warm and unhurried, around ${tempo} BPM.`;
  const prompt = `${basePrompt.replace(/\s+/g, " ").slice(0, 600)} Instrumental only, no vocals, no singing. Quiet background music under dialogue: sparse, soft, no prominent lead melody, no sudden loud hits.`;
  return {
    tags,
    prompt,
    moodRu: String(raw.moodRu ?? "").trim() || "Тёплый спокойный фон с дутаром и дойрой.",
    tempoBpm: tempo,
    author,
    costUsd: raw.costUsd,
  };
}

/** Brief without Claude: warm Central Asian underscore at the episode's pace. */
export function defaultMusicBrief(): MusicBrief {
  return normalizeMusicBrief(
    {
      tags: "central asian folk, uzbek, dutar, soft doira, nay flute, warm, gentle, cinematic underscore, minimal",
      prompt: "Gentle Uzbek underscore: a soft dutar ostinato with a light doira pulse and a distant nay flute, warm and hopeful, steady from start to end.",
      moodRu: "Тёплый спокойный фон: дутар, лёгкая дойра, най.",
      tempoBpm: 80,
    },
    "default"
  );
}

/** Timeline of the edit for the musician: when each shot starts, who speaks, what changes. */
export function describeTimeline(scenes: SceneItem[], sceneDurations: number[]): string {
  let t = 0;
  return scenes
    .map((s, i) => {
      const start = t;
      t += sceneDurations[i] ?? s.targetSeconds;
      const who = s.ruNarration?.trim() ? `${getCharacterById(s.speakerRuId || s.characterId).nameRu}: «${s.ruNarration.trim()}»` : "без реплики";
      const feel = [s.emotionBefore, s.emotionAfter].filter(Boolean).join(" → ");
      return `${start.toFixed(1)}–${t.toFixed(1)} с: ${s.stagingRu?.trim() || s.action}${feel ? ` (${feel})` : ""}; ${who}`;
    })
    .join("\n");
}

/**
 * Asks Claude for the music brief; without a key, or if the call fails, the
 * default brief is used, so the episode is never left without music.
 */
export async function composeMusicBrief(params: {
  title: string;
  coreMessage: string;
  scenes: SceneItem[];
  sceneDurations: number[];
}): Promise<MusicBrief> {
  if (!hasThinkingKey()) return defaultMusicBrief();
  const total = params.sceneDurations.reduce((a, b) => a + b, 0);
  try {
    const res = await runThinkingJson<Partial<MusicBrief>>({
      role: "musician",
      system:
        "Ты музыкальный редактор студии коротких вертикальных мультфильмов об Узбекистане. Ты подбираешь ФОНОВУЮ музыку под уже смонтированный выпуск: она поддерживает настроение и поворот истории, но никогда не спорит с речью.",
      prompt: [
        `Выпуск «${params.title}», ${total.toFixed(0)} с. Главная мысль: «${params.coreMessage}».`,
        "Монтаж по секундам:",
        describeTimeline(params.scenes, params.sceneDurations),
        "",
        "Составь запрос к модели генерации музыки:",
        "- только инструментальная музыка, без вокала; тихий фон под диалог: разреженная аранжировка, мягкая динамика, без ярких соло и резких ударов;",
        "- узбекский / центральноазиатский колорит, если он не противоречит истории: dutar, doira, nay flute, tanbur, rubab, gijjak, chang — выбери 2–3, которые подходят настроению;",
        "- настроение следует истории: где начало, где поворот (секунда), чем заканчивается;",
        "- tags — 8–16 английских тегов через запятую для ACE-Step (жанр, инструменты, настроение, характер), без темпа и без слов о вокале;",
        "- prompt — 1–3 английских предложения для Sonilo: инструменты, настроение и как оно меняется по секундам;",
        "- tempoBpm — темп 60–110;",
        "- moodRu — одно предложение по-русски для владельца студии: что делает музыка и почему.",
      ].join("\n"),
      schema: MUSIC_SCHEMA,
      effort: "low",
      maxTokens: 4000,
      timeoutMs: 120_000,
    });
    return normalizeMusicBrief({ ...res.data, costUsd: res.usage.usd }, modelLabel(res));
  } catch {
    return defaultMusicBrief();
  }
}
```
