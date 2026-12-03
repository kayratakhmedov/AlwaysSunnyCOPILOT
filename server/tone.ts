import fs from "node:fs/promises";
import path from "node:path";
import type { SceneItem } from "./types.js";

/**
 * Studio-wide tone and audience guide. Every thinking role (writers' room,
 * critic, owner revisions, auditor) receives it. The owner can edit it in the
 * "Регламент" tab; the edited text is stored in data/tone-guide.md.
 */
export const DEFAULT_TONE_GUIDE = `ТОН И АУДИТОРИЯ СТУДИИ (действует для каждого выпуска)

Зритель — 17–25 лет: студенты и молодые люди, которые начинают самостоятельную жизнь в современном Узбекистане (Ташкент и областные центры). Живут в телефоне, Telegram и Instagram, подрабатывают, снимают жильё, учатся на курсах, спорят с родителями о будущем. Нравоучение и пропаганду распознают за секунду и пролистывают.

Как с ним говорить:
- На равных. Герои — взрослые люди со своими интересами, а не примеры для подражания. Они ошибаются, хитрят, стесняются, торгуются, сомневаются.
- Ставки реальные и сегодняшние: деньги, время, репутация в чате, дружба, место в общежитии, стажировка, отношения с родителями, первая работа.
- Мир узнаваемый и точный: Telegram-чаты, доставка, такси, HEMIS, кофейня у вуза, маршрутка, базар, махалля, рабочие смены, дедлайны. Без открыточной экзотики.
- Юмор — из наблюдения: неловкость, ирония, самоирония, сухая реплика, несовпадение ожиданий, пауза перед ответом, реакция второго героя. Смешно, потому что узнаваемо. Ориентир — умный юмор Gravity Falls: шутка работает и для взрослого.
- Подтекст важнее текста. Зритель умный: часть смысла остаётся несказанной, вывод он делает сам.
- Финал — поступок, реакция или открытый вопрос, а не вывод вслух. Допустимы острые, тревожные и неоднозначные истории.

Чего не делать:
- Никаких лекций: взрослый, учитель или ведущая объясняет молодым, что хорошо и что плохо; «вот видишь», «запомни», «важно помнить», «давайте все вместе», «вот почему нужно…»; итоговая мораль; герой-эталон, который всё делает правильно с первой попытки.
- Никакого плоского юмора: падения и кривляния ради смеха, гримасы, каламбуры ради каламбуров, высмеивание внешности, акцента, возраста или профессии, бородатые анекдоты.
- Никакого сюсюканья и детской подачи: уменьшительно-ласкательные слова, восторженные восклицания, мультяшно-наивные реакции.
- Никакого канцелярита и пресс-релиза: госинициативу показываем через то, что она меняет в жизни конкретного героя, с точными условиями.
- Сленг — дозированно и естественно для конкретного героя, а не «как взрослые думают, что говорит молодёжь».`;

const TONE_PATH = path.resolve(process.cwd(), "data/tone-guide.md");

export async function loadToneGuide(): Promise<{ text: string; isDefault: boolean }> {
  try {
    const text = (await fs.readFile(TONE_PATH, "utf8")).trim();
    if (text.length > 40) return { text, isDefault: false };
  } catch {
    // no custom guide yet
  }
  return { text: DEFAULT_TONE_GUIDE, isDefault: true };
}

/** Saves the owner's guide; an empty text restores the default. */
export async function saveToneGuide(text: string): Promise<{ text: string; isDefault: boolean }> {
  const clean = text.trim().slice(0, 8000);
  if (!clean) {
    await fs.rm(TONE_PATH, { force: true });
    return { text: DEFAULT_TONE_GUIDE, isDefault: true };
  }
  await fs.mkdir(path.dirname(TONE_PATH), { recursive: true });
  await fs.writeFile(TONE_PATH, clean, "utf8");
  return { text: clean, isDefault: false };
}

/**
 * Cheap safety net on top of the critic: phrases that turn a scene into a
 * lecture. Matches are sent back to the writer as must-fix notes.
 */
export const PREACHY_PATTERNS: Array<{ re: RegExp; why: string }> = [
  { re: /вот видишь/i, why: "«вот видишь» — нотация" },
  // \b does not see Cyrillic letters: these two never matched.
  { re: /(?<![а-яё])запомни(те)?(?![а-яё])/i, why: "«запомни» — нотация" },
  { re: /важно (помнить|понимать|знать)/i, why: "«важно помнить» — лекция" },
  { re: /давайте (все )?вместе/i, why: "«давайте вместе» — призыв со сцены" },
  { re: /вот почему (нужно|надо|важно)/i, why: "вывод вслух" },
  { re: /мораль/i, why: "мораль вслух" },
  { re: /(нужно|надо) всегда/i, why: "поучение «надо всегда»" },
  { re: /никогда не (надо|нужно|стоит)/i, why: "поучение «никогда не надо»" },
  { re: /(?<![а-яё])молод(ец|цы)(?![а-яё])/i, why: "похвала сверху вниз" },
  { re: /правильно (сделал|поступил)/i, why: "оценка поступка вслух" },
  { re: /(урок|вывод) (такой|в том)/i, why: "вывод вслух" },
];

export function detectToneViolations(scenes: SceneItem[]): string[] {
  const issues: string[] = [];
  scenes.forEach((s, i) => {
    const line = s.ruNarration ?? "";
    for (const p of PREACHY_PATTERNS) {
      if (p.re.test(line)) {
        issues.push(`Тон, кадр ${i + 1}: реплика «${line.slice(0, 80)}» — ${p.why}. Перепиши: мысль должна быть видна в поступке, а не сказана.`);
        break;
      }
    }
  });
  return issues;
}
