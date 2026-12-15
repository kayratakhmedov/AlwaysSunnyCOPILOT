import fsSync from "node:fs";
import path from "node:path";

/**
 * The studio's brand contract (brand/brand.json, described in brand/brand.md):
 * the one font, the caption look and the one safe zone for Shorts, Reels,
 * TikTok and Telegram. The picture style lives in server/look.ts. Code reads
 * it here so a brand change is a JSON edit, not a code change.
 */
export interface Brand {
  font: { family: string; file: string };
  subtitles: { maxWords: number; maxChars: number; sizePx: number; outlinePx: number; shadowPx: number; colour: string; outlineColour: string };
  safeZone: { top: number; bottom: number; left: number; right: number; marginPx: number; platforms?: string };
}

export const FRAME_W = 1080;
export const FRAME_H = 1920;

const DEFAULT_BRAND: Brand = {
  font: { family: "Inter ExtraBold", file: "brand/fonts/Inter-ExtraBold.otf" },
  subtitles: { maxWords: 3, maxChars: 18, sizePx: 84, outlinePx: 8, shadowPx: 2, colour: "#FFFFFF", outlineColour: "#000000" },
  safeZone: { top: 0.14, bottom: 0.25, left: 0.06, right: 0.15, marginPx: 24 },
};

let cached: Brand | undefined;

export function brand(root = process.cwd()): Brand {
  if (cached) return cached;
  try {
    const raw = JSON.parse(fsSync.readFileSync(path.resolve(root, "brand/brand.json"), "utf8")) as Partial<Brand>;
    cached = {
      font: { ...DEFAULT_BRAND.font, ...raw.font },
      subtitles: { ...DEFAULT_BRAND.subtitles, ...raw.subtitles },
      safeZone: { ...DEFAULT_BRAND.safeZone, ...raw.safeZone },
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
 * Advance widths of the brand font (Inter ExtraBold, em units, read from the
 * font file with fontTools): Latin with ö ğ ş ç ü, Cyrillic with ў қ ғ ҳ, digits
 * and punctuation; anything else counts as a wide letter.
 */
const ADVANCE_EM: Record<string, number> = {"A": 0.77, "B": 0.665, "C": 0.744, "D": 0.723, "E": 0.61, "F": 0.585, "G": 0.752, "H": 0.749, "I": 0.286, "J": 0.59, "K": 0.738, "L": 0.565, "M": 0.943, "N": 0.766, "O": 0.773, "P": 0.652, "Q": 0.782, "R": 0.662, "S": 0.66, "T": 0.677, "U": 0.727, "V": 0.77, "W": 1.059, "X": 0.761, "Y": 0.752, "Z": 0.679, "Ö": 0.773, "Ğ": 0.752, "Ş": 0.66, "Ç": 0.744, "Ü": 0.727, "İ": 0.286, "a": 0.588, "b": 0.638, "c": 0.595, "d": 0.638, "e": 0.601, "f": 0.41, "g": 0.639, "h": 0.635, "i": 0.283, "j": 0.283, "k": 0.593, "l": 0.283, "m": 0.927, "n": 0.635, "o": 0.619, "p": 0.638, "q": 0.638, "r": 0.42, "s": 0.573, "t": 0.382, "u": 0.635, "v": 0.615, "w": 0.863, "x": 0.594, "y": 0.618, "z": 0.581, "ö": 0.619, "ğ": 0.639, "ş": 0.573, "ç": 0.595, "ü": 0.635, "А": 0.77, "Б": 0.647, "В": 0.665, "Г": 0.584, "Д": 0.888, "Е": 0.61, "Ё": 0.61, "Ж": 1.113, "З": 0.657, "И": 0.766, "Й": 0.766, "К": 0.738, "Л": 0.75, "М": 0.943, "Н": 0.749, "О": 0.773, "П": 0.749, "Р": 0.652, "С": 0.744, "Т": 0.677, "У": 0.721, "Ф": 0.838, "Х": 0.761, "Ц": 0.786, "Ч": 0.71, "Ш": 1.001, "Щ": 1.035, "Ъ": 0.836, "Ы": 0.933, "Ь": 0.668, "Э": 0.744, "Ю": 1.054, "Я": 0.662, "Ў": 0.721, "Қ": 0.784, "Ғ": 0.584, "Ҳ": 0.803, "а": 0.588, "б": 0.618, "в": 0.582, "г": 0.459, "д": 0.685, "е": 0.601, "ё": 0.601, "ж": 0.886, "з": 0.529, "и": 0.635, "й": 0.635, "к": 0.6, "л": 0.616, "м": 0.829, "н": 0.635, "о": 0.619, "п": 0.624, "р": 0.638, "с": 0.595, "т": 0.528, "у": 0.618, "ф": 0.827, "х": 0.594, "ц": 0.68, "ч": 0.611, "ш": 0.875, "щ": 0.908, "ъ": 0.692, "ы": 0.835, "ь": 0.603, "э": 0.595, "ю": 0.877, "я": 0.587, "ў": 0.618, "қ": 0.638, "ғ": 0.459, "ҳ": 0.632, "0": 0.692, "1": 0.441, "2": 0.638, "3": 0.657, "4": 0.688, "5": 0.652, "6": 0.662, "7": 0.588, "8": 0.664, "9": 0.662, " ": 0.219, ".": 0.353, ",": 0.353, "!": 0.358, "?": 0.579, ";": 0.36, ":": 0.353, "…": 1.058, "—": 1.0, "–": 0.5, "-": 0.471, "\"": 0.586, "«": 0.691, "»": 0.691, "“": 0.581, "”": 0.569, "‘": 0.331, "’": 0.331, "ʻ": 0.304, "ʼ": 0.331, "'": 0.354, "(": 0.382, ")": 0.382, "%": 1.029};

/**
 * libass sizes a font by its full height (ascender + descender), not by the
 * em: for Inter 2048 / (1984 + 494) of the ASS Fontsize. Read from the font
 * file with the widths; checked against a rendered frame in the tests.
 */
export const ASS_EM_PER_FONTSIZE = 0.8265;

/** Width of a caption line as libass draws it in the brand font, outline included (pixels at the ASS Fontsize). */
export function textWidthPx(text: string, sizePx = brand().subtitles.sizePx): number {
  const em = [...text].reduce((w, ch) => w + (ADVANCE_EM[ch] ?? 0.8), 0);
  return em * sizePx * ASS_EM_PER_FONTSIZE + 2 * brand().subtitles.outlinePx;
}

/** The caption field: frame width inside the safe zone (left and right margins of the style). */
export function captionFieldPx(): number {
  const z = brand().safeZone;
  return FRAME_W - Math.round(FRAME_W * z.left) - Math.round(FRAME_W * z.right);
}
