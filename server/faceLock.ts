// Жёсткое правило «лица только из базы эмоций» для иллюстрированного монтажа.
// Модель картинок рисует предметы, места и руки, но не героев: лицо героя в ролике —
// это всегда готовый спрайт из cast/packs/<ID>/ (packCrop), а не новая генерация.
// Проверка стоит в editorialIssues, то есть до оплаты картинок.
import { STUDIO_CAST } from "./cast.js";
import type { CharacterCard } from "./types.js";

/** Текст, который уходит в задание модели картинок для каждой иллюстрации. */
export const FACE_LOCK_PROMPT_EN =
  "Do not draw any of the show's characters and no recognisable human faces or portraits: hands, silhouettes from behind and objects only.";

const FACE_WORDS = /\b(face|faces|portrait|portraits|selfie|headshot|close-up of (?:a |an |the )?(?:man|woman|boy|girl|person|host|presenter))\b/i;

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Имена и коды героев, названные в описании картинки, плюс признаки портрета. */
export function faceLockViolations(imageEn: string | undefined, cast: CharacterCard[] = STUDIO_CAST): string[] {
  const text = imageEn ?? "";
  if (!text.trim()) return [];
  const found: string[] = [];
  for (const c of cast) {
    const names = [c.id, c.nameRu, c.nameUz].filter((n): n is string => !!n && n.length >= 3);
    if (names.some(n => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(n)}($|[^\\p{L}\\p{N}])`, "iu").test(text)))
      found.push(`герой ${c.nameRu || c.id}`);
  }
  const face = text.match(FACE_WORDS)?.[0];
  if (face) found.push(`лицо («${face}»)`);
  return found;
}
