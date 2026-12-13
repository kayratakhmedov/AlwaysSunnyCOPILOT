// Лица в иллюстрированном монтаже.
// Наших главных героев (ведущие и герои пула: kind lead / supporting) модель
// картинок не рисует никогда: их лицо в ролике — только готовый спрайт из
// cast/packs/<ID>/ (packCrop). Обычные люди в сюжетной сцене (врачи, болельщики,
// семья, покупатели) разрешены как второстепенные и массовка: обобщённая
// внешность, на среднем или общем плане, без сходства с героями. Запрещён
// одиночный портрет и крупное лицо. Проверка стоит в editorialIssues, до сметы.
import { STUDIO_CAST } from "./cast.js";
import type { CharacterCard } from "./types.js";

/** Текст, который уходит в задание модели картинок для каждой иллюстрации. */
export const FACE_LOCK_PROMPT_EN =
  "None of the show's main characters appears (they are added later as separate sprites). " +
  "People may appear as background/secondary characters only, generic appearances, no resemblance to main cast: " +
  "seen at medium or wide distance, never a single-person portrait or a close-up of a face.";

/** Чистые поверхности: модель картинок рисует псевдобуквы, осмысленный текст накладывает монтаж (signRu / signUz). */
export const CLEAN_SURFACES_PROMPT_EN =
  "No text anywhere: no text, no gibberish letters, no pseudo-writing, no numbers; blank papers, blank documents, blank screens, blank signs, blank labels and price tags.";

/**
 * Одиночный портрет или крупное лицо. Лица в толпе, люди в сцене и «faces of
 * fans» не портрет; «close-up of a man», «portrait», «his face fills the frame» — портрет.
 */
const PORTRAIT_WORDS = /\b(portraits?|selfies?|headshots?|mugshots?|close[- ]?ups? of (?:a |an |the |his |her |their )?(?:(?:young |old |elderly |smiling |worried |angry )?(?:man|woman|boy|girl|person|host|presenter|face|doctor|player|fan|teacher|seller|child|kid))\b|(?:face|faces) close[- ]?ups?|(?:his|her|a|the) face fills|extreme close[- ]?up of (?:a |the )?face)/i;

/** Роли ведущих: в описании картинки они означают наших героев, а не случайного человека. */
const HOST_ROLES = /\b(the (?:host|presenter|anchor|narrator)|our (?:host|presenter|hero|heroes)|the show'?s (?:host|presenter|characters?|heroes?)|main (?:character|cast|hero)s?)\b/i;

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Главные герои: их лица только из листов эмоций. Гости и массовка пула — обобщённые люди. */
export const mainCast = (cast: CharacterCard[] = STUDIO_CAST) => cast.filter((c) => c.kind === "lead" || c.kind === "supporting");

/** Признаки внешности героя из карточки (appearanceEn), по которым его узнают: фраза из двух и больше слов. */
function appearanceMarks(c: CharacterCard): string[] {
  return (c.appearanceEn ?? "").split(/[,;]/).map((s) => s.trim().toLowerCase()).filter((s) => s.split(/\s+/).length >= 3);
}

/** Имена, коды, роли и приметы главных героев в описании картинки, плюс одиночный портрет. */
export function faceLockViolations(imageEn: string | undefined, cast: CharacterCard[] = STUDIO_CAST): string[] {
  const text = imageEn ?? "";
  if (!text.trim()) return [];
  const found: string[] = [];
  for (const c of mainCast(cast)) {
    const names = [c.id, c.nameRu, c.nameUz].filter((n): n is string => !!n && n.length >= 3);
    if (names.some(n => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(n)}($|[^\\p{L}\\p{N}])`, "iu").test(text)))
      found.push(`герой ${c.nameRu || c.id}`);
    else if (appearanceMarks(c).some((m) => text.toLowerCase().includes(m)))
      found.push(`внешность героя ${c.nameRu || c.id}`);
  }
  const role = text.match(HOST_ROLES)?.[0];
  if (role) found.push(`роль героя («${role}»)`);
  const face = text.match(PORTRAIT_WORDS)?.[0];
  if (face) found.push(`портрет («${face}»)`);
  return found;
}

/**
 * Текст, который модель картинок нарисовала бы буквами: кавычки, «надпись»,
 * «reads», кириллица. Осмысленная надпись идёт в signRu / signUz и
 * накладывается монтажом поверх чистой поверхности.
 */
const TEXT_REQUEST = /\b(lettering|inscriptions?|captions?|headlines?|slogans?|handwriting|handwritten|written (?:on|in|across)|that (?:says|reads)|which (?:says|reads)|saying ["“'«]|reads ["“'«]|labell?ed ["“'«]|with (?:the )?(?:words?|text|title|name)\b|text (?:on|reading|that)|the words?\b)/i;

export function textInArtViolations(imageEn: string | undefined): string[] {
  const text = imageEn ?? "";
  const found: string[] = [];
  const asked = text.match(TEXT_REQUEST)?.[0];
  if (asked) found.push(`надпись («${asked}»)`);
  const quoted = text.match(/["“«][^"”»]{2,}["”»]/u)?.[0];
  if (quoted) found.push(`текст в кавычках (${quoted})`);
  if (/\p{Script=Cyrillic}/u.test(text)) found.push("кириллица в задании");
  return found;
}
