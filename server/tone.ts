import fs from "node:fs/promises";
import path from "node:path";
import type { SceneItem } from "./types.js";
import { normalizeUzbek } from "./uzbekScript.js";

/**
 * Studio-wide tone and audience guide. Every thinking role (writers' room,
 * critic, owner revisions, auditor) receives it. The owner can edit it in the
 * "Регламент" tab; the edited text is stored in data/tone-guide.md.
 */
export const DEFAULT_TONE_GUIDE = `ТОН И АУДИТОРИЯ СТУДИИ (действует для каждого выпуска)

Зритель — всегда взрослый: 18–45 лет, Ташкент и областные центры современного Узбекистана. Работают, учатся, растят детей, снимают или покупают жильё, считают деньги, спорят с родителями и с собой о будущем. Живут в телефоне, Telegram и Instagram. Нравоучение и пропаганду распознают за секунду и пролистывают.

Рисовка у нас мультипликационная, но это не детское кино. Сюжет, ставки, юмор и речь — для взрослого человека, как во взрослой анимации и хорошем игровом кино. Дети могут быть героями, но история рассказана для взрослого зрителя и с его точки зрения. Проверка: стал бы взрослый пересылать это другу без иронии?

Как с ним говорить:
- На равных. Герои — взрослые люди со своими интересами, а не примеры для подражания. Они ошибаются, хитрят, стесняются, торгуются, сомневаются.
- Ставки реальные и сегодняшние: деньги, время, репутация в чате, дружба, место в общежитии, стажировка, отношения с родителями, первая работа.
- Мир узнаваемый и точный: Telegram-чаты, доставка, такси, HEMIS, кофейня у вуза, маршрутка, базар, махалля, рабочие смены, дедлайны. Без открыточной экзотики.
- Юмор — из наблюдения: неловкость, ирония, самоирония, сухая реплика, несовпадение ожиданий, пауза перед ответом, реакция второго героя. Смешно, потому что узнаваемо. Шутка рассчитана на взрослого: ирония, подтекст, узнаваемая жизненная ситуация.
- Подтекст важнее текста. Зритель умный: часть смысла остаётся несказанной, вывод он делает сам.
- Финал — поступок, реакция или открытый вопрос, а не вывод вслух. Допустимы острые, тревожные и неоднозначные истории: цена успеха, сомнение, усталость, страх проиграть.
- Гордость за страну и вдохновение — через конкретику, а не лозунги: точная деталь, цифра, цена, которую заплатил человек, реакция обычных людей вокруг. Пафос, флаги ради флагов и «мы все гордимся» вслух — нельзя; зритель должен почувствовать гордость сам.

Чего не делать:
- Никаких лекций: взрослый, учитель или ведущая объясняет молодым, что хорошо и что плохо; «вот видишь», «запомни», «важно помнить», «давайте все вместе», «вот почему нужно…»; итоговая мораль; герой-эталон, который всё делает правильно с первой попытки.
- Никакого плоского юмора: падения и кривляния ради смеха, гримасы, каламбуры ради каламбуров, высмеивание внешности, акцента, возраста или профессии, бородатые анекдоты.
- Никакого сюсюканья и детской подачи: уменьшительно-ласкательные слова, восторженные восклицания, мультяшно-наивные реакции, объяснение очевидного «как ребёнку», сказочные интонации, добрый злодей и злодей-дурачок.
- Никакого канцелярита и пресс-релиза: госинициативу показываем через то, что она меняет в жизни конкретного героя, с точными условиями.
- Сленг — дозированно и естественно для конкретного героя, а не «как взрослые думают, что говорит молодёжь».`;

/**
 * How people actually talk, in both languages. Every line is voiced, and a
 * written sentence read aloud is heard at once. The Uzbek part names the
 * concrete marks of spoken Tashkent Uzbek (present tense in -yap-, the
 * particles) and of its opposite, the newspaper register (-moqda, ushbu),
 * because "natural Uzbek" alone gave translated Russian.
 */
