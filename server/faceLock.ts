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

/**
 * Надписи на рисунке разрешены (владелец, 13.12.2026): документ, вывеска, экран
 * могут нести короткий текст. Слово, которое зритель читает на своём языке,
 * по-прежнему лучше дать штампом signRu / signUz: одна картинка идёт в оба ролика.
 */
export const ART_TEXT_PROMPT_EN =
  "Text is allowed where the scene naturally has it (documents, signs, screens, price tags): keep it short and legible.";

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
 * Задание картинки идёт модели по-английски: кириллица в нём (в том числе
 * надпись на рисунке по-русски) остановит заказ на языковом шлюзе.
 */
export function textInArtViolations(imageEn: string | undefined): string[] {
  return /\p{Script=Cyrillic}/u.test(imageEn ?? "") ? ["кириллица в задании"] : [];
}
