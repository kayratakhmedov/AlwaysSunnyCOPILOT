// Watch a video with picture AND sound through Gemini (free quota), alone or
// next to another video. Claude cannot take video or audio as input, so this
// is how the studio (and the agent working on it) "watches" a reference short
// or one of our own episodes. Nothing here touches WaveSpeed or Claude.
//
//   npx tsx tools/watch_video.mts ask <source...> --prompt <file|text> [--out file] [--fps N] [--model id]
//   npx tsx tools/watch_video.mts compare <reference> <ours> [--out file] [--fps N] [--model id]
//
// A source is a public YouTube URL (Gemini reads it directly, nothing is
// downloaded) or a local video file (uploaded to the Gemini Files API, which
// deletes it after 48 h). In a cloud session add NODE_USE_ENV_PROXY=1 and
// --proxy-keys so the session proxy supplies the key.
import fs from "node:fs/promises";
import path from "node:path";
import { GoogleGenAI, type Part } from "@google/genai";
import { applyProxyKeys, ensureProxyRuntime } from "../server/proxyKeys.ts";

const argv = process.argv.slice(2);
const mode = argv[0];
const opts = new Map<string, string>();
const positional: string[] = [];
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) {
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      opts.set(key, next);
      i++;
    } else opts.set(key, "true");
  } else positional.push(a);
}

await ensureProxyRuntime();
applyProxyKeys(process.env, opts.has("proxy-keys") ? ["--proxy-keys"] : []);
if (!process.env.GEMINI_API_KEY?.trim()) {
  console.error("GEMINI_API_KEY не задан (в облачной сессии: NODE_USE_ENV_PROXY=1 и --proxy-keys).");
  process.exit(2);
}
if ((mode !== "ask" && mode !== "compare") || positional.length === 0 || (mode === "compare" && positional.length !== 2)) {
  console.error("Использование: ask <источник...> --prompt <файл|текст> | compare <эталон> <наш>  [--out файл] [--fps N] [--model id]");
  process.exit(2);
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const fps = opts.has("fps") ? Number(opts.get("fps")) : 2;
const models = opts.has("model") ? [opts.get("model")!] : ["gemini-3.5-pro", "gemini-3.5-flash"];

function isUrl(s: string): boolean {
  return /^https?:\/\//i.test(s);
}

/** A link Gemini reads itself, or a local file uploaded to the Files API (deleted there after 48 h). */
async function videoPart(source: string): Promise<Part> {
  if (/^https?:\/\//i.test(source)) return { fileData: { fileUri: source, mimeType: "video/*" }, videoMetadata: { fps } };
  const file = await ai.files.upload({ file: source, config: { mimeType: "video/mp4", displayName: path.basename(source) } });
  let state = file;
  for (let i = 0; i < 60 && String(state.state) === "PROCESSING"; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    state = await ai.files.get({ name: file.name! });
  }
  if (String(state.state) !== "ACTIVE" || !state.uri) throw new Error(`Gemini не принял файл ${path.basename(source)} (состояние ${state.state}).`);
  return { fileData: { fileUri: state.uri, mimeType: state.mimeType ?? "video/mp4" }, videoMetadata: { fps } };
}

/** Rubric for comparing our episode with a reference short, second by second. */
const COMPARE_PROMPT = `You are a showrunner and film editor teaching an AI animation studio.
VIDEO 1 is the REFERENCE: a successful animated short. VIDEO 2 is OUR episode. Watch both completely, picture and sound, with timestamps.
Answer in Russian, concrete, with timestamps "мм:сс". No praise, no filler. If unsure, write "неясно".

1. ПЕРВЫЕ 3 СЕКУНДЫ. For each video: what exactly the viewer sees and hears in 0–3 s, and why they would or would not keep watching.
2. ЧТО ЗРИТЕЛЬ ПОЛУЧАЕТ КАЖДЫЕ 5 СЕКУНД. For each video make a table: interval | what is new for the viewer (fact, joke, question, visual surprise, nothing) | where the eye goes.
3. СКЛЕЙКИ. For each video: number of shots, median shot length, and for 5 cuts of each video WHY the cut happens there (new idea in the words, reaction, hide an action, nothing).
4. ГОЛОС. Performance, energy, pauses, laughs, character in the voice. Is the voice the master track? What exactly makes VIDEO 2's voice weaker (or stronger)?
5. ГУБЫ И ДВИЖЕНИЕ. Lip-sync quality; motion types used; worst AI artifacts in each with timestamps; which artifacts a normal viewer would notice.
6. КАРТИНКА. Framing, how many characters per shot, backgrounds, readability on a phone, captions.
7. ИСТОРИЯ И СМЫСЛ. One-line logline of each. Would a viewer be able to retell VIDEO 2 after one watch? What is missing?
8. ПРИЗНАКИ НЕЙРОСЛОПА в VIDEO 2 (things that make a viewer think "cheap AI video") — list with timestamps.
9. ПРАВИЛА. 10 concrete production rules (script, voice, shot list, animation, edit, sound) that would make VIDEO 2 work like VIDEO 1. Each rule must be checkable by a machine or a reviewer.
10. ПЕРЕДЕЛКА. Rewrite VIDEO 2's idea as a shot list in VIDEO 1's grammar: for each shot — time, shot type (talking head / gesture / insert / still+camera), what is on screen, exact Russian words heard.`;

const prompt = mode === "compare"
  ? COMPARE_PROMPT
  : await (async () => {
      const p = opts.get("prompt");
      if (!p) throw new Error("Нужен --prompt (файл или текст).");
      try {
        return await fs.readFile(p, "utf8");
      } catch {
        return p;
      }
    })();

const parts: Part[] = [];
for (const [i, src] of positional.entries()) {
  if (positional.length > 1) parts.push({ text: `VIDEO ${i + 1}:` });
  parts.push(await videoPart(src));
}
parts.push({ text: prompt });

for (const model of models) {
  try {
    const t0 = Date.now();
    const res = await ai.models.generateContent({
      model,
      contents: [{ role: "user", parts }],
      config: { temperature: 0.2, maxOutputTokens: 24000 },
    });
    const text = res.text ?? "";
    const header = `<!-- ${model}, ${((Date.now() - t0) / 1000).toFixed(0)} s, fps ${fps}, sources: ${positional.map((s) => (isUrl(s) ? s : path.basename(s))).join(" | ")}, tokens ${res.usageMetadata?.totalTokenCount ?? "?"} -->\n`;
    const out = opts.get("out");
    if (out) {
      await fs.mkdir(path.dirname(path.resolve(out)), { recursive: true });
      await fs.writeFile(out, header + text);
      console.log(`ok ${model}: ${text.length} знаков → ${out}`);
    } else console.log(header + text);
    process.exit(0);
  } catch (err) {
    console.log(`не удалось ${model}: ${(err instanceof Error ? err.message : String(err)).slice(0, 300)}`);
  }
}
process.exit(1);
