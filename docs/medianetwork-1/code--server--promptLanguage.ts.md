# server/promptLanguage.ts

Английский шлюз: перевод кириллицы перед каждым платным заданием.

Полный текст файла `server/promptLanguage.ts` из репозитория `kayratakhmedov/AlwaysSunnyCOPILOT`, ветка `feature/wavespeed-provider`, коммит `baf896e`, 2026-12-04. 110 строк. Обзор студии — в `sonnet-studio-overview.md`.

```typescript
import { STUDIO_CAST } from "./cast.js";
import { hasThinkingKey, js, runThinkingJson } from "./llm.js";

/**
 * Image, video and sound models read English. Russian text reached them
 * inside English prompts: the checker's notes in paid redos («0,74 с → 1,47 с:
 * блюдо с пловом…»), the owner's comment on a redrawn frame, card text. The
 * model read it badly or not at all, and the redo repeated the mistake.
 *
 * Every paid task passes through `englishModelInput` before its price is
 * quoted. Text in a foreign script is translated once (cached), so a leak
 * from any source, today's or a future one, never reaches the model. The
 * sources themselves write English (fixEn of the checks, English looks), so
 * the translation is a safety net, not the normal path.
 */
const CYRILLIC = /[\u0400-\u04ff]/;
const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;
// From the first foreign letter's clause (an English lead-in before a colon stays outside) to the sentence end.
const FRAGMENT = /[^.;:!?\n]*[\u0400-\u04ff\u3000-\u303f\u4e00-\u9fff\uff00-\uffef][^.;!?\n]*[.;!?]?/g;

export class PromptLanguageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromptLanguageError";
  }
}

/** Text a generation model should not get as it is. Wan's negative list is Chinese by its authors' convention. */
export function hasForeignScript(text: string, field = "prompt"): boolean {
  if (/^(https?|data):/.test(text)) return false;
  return CYRILLIC.test(text) || (field !== "negative_prompt" && CJK.test(text));
}

function fragmentsOf(text: string): string[] {
  return Array.from(text.matchAll(FRAGMENT), (m) => m[0].trim()).filter(Boolean);
}

const cache = new Map<string, string>();

async function translate(items: string[]): Promise<string[]> {
  const todo = Array.from(new Set(items.filter((s) => !cache.has(s))));
  if (todo.length) {
    if (!hasThinkingKey()) {
      throw new PromptLanguageError(
        `В задании для модели русский текст («${todo[0].slice(0, 80)}»), а перевести его нечем: нет ключа Claude. Задание не отправлялось.`
      );
    }
    const names = STUDIO_CAST.map((c) => `${c.nameRu} → ${c.nameUz}`).join(", ");
    const res = await runThinkingJson<{ english?: string[] }>({
      role: "prompt_translate",
      system: "You translate production notes for image, video and sound generation models into plain English.",
      prompt: [
        "Translate every item into plain, concrete English for a generation model. Keep the meaning, every number and timing (write «0,74 с» as «0.74 s»), left/right and colours. English words stay as they are. Names in Latin letters: " +
          names +
          "; other names transliterated. Return the same number of items in the same order, nothing else.",
        JSON.stringify(todo),
      ].join("\n\n"),
      schema: js.obj({ english: js.arr(js.str) }),
      effort: "low",
      maxTokens: 4000,
      timeoutMs: 60_000,
    });
    const out = (res.data.english ?? []).map((s) => s.trim());
    if (out.length !== todo.length || out.some((s) => !s || hasForeignScript(s))) {
      throw new PromptLanguageError("Перевод задания для модели не удался; задание не отправлялось. Нажмите «Продолжить».");
    }
    todo.forEach((s, i) => cache.set(s, out[i]));
  }
  return items.map((s) => cache.get(s)!);
}

function walk(value: unknown, field: string, visit: (text: string, field: string) => string): unknown {
  if (typeof value === "string") return visit(value, field);
  if (Array.isArray(value)) return value.map((v) => walk(v, field, visit));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k, visit)]));
  }
  return value;
}

/**
 * The model's input with every foreign-script fragment in English. Returns
 * the same object when there is nothing to translate (no Claude call).
 */
export async function englishModelInput(
  input: Record<string, unknown>
): Promise<{ input: Record<string, unknown>; translated: string[] }> {
  const found: string[] = [];
  walk(input, "", (text, field) => {
    if (hasForeignScript(text, field)) found.push(...fragmentsOf(text).filter((f) => hasForeignScript(f, field)));
    return text;
  });
  if (!found.length) return { input, translated: [] };
  const english = await translate(found);
  const map = new Map(found.map((f, i) => [f, english[i]]));
  const out = walk(input, "", (text, field) => {
    if (!hasForeignScript(text, field)) return text;
    let t = text;
    for (const f of fragmentsOf(text)) if (map.has(f)) t = t.replace(f, map.get(f)!);
    return t;
  }) as Record<string, unknown>;
  let left = "";
  walk(out, "", (text, field) => {
    if (!left && hasForeignScript(text, field)) left = text;
    return text;
  });
  if (left) throw new PromptLanguageError(`В задании для модели остался русский текст («${left.slice(0, 80)}»); задание не отправлялось.`);
  return { input: out, translated: Array.from(new Set(found)) };
}
```
