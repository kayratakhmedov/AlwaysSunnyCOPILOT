/**
 * How good (and how expensive) a paid episode is. While the studio is in
 * tests the owner wants the cheapest settings, so "draft" is the default:
 *
 *   draft     clips at 480p (≈ $0.016/s instead of $0.026/s at 768p), one
 *             take per shot (a single rejected take still gets its one
 *             automatic redo), effects from the sound library instead of
 *             from the picture (saves ≈ $0.015 per second of the episode).
 *             Frames stay at 1k: that is already the lowest image setting,
 *             and the frame checks need a readable face.
 *   standard  768p, three takes with Claude choosing the best, effects
 *             generated from the finished picture.
 *
 * STUDIO_QUALITY=standard switches back. WAVESPEED_TAKES and WAVESPEED_SFX,
 * when set, still win over the profile.
 */
export type StudioQuality = "draft" | "standard";

export function studioQuality(env: NodeJS.ProcessEnv = process.env): StudioQuality {
  return env.STUDIO_QUALITY?.trim().toLowerCase() === "standard" ? "standard" : "draft";
}

export const QUALITY_PROFILES: Record<StudioQuality, { label: string; prunaResolution: "480p" | "768p"; takes: number; pictureSfx: boolean }> = {
  draft: { label: "Черновое качество: 480p, один дубль, звуки из библиотеки", prunaResolution: "480p", takes: 1, pictureSfx: false },
  standard: { label: "Обычное качество: 768p, три дубля, шумы по видео", prunaResolution: "768p", takes: 3, pictureSfx: true },
};

export function qualityProfile(env: NodeJS.ProcessEnv = process.env) {
  return QUALITY_PROFILES[studioQuality(env)];
}

/** Effects generated from the finished picture (paid), or taken from sound/library (free once made). */
export function pictureSfxEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const sfx = env.WAVESPEED_SFX?.trim();
  if (sfx === "library") return false;
  if (sfx === "picture") return true;
  return qualityProfile(env).pictureSfx;
}
