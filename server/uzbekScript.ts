/**
 * Uzbek Latin text for the two places it leaves the studio: the voice and the
 * subtitles.
 *
 * The writers write today's Latin alphabet (oʻ, gʻ, sh, ch). The apostrophe
 * after o and g came out in four or five shapes (o', o‘, o’, oʻ, o`), and the
 * voice model read them as it pleased. Every line is normalised to one shape
 * before it is voiced.
 *
 * The 2026 alphabet law (ZRU-1184, in force from 22 April 2027) replaces oʻ,
 * gʻ, sh and ch with ö, ğ, ş and ç; the only apostrophe left is the tutuq
 * (separator). The conversion is mechanical, so the writers keep writing the
 * alphabet they know best, the voice keeps getting the spelling its model was
 * trained on, and the subtitles are converted at the very end.
 * UZ_ALPHABET: "auto" (default; the new alphabet from 22 April 2027,
 * Tashkent date), "2027" (new now) or "current".
 */

// Every shape of the apostrophe seen after o/g and as the tutuq.
const APOS = "['\u2018\u2019\u02BB\u02BC`\u00B4]";
const OKINA = "\u02BB"; // the sign of oʻ and gʻ
const TUTUQ = "\u02BC"; // the separator: maʼno, sanʼat

export const UZ_ALPHABET_2027_FROM = "2027-04-22";
export type UzAlphabet = "current" | "2027";

/** Today's alphabet with one apostrophe shape: oʻ gʻ for the letters, ʼ for the separator. */
export function normalizeUzbek(text: string): string {
  return text
    .replace(new RegExp(`([OoGg])${APOS}`, "g"), `$1${OKINA}`)
    .replace(new RegExp(`(?<![OoGg])(?<=\\p{L})${APOS}(?=\\p{L})`, "gu"), TUTUQ);
}

/** The 2027 alphabet: ö ğ ş ç; s and h that were kept apart by the tutuq are two plain letters now. */
export function toUzbek2027(text: string): string {
  return normalizeUzbek(text)
    .replace(/O\u02BB/g, "Ö")
    .replace(/o\u02BB/g, "ö")
    .replace(/G\u02BB/g, "Ğ")
    .replace(/g\u02BB/g, "ğ")
    .replace(/S[Hh]/g, "Ş")
    .replace(/sh/g, "ş")
    .replace(/C[Hh]/g, "Ç")
    .replace(/ch/g, "ç")
    .replace(/([Ss])\u02BC([Hh])/g, "$1$2");
}

/** Back to today's alphabet (an owner's edit typed in the new letters still reaches the voice as it expects). */
export function toUzbekCurrent(text: string): string {
  return normalizeUzbek(
    text
      .replace(/Ö/g, `O${OKINA}`)
      .replace(/ö/g, `o${OKINA}`)
      .replace(/Ğ/g, `G${OKINA}`)
      .replace(/ğ/g, `g${OKINA}`)
      // An all-caps word keeps its caps: ŞAHAR → SHAHAR, Şahar → Shahar.
      .replace(/Ş(?=([A-ZÖĞŞÇ]?))/g, (_m, next: string) => (next ? "SH" : "Sh"))
      .replace(/ş/g, "sh")
      .replace(/Ç(?=([A-ZÖĞŞÇ]?))/g, (_m, next: string) => (next ? "CH" : "Ch"))
      .replace(/ç/g, "ch")
  );
}

/**
 * Alphabet of subtitles. Owner, 15.12.2026: subtitles in the new letters
 * (ö ğ ş ç) already now; UZ_ALPHABET=current keeps oʻ gʻ sh ch, =auto switches
 * on 22.04.2027. Spoken lines (what the voice models read) stay in today's letters.
 */
export function subtitleAlphabet(now = new Date()): UzAlphabet {
  const v = (process.env.UZ_ALPHABET ?? "2027").trim().toLowerCase();
  if (v === "2027" || v === "new") return "2027";
  if (v === "current" || v === "old") return "current";
  const tashkentDate = new Date(now.getTime() + 5 * 3600_000).toISOString().slice(0, 10);
  return tashkentDate >= UZ_ALPHABET_2027_FROM ? "2027" : "current";
}

/** What the viewer reads: subtitles and captions. */
export function uzbekForReaders(text: string, alphabet: UzAlphabet = subtitleAlphabet()): string {
  return alphabet === "2027" ? toUzbek2027(text) : normalizeUzbek(toUzbekCurrent(text));
}

/** What the voice model reads: today's alphabet, one apostrophe shape. */
export function uzbekForSpeech(text: string): string {
  return toUzbekCurrent(text);
}