export const LIVE_SPEECH_RULES = `ЖИВАЯ РЕЧЬ (реплику произносит голос: зритель сразу слышит, сказана она или написана)
Для обоих языков:
- Люди говорят обрывками: неполная фраза, вопрос вместо утверждения, ответ не на тот вопрос, чужое слово, повторённое с другой интонацией. Идеально полное предложение («Я хочу сказать тебе, что я очень расстроена») — примета написанного текста.
- Чувство не называют («мне обидно», «я рада»), а выдают ответом, паузой, сменой темы: «Ага. Конечно.»
- У каждого своя речь по карточке: возраст, профессия, любимые слова. Проверка: закрой имена — узнаётся ли, кто говорит? Девятилетняя Малика и семидесятилетний Анвар не звучат одинаково.
- Обращения — как в Ташкенте: к старшим по имени с «ака» или «опа» (Рустам-ака, Саодат-опа), к учителю «домла»; так говорят и по-русски, и по-узбекски.
Русский:
- Живость дают частицы и связки: «ну», «же», «вот», «-то», «а», «да ладно», «слушай», «погоди», «ой» — одна-две на реплику, не больше.
- Без канцелярита: «осуществлять», «являться», «данный», «в целях», «в рамках», «в связи с», «в соответствии с». Исключение — герой нарочно передразнивает официальный тон, и это шутка.
- Сленг точечный, по возрасту героя.
Узбекский (не перевод русской реплики, а то, что герой сказал бы сам):
- Сегодняшняя разговорная речь Ташкента, а не язык газеты: настоящее время на -yap- («Nima qilyapsan?», «Kelyapti»), а не книжное -moqda; в речи нет «ushbu», «mazkur», «amalga oshirmoq», «hisoblanadi».
- Узбекскую речь оживляют частицы и междометия: -chi («Senchi?»), -da («Boʻldi-da»), -ku («Bilasan-ku»), -a («Zoʻr-a?»), axir, mana, qani, voy, ie, obbo.
- siz — старшим и малознакомым, sen — ровесникам и младшим; обращение не меняется без причины. Ласковое -jon (Malikajon) уместно, но не в каждой реплике.
- Узбекский порядок слов (глагол в конце) и свои обороты: русскую идиому не переводят по словам, а находят узбекскую.
- Узбекские слова длиннее русских, а кадр тот же: сокращай мысль, а не переводи каждое слово.
- Слова, которые в Ташкенте говорят по-узбекски каждый день (telefon, mashina), не заменяй книжными синонимами; но и русское слово туда, где есть обычное узбекское, не вставляй.
- Пиши сегодняшней латиницей: oʻ, gʻ, sh, ch. В новый алфавит 2027 года субтитры переводит система.`;

/**
 * The mission of the studio's explainers (owner's brief «План Б», 2026-12-12):
 * a universal mechanism for any everyday or social stereotype, no topic list.
 * Character 1 says the stereotype as a real, decent person would; Character 2
 * breaks it with a question and facts. The viewer recognises their own life
 * and agrees by logic, not because someone talked down to them.
 */
export const STEREOTYPE_MISSION = `МИССИЯ ВЫПУСКА
Зритель — взрослый житель Узбекистана. Мы бережно и точно разбираем бытовой или социальный стереотип и ведём зрителя от «так принято» к самостоятельной проверке. Тема — любая; механизм один.
- Герой 1 произносит стереотип всерьёз, своими словами, как говорит уважаемый и неглупый человек. У стереотипа есть понятная причина — назови её. Над ним не смеются, его не передразнивают.
- Герой 2 ломает его резким встречным вопросом, потом фактом и простым расчётом. Он не лектор и не судья: спрашивает, считает, сомневается вместе со зрителем.
- Ставка — то, что зритель потеряет или сохранит: деньги, здоровье, дети, безопасность, достоинство.
- Вывод: что в обычае важно сохранить, а что стоит пересчитать — словами этого выпуска и этих героев. Слова «оболочка», «суть», «считаем», «ладно» — не шаблон: каждый выпуск находит свои. Без морали вслух и без «надо».
- Финал — открытый вопрос, на который зрители ответят по-разному. Не «подпишитесь» и не «ставьте лайк».`;

