// Studio switches of the hybrid RU pipeline (owner's brief, 2026-12-14).
// The costly steps stay in the code but are off by default; each comes back
// with its own variable, nothing is deleted.

const on = (name: string) => process.env[name]?.trim().toLowerCase() === "on";

/** Claude Vision judges (master frame, keyframe, storyboard, clip, takes): STUDIO_AI_JUDGES=on. */
export function aiJudgesOn(): boolean {
  return on("STUDIO_AI_JUDGES");
}

/** Drawn end frames (first-last interpolation): STUDIO_END_FRAMES=on. Clips start from one frame. */
export function endFramesOn(): boolean {
  return on("STUDIO_END_FRAMES");
}

/** Blender blockout of every shot: STUDIO_PREVIS=on. */
export function previsOn(): boolean {
  return on("STUDIO_PREVIS");
}

/** Automatic paid redraws and retakes after a failed check: STUDIO_AUTO_RETAKES=on. */
export function autoRetakesOn(): boolean {
  return on("STUDIO_AUTO_RETAKES");
}

/** Gemini watching the finished episode: STUDIO_GEMINI_WATCH=on. */
export function geminiWatchOn(): boolean {
  return on("STUDIO_GEMINI_WATCH");
}

/** The full writers' room (concepts, critic rounds): STUDIO_WRITERS_ROOM=full. Default: one pass. */
export function writersRoomFull(): boolean {
  return process.env.STUDIO_WRITERS_ROOM?.trim().toLowerCase() === "full";
}

/** Languages produced: STUDIO_LANGS=ru (default) or ru,uz. */
export function studioLangs(): Array<"ru" | "uz"> {
  const raw = (process.env.STUDIO_LANGS ?? "ru").toLowerCase();
  const langs = (["ru", "uz"] as const).filter((l) => raw.includes(l));
  return langs.length ? [...langs] : ["ru"];
}
