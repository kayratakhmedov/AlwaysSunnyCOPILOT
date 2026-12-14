/**
 * Gemini watches the finished episode with picture AND sound, like a viewer,
 * against the planned shot list: does the right person speak in each shot,
 * do lips move with the voice, are planned sounds heard, what visible AI
 * artefacts a viewer would notice. Claude sees stills only; this is the only
 * check that hears the episode.
 *
 * Free on the Gemini free tier. Runs only with a Gemini key; off with
 * STUDIO_GEMINI_WATCH=off. Findings go to the audit warnings, never block.
 */
import path from "node:path";
import type { GoogleGenAI, Part } from "@google/genai";
import type { SceneItem } from "./types.js";
import { geminiWatchOn } from "./studioMode.js";

export const WATCH_MODELS = ["gemini-3.5-flash", "gemini-3.5-pro"];

export function geminiWatchEnabled(): boolean {
  // Off by default (owner, 2026-12-14): STUDIO_GEMINI_WATCH=on brings it back.
  if (!geminiWatchOn()) return false;
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

/** Upload a local mp4 to the Gemini Files API (or pass a URL through) and wait until it is ready. */
export async function videoPart(ai: GoogleGenAI, source: string, fps = 2): Promise<Part> {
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

export type WatchShot = { shot: number; fromSec: number; toSec: number; speaker: string; line: string; reply?: string; replySpeaker?: string; sounds: string[] };

/** The planned shot list on the episode's timeline. */
export function plannedShots(scenes: SceneItem[], durations: number[], language: "ru" | "uz"): WatchShot[] {
  let t = 0;
  return scenes.map((s, i) => {
    const d = durations[i] ?? s.shotSeconds ?? 5;
    const shot: WatchShot = {
      shot: i + 1,
      fromSec: Number(t.toFixed(2)),
      toSec: Number((t + d).toFixed(2)),
      speaker: s.characterNameRu || s.characterId,
      line: (language === "ru" ? s.ruNarration : s.uzNarration) ?? "",
      sounds: [...(s.sfxTags ?? []), ...(s.sfxCues ?? []).map((c) => c.tag)].filter((x, k, a) => a.indexOf(x) === k),
    };
    const reply = language === "ru" ? s.replyRu : s.replyUz;
    if (reply?.trim()) {
      shot.reply = reply;
      shot.replySpeaker = s.replyCharacterId;
    }
    t += d;
    return shot;
  });
}

export function watchPrompt(shots: WatchShot[], language: "ru" | "uz"): string {
  const list = shots
    .map((s) => `${s.shot}. ${s.fromSec}–${s.toSec} s · ${s.speaker}: "${s.line}"${s.reply ? ` · reply ${s.replySpeaker ?? ""}: "${s.reply}"` : ""}${s.sounds.length ? ` · sounds: ${s.sounds.join(", ")}` : ""}`)
    .join("\n");
  return `You are the quality reviewer of a short animated vertical episode (${language === "ru" ? "Russian" : "Uzbek"} voice). Watch it completely, picture AND sound.
The planned shot list (time on the episode timeline, who speaks, the exact line, planned sounds):
${list}

Report ONLY real problems a normal viewer would notice. For each problem give the shot number and the second.
Kinds:
- wrong_speaker: the voice heard does not belong to the person whose mouth moves, or nobody on screen seems to speak while a character line plays
- lips: lips clearly out of sync with the voice, or a mouth moves with no voice
- missing_line: a planned line is not heard, cut off, or another line is heard
- sound: a planned sound is missing, comes at a wrong moment, or an unwanted sound (babble, music too loud over voice, clicks)
- artefact: a visible AI defect (melting face or hands, extra limbs, morphing objects, a person popping in or out, flicker)
- continuity: a person, clothing or prop changes between shots of the same place without reason
- other: anything else that breaks the episode
Severity: "major" when a viewer would stop watching or misunderstand the story, else "minor".
Answer strictly as JSON, no prose:
{"problems":[{"shot":1,"atSec":2.5,"kind":"lips","severity":"minor","note":"short, in Russian"}],"overall":"one short sentence in Russian"}
If there are no problems, return {"problems":[],"overall":"..."}.`;
}

export type WatchProblem = { shot?: number; atSec?: number; kind: string; severity: "major" | "minor"; note: string };
export type WatchResult = { problems: WatchProblem[]; overall: string; model: string };

const KINDS: Record<string, string> = {
  wrong_speaker: "не тот голос",
  lips: "губы",
  missing_line: "реплика",
  sound: "звук",
  artefact: "артефакт",
  continuity: "непрерывность",
  other: "прочее",
};

export function parseWatch(text: string): { problems: WatchProblem[]; overall: string } {
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const raw = JSON.parse(json) as { problems?: unknown[]; overall?: unknown };
  const problems = (Array.isArray(raw.problems) ? raw.problems : [])
    .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === "object")
    .map((p) => ({
      shot: Number.isFinite(Number(p.shot)) ? Number(p.shot) : undefined,
      atSec: Number.isFinite(Number(p.atSec)) ? Number(p.atSec) : undefined,
      kind: String(p.kind ?? "other") in KINDS ? String(p.kind) : "other",
      severity: (p.severity === "major" ? "major" : "minor") as "major" | "minor",
      note: String(p.note ?? "").trim().slice(0, 240),
    }))
    .filter((p) => p.note);
  return { problems, overall: String(raw.overall ?? "").trim().slice(0, 240) };
}

/** Audit warnings from a watch: major problems first, at most 8 lines. */
export function watchWarnings(language: "ru" | "uz", r: { problems: WatchProblem[]; overall: string }): string[] {
  const tag = language.toUpperCase();
  const sorted = [...r.problems].sort((a, b) => (a.severity === b.severity ? (a.atSec ?? 0) - (b.atSec ?? 0) : a.severity === "major" ? -1 : 1));
  const lines = sorted.slice(0, 8).map((p) => {
    const where = [p.shot ? `план ${p.shot}` : "", p.atSec !== undefined ? `${p.atSec.toFixed(1)} с` : ""].filter(Boolean).join(", ");
    return `Просмотр Gemini ${tag}${where ? ` (${where})` : ""}: ${p.severity === "major" ? "серьёзно, " : ""}${KINDS[p.kind]} — ${p.note}`;
  });
  if (sorted.length > 8) lines.push(`Просмотр Gemini ${tag}: ещё ${sorted.length - 8} замечаний.`);
  return lines;
}

export async function watchEpisode(opts: { mp4Path: string; scenes: SceneItem[]; durations: number[]; language: "ru" | "uz"; ai?: GoogleGenAI }): Promise<WatchResult> {
  const ai = opts.ai ?? new (await import("@google/genai")).GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const part = await videoPart(ai, opts.mp4Path);
  const prompt = watchPrompt(plannedShots(opts.scenes, opts.durations, opts.language), opts.language);
  let last: unknown;
  for (const model of process.env.GEMINI_WATCH_MODEL ? [process.env.GEMINI_WATCH_MODEL] : WATCH_MODELS) {
    try {
      const res = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts: [part, { text: prompt }] }],
        config: { temperature: 0.2, responseMimeType: "application/json", maxOutputTokens: 4000 },
      });
      return { ...parseWatch(res.text ?? ""), model };
    } catch (e) {
      last = e;
    }
  }
  throw new Error(String((last as Error)?.message ?? last).slice(0, 200));
}