/** Contempt for the person who holds the stereotype (RU and UZ): a fail for this format. */
export const MOCKERY_PATTERNS: Array<{ re: RegExp; why: string }> = [
  { re: /(?<![а-яё])(дур(ак|ацк|ость|очк)|глуп(ец|ость|о(?![а-яё]))|туп(ой|ая|ые|ица|о(?![а-яё]))|идиот|невежеств|невежд|мракобес|отстал(ый|ая|ые))/iu, why: "насмешка над тем, кто так думает" },
  { re: /(?<!\p{L})(ahmoq|tentak|nodon|jaholat|qoloq|savodsiz)/iu, why: "насмешка над тем, кто так думает" },
];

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
  // Second QA audit: the stereotype is argued, its holder is not shamed.
  { re: /(?<![а-яё])(стыдно (должно быть|вам|тебе)|как не стыдно)/i, why: "стыдят человека, а не разбирают стереотип" },
  { re: /(пора бы|пора уже) (понять|запомнить|осознать)/i, why: "нотация «пора понять»" },
  { re: /(каждый|все мы|мы все) (долж|обязан)/i, why: "призыв «каждый должен»" },
  { re: /(?<![а-яё])(надо|нужно) (уважать|ценить|понимать|беречь)(?![а-яё])/i, why: "мораль вслух" },
];

/** The same lecture marks in Uzbek; the text is normalised first (one apostrophe shape). */
export const PREACHY_PATTERNS_UZ: Array<{ re: RegExp; why: string }> = [
  { re: /(?<!\p{L})barakalla(?!\p{L})/iu, why: "«barakalla» — похвала сверху вниз" },
  { re: /to\u02BBg\u02BBri (qilding|qildingiz|qilibsan|qilibsiz)/iu, why: "«to\u02BBg\u02BBri qilding» — оценка поступка вслух" },
  { re: /(barchamiz|hammamiz) birga/iu, why: "«hammamiz birga» — призыв со сцены" },
  { re: /(esda|yodda|yodingizda|yodingda) tut/iu, why: "«esda tut» — нотация" },
  { re: /shuning uchun (ham )?(kerak|lozim|muhim)/iu, why: "вывод вслух" },
  { re: /xulosa (shu|shuki)/iu, why: "вывод вслух" },
  { re: /uyal(ish|ing|sang|masa)/iu, why: "стыдят человека, а не разбирают стереотип" },
  { re: /(har bir(imiz)?|hammamiz|barchamiz)(\s+\p{L}+){0,3}\s+(kerak|shart|lozim|majbur)/iu, why: "призыв «каждый должен»" },
  { re: /(hurmat qilish|qadrlash|tushunish) kerak/iu, why: "мораль вслух" },
];

/**
 * Written, not spoken: officialese that no one says in a kitchen. Kept narrow
 * (each one is a must-fix note and costs a rewrite): «данные» (data) and nouns
 * in -moq + -da (tomoqda, qaymoqda) are ordinary speech and do not match.
 */
