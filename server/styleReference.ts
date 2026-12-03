import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { getStyleSheetAsset } from "./cast.js";
import { currentLook, fileReady, placeSample3dPath } from "./look.js";
import type { SettingSheetId } from "./types.js";

const execFileAsync = promisify(execFile);

/**
 * Why this exists: the courtyard and bazaar sheets contain Masha and Madina.
 * When a whole sheet was passed to the image model "for style only", the model
 * copied both women into the supposedly empty workshop backdrop
 * (data/renders/sun_mx382xzs_ef1c04/visuals/backdrop_artisan_workshop.png),
 * and every later keyframe inherited the extra character.
 *
 * Here each environment sheet is cropped to a band that contains no people
 * (measured on the approved PNGs: people start at ~31% height on courtyard and
 * ~28% on bazaar). The crop keeps line work, palette, paper grain and light.
 * Character line-up sheets (study/work/family/leads) have no environment, so
 * they fall back to the courtyard crop.
 */
export const PEOPLE_FREE_CROPS: Record<
  "courtyard" | "bazaar",
  { x: number; y: number; w: number; h: number }
> = {
  // Fractions of the source image. Courtyard: house wall, window, carved
  // pillar and lamp; the vine band above is excluded because the first live
  // test copied the grapevine into an indoor workshop.
  courtyard: { x: 0, y: 0.15, w: 0.5, h: 0.15 },
  bazaar: { x: 0, y: 0, w: 1, h: 0.27 },
};

export function environmentSheetFor(
  settingSheet: SettingSheetId
): "courtyard" | "bazaar" {
  return settingSheet === "bazaar" ? "bazaar" : "courtyard";
}

export function buildCropFilter(crop: { x: number; y: number; w: number; h: number }): string {
  return `crop=iw*${crop.w}:ih*${crop.h}:iw*${crop.x}:ih*${crop.y}`;
}

const CACHE_DIR = path.resolve(process.cwd(), "data/style-cache");

/** Bump when PEOPLE_FREE_CROPS change, so new backdrops are generated, not reused. */
export const STYLE_REFERENCE_VERSION = "v2";

/**
 * Returns a path to a cached people-free style reference PNG for the sheet.
 * Falls back to the original sheet if ffmpeg is unavailable (logged by caller).
 */
export async function getPeopleFreeStyleReference(
  settingSheet: SettingSheetId
): Promise<{ path: string; cropped: boolean; sourceSheet: string }> {
  const env = environmentSheetFor(settingSheet);
  if (currentLook() === "3d") {
    // The 3D twin of the people-free crop (look.ts), made once per kind of place.
    const sample = placeSample3dPath(env);
    if (!fileReady(sample)) throw new Error(`3D-образец места «${env}» ещё не сделан.`);
    return { path: sample, cropped: true, sourceSheet: env };
  }
  const source = getStyleSheetAsset(env).diskPath;
  const crop = PEOPLE_FREE_CROPS[env];
  const out = path.join(CACHE_DIR, `${env}_people_free_${STYLE_REFERENCE_VERSION}.png`);
  try {
    const st = await fs.stat(out);
    if (st.size > 1024) return { path: out, cropped: true, sourceSheet: env };
  } catch {
    // not cached yet
  }
  try {
    await fs.mkdir(CACHE_DIR, { recursive: true });
    await execFileAsync("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-i",
      source,
      "-vf",
      buildCropFilter(crop),
      out,
    ]);
    return { path: out, cropped: true, sourceSheet: env };
  } catch {
    return { path: source, cropped: false, sourceSheet: env };
  }
}
