/**
 * A valid «План Б» board as the writer answers it: two heroes from the pool,
 * six parts in order, about 48 s of speech. Used by the tests and by the
 * simulator (tools/simulate_episode.mts --illustrated).
 */
export const PLAN_B_FACT = "ФАКТ: С 2019 года в Узбекистане число гостей на свадьбе ограничено 200 человек.";
export type PlanBRow = [beat: string, speaker: 1 | 2, cut: string, seconds: number, ru: string, uz: string, extra?: object];
export const PLAN_B_ROWS: PlanBRow[] = [
  ["hook", 1, "hold", 3, "Свадьба без тысячи гостей — позор семье.", "Ming mehmonsiz to‘y — oilaga uyat."],
  ["hook", 2, "hold", 3, "Позор — это долг, который платят пять лет?", "Uyat — besh yil to‘lanadigan qarzmi?"],
  ["stake", 2, "wide_detail", 5, "На кону не вечер, а годы: зарплата уходит банку, а не детям.", "Gap bir kechada emas: maosh bankka ketadi, bolalarga emas."],
  ["stake", 1, "hold", 3, "Ну люди же скажут, что мы пожалели денег.", "Odamlar nima deydi, pulga achinishdi deydi-ku."],
  ["stake", 2, "detail_wide", 5, "Сын хочет учиться в Ташкенте, а деньги на контракт ушли на зал.", "O‘g‘il Toshkentda o‘qimoqchi, kontrakt puli esa zalga ketdi."],
  ["fact", 2, "detail_wide", 5, "С девятнадцатого года гостей можно звать не больше двухсот.", "Ikki yuzdan ortiq mehmon chaqirib bo‘lmaydi, qonun shunaqa.", { fact: 1, figure: "200" }],
  ["fact", 1, "hold", 3, "Так это закон, а родня всё равно обидится.", "Qonun-ku, lekin qarindoshlar baribir xafa bo‘ladi."],
  ["math", 2, "wide_detail", 6, "Считаем: тысяча гостей на плов и зал — как машина в кредит на пять лет.", "Hisoblaymiz: ming kishiga osh va zal — besh yillik kreditdagi mashina.", { sfx: "ceramic_set_down", signRu: "Кредитный договор", signUz: "Kredit shartnomasi" }],
  ["math", 1, "reaction", 4, "Пять лет? Я думал, отдадим за год.", "Besh yil? Men bir yilda uzamiz debman."],
  ["math", 2, "detail_wide", 5, "Двести гостей — это год без долга и отпуск всей семьёй.", "Ikki yuz mehmon — qarzsiz bir yil va butun oila bilan dam olish."],
  ["math", 1, "reaction", 4, "А если гостей меньше, что скажут соседи?", "Mehmon kam bo‘lsa, qo‘shnilar nima deydi?"],
  ["conclusion", 1, "hold", 3, "Ладно. А суть тогда в стульях?", "Mayli. Unda mohiyat stullardami?"],
  ["conclusion", 2, "detail_wide", 5, "Суть — люди за столом. Долг на пять лет — уже не обычай, а оболочка.", "Mohiyat — dasturxon atrofidagi odamlar. Besh yillik qarz esa odat emas, qobiq.", { pauseBefore: true }],
  ["fork", 2, "reaction", 4, "А вы бы пошли на свадьбу без плова?", "Siz oshsiz to‘yga borarmidingiz?"],
];

/** The opening alternates three compositions; the cycle never repeats one twice in a row. */
const FRAMING_CYCLE = ["close", "over_shoulder", "wide"] as const;

export interface PlanBExtras { subjectEn: string; titlesRu: string[]; titlesUz: string[]; ambience: string }
export const PLAN_B_EXTRAS: PlanBExtras = {
  subjectEn: "wedding invitation card",
  titlesRu: ["Когда свадьба стоит пять лет зарплаты", "Ловушка тысячи гостей", "Свадьба в долг: кому это нужно"],
  titlesUz: ["To‘y besh yillik maosh turganda", "Ming mehmon tuzog‘i", "Qarzga to‘y: bu kimga kerak"],
  ambience: "home",
};

export function planBBoard(rows: PlanBRow[] = PLAN_B_ROWS, ids: [string, string] = ["P08", "P03"], extras: PlanBExtras = PLAN_B_EXTRAS) {
  return {
    subjectEn: extras.subjectEn, titlesRu: extras.titlesRu, titlesUz: extras.titlesUz,
    titleRu: "Свадьба в долг", titleUz: "Qarzga to‘y",
    conflictRu: "Свадьба на тысячу гостей кажется долгом чести, а оборачивается долгом банку на пять лет.",
    payoffRu: "Суть обычая — люди, а не число стульев, и каждый решает, что для него оболочка.",
    stereotypeId: ids[0], counterId: ids[1],
    panels: rows.map(([beat, speaker, cut, seconds, ru, uz, extra], i) => ({ beat, speaker, cut, seconds, ru, uz,
      imageEn: i ? `illustration ${i}` : `${extras.subjectEn} on the table, illustration 0`,
      framing: FRAMING_CYCLE[i % 3], ambience: extras.ambience, stagingRu: `образ ${i}`,
      detailEn: cut === "wide_detail" || cut === "detail_wide" ? `macro close-up ${i}` : "", emotion: "talking", focusX: 0.4, focusY: 0.4, sfx: "", fact: 0, figure: "", loop: false, pauseBefore: false, signRu: "", signUz: "", ...extra })),
  };
}