export const BOOKISH_PATTERNS: Array<{ re: RegExp; why: string; lang: "ru" | "uz" }> = [
  { lang: "ru", re: /(?<![а-яё])(осуществ|являет|являют|посредством|вышеуказанн)/i, why: "канцелярит" },
  { lang: "ru", re: /(?<![а-яё])данн(ый|ая|ое|ого|ой|ую|ым)(?![а-яё])/i, why: "книжное «данный»" },
  { lang: "ru", re: /(?<![а-яё])в (целях|рамках|связи с|соответствии с)(?![а-яё])/i, why: "канцелярит" },
  { lang: "uz", re: /(?<!\p{L})(?!(?:to|qay|qar|chaq)moqda)\p{L}+moqda/iu, why: "книжное время на -moqda (в речи -yap-)" },
  { lang: "uz", re: /(?<!\p{L})(ushbu|mazkur|hisoblanadi|amalga oshir)/iu, why: "газетное слово" },
  // Second QA audit: more officialese that a person never says to another at home.
  { lang: "ru", re: /(?<![а-яё])(следует отметить|необходимо отметить|в настоящее время|на сегодняшний день|в данном случае|является ли)(?![а-яё])/i, why: "канцелярит" },
  { lang: "uz", re: /(?<!\p{L})(lozim|yuzasidan|maqsadida|tegishli tartibda|qayd etish|alohida ta\u02BBkidlash)(?!\p{L})/iu, why: "газетное слово" },
];

export function detectToneViolations(scenes: SceneItem[]): string[] {
  const issues: string[] = [];
  scenes.forEach((s, i) => {
    const lines: Array<{ text: string; lang: "ru" | "uz" }> = [
      { text: s.ruNarration ?? "", lang: "ru" },
      { text: s.replyRu ?? "", lang: "ru" },
      { text: normalizeUzbek(s.uzNarration ?? ""), lang: "uz" },
      { text: normalizeUzbek(s.replyUz ?? ""), lang: "uz" },
    ];
    for (const { text, lang } of lines) {
      if (!text.trim()) continue;
      const preachy = (lang === "ru" ? PREACHY_PATTERNS : PREACHY_PATTERNS_UZ).find((p) => p.re.test(text));
      if (preachy) {
        issues.push(`Тон, кадр ${i + 1}: реплика «${text.slice(0, 80)}» — ${preachy.why}. Перепиши: мысль должна быть видна в поступке, а не сказана.`);
        continue;
      }
      const bookish = BOOKISH_PATTERNS.find((p) => p.lang === lang && p.re.test(text));
      if (bookish) {
        issues.push(`Речь, кадр ${i + 1}: реплика «${text.slice(0, 80)}» — ${bookish.why}. Так не говорят: перепиши разговорно (см. «Живая речь»).`);
      }
    }
  });
  return issues;
}

/**
 * Topics where a wrong number or a careless word hurts people or breaks law in
 * Uzbekistan: religion, nationality and language, power and law, health,
 * family and gender. A script on such a topic needs at least two checked
 * facts with sources before it goes further (editorialIssues).
 */
const SENSITIVE_TOPICS: Array<[string, RegExp]> = [
  ["религия", /религ|ислам|мусульман|намаз|молитв|рамадан|ураза|хиджаб|никаб|паранджа|мечет|имам|церк|христиан|\bdin\b|diniy|namoz|ro['‘ʻ]?za|hijob|masjid|imom/iu],
  ["национальность и язык", /национальн|этни|межнац|таджик|казах|каракалпак|кыргыз|туркмен|корейц|русскоязычн|государственн\w* язык|millat|millatlar|qoraqalpoq|tojik|davlat tili/iu],
  ["власть и закон", /президент|правительств|депутат|выбор|милици|полици|прокурат|суд\b|судеб|коррупц|взятк|цензур|prezident|hukumat|saylov|militsiya|politsiya|sud\b|korrupsiya|pora/iu],
  ["здоровье", /болезн|рак\b|онколог|вакцин|прививк|лекарств|аборт|беременн|психическ|суицид|kasallik|emlash|dori|homilador/iu],
  ["семья и пол", /развод|насили|домашн\w* насил|гендер|лгбт|многожен|никох|ajrashish|zo['‘ʻ]?ravonlik|gender/iu],
];

export function sensitiveTopicHits(text: string): string[] {
  return SENSITIVE_TOPICS.filter(([, re]) => re.test(text)).map(([name]) => name);
}
