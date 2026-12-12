import fsSync from "node:fs";
import path from "node:path";

/**
 * The studio's brand contract (brand/brand.json, described in brand/brand.md):
 * palette, the one font, caption look and the one safe zone for Shorts, Reels, TikTok and Telegram. Code reads
 * it here so a brand change is a JSON edit, not a code change.
 */
export interface Brand {
  palette: { paper: string; archive: string; graphite: string; accents: string[] };
  illustrationStyleEn: string;
  font: { family: string; file: string };
  subtitles: { maxWords: number; maxChars: number; sizePx: number; outlinePx: number; shadowPx: number; colour: string; outlineColour: string };
  figure: { sizePx: number };
  safeZone: { top: number; bottom: number; left: number; right: number; marginPx: number; platforms?: string };
  channelMark: { textRu: string; textUz: string };
}

export const FRAME_W = 1080;
export const FRAME_H = 1920;

const DEFAULT_BRAND: Brand = {
  palette: { paper: "#F1E9D8", archive: "#D8C8A8", graphite: "#2B2B30", accents: ["#C9432B", "#2E6E8E"] },
  illustrationStyleEn: "muted paper, archive-beige and graphite palette with at most two accents",
  font: { family: "Inter ExtraBold", file: "brand/fonts/Inter-ExtraBold.otf" },
  subtitles: { maxWords: 3, maxChars: 18, sizePx: 84, outlinePx: 8, shadowPx: 2, colour: "#FFFFFF", outlineColour: "#000000" },
  figure: { sizePx: 108 },
  safeZone: { top: 0.14, bottom: 0.25, left: 0.06, right: 0.15, marginPx: 24 },
  channelMark: { textRu: "Всё солнечно", textUz: "Hammasi quyoshli" },
};

let cached: Brand | undefined;

export function brand(root = process.cwd()): Brand {
  if (cached) return cached;
  try {
    const raw = JSON.parse(fsSync.readFileSync(path.resolve(root, "brand/brand.json"), "utf8")) as Partial<Brand>;
    cached = {
      ...DEFAULT_BRAND, ...raw,
      palette: { ...DEFAULT_BRAND.palette, ...raw.palette },
      font: { ...DEFAULT_BRAND.font, ...raw.font },
      subtitles: { ...DEFAULT_BRAND.subtitles, ...raw.subtitles },
      figure: { ...DEFAULT_BRAND.figure, ...raw.figure },
      safeZone: { ...DEFAULT_BRAND.safeZone, ...raw.safeZone },
      channelMark: { ...DEFAULT_BRAND.channelMark, ...raw.channelMark },
    };
  } catch {
    cached = DEFAULT_BRAND;
  }
  return cached;
}

/** The brand font file (absolute), or undefined when it is missing on this machine. */
export function brandFontFile(root = process.cwd()): string | undefined {
  const file = path.resolve(root, brand(root).font.file);
  return fsSync.existsSync(file) ? file : undefined;
}

/** Family name libass needs to pick the brand font from its folder. */
export function brandFontFamily(): string {
  return brand().font.family.replace(/\s+(ExtraBold|Bold|Black|SemiBold)$/u, "") || "Inter";
}

/**
 * Generous width of a line in the brand font (bold sans: about 0.64 em per
 * character; capitals and digits are the widest). An estimate that errs wide,
 * so a line that passes it fits on screen.
 */
export function textWidthPx(text: string, sizePx: number): number {
  return [...text].reduce((w, ch) => w + (/[A-ZА-ЯЁЎҚҒҲ0-9%МШЩЖЮWmшщжю]/u.test(ch) ? 0.78 : /[\s.,:;'ʻʼ’!|il]/u.test(ch) ? 0.32 : 0.62), 0) * sizePx;
}
