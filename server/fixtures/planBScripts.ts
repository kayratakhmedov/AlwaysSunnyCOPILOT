/**
 * Two more «План Б» scripts for the second QA audit (2026-12-13): different
 * topics, heroes, joke structure and endings from the wedding fixture, so the
 * tests can check that the studio's gates pass live varied scripts and catch
 * the same phrases repeated across episodes.
 *
 * The ФАКТ lines here are TEST EXAMPLES, not verified facts: never publish them.
 */
import { planBBoard, type PlanBExtras, type PlanBRow } from "./planBBoard.js";

export interface FixtureScript { topic: string; fact: string; ids: [string, string]; rows: PlanBRow[]; conflictRu: string; payoffRu: string; extras: PlanBExtras }

export const SCRIPT_RENT: FixtureScript = {
  topic: "Снимать квартиру — деньги на ветер",
  fact: "ФАКТ: Пример для тестов: банк просит первый взнос по ипотеке 25% цены квартиры.",
  ids: ["P05", "P10"],
  extras: { subjectEn: "apartment keys", ambience: "street",
    titlesRu: ["Когда ипотека съедает зарплату", "Ловушка своих стен", "Снимать или брать в долг"],
    titlesUz: ["Ipoteka maoshni yeb qo‘yganda", "O‘z devorlari tuzog‘i", "Ijara yoki qarz"] },
  conflictRu: "Снимать квартиру кажется деньгами на ветер, а ипотека без взноса держит семью у банка двадцать лет.",
  payoffRu: "Снимать — не стыд, а пауза, пока мечта не покупается в долг на полжизни.",
  rows: [
    ["hook", 1, "hold", 3, "Снимать квартиру — деньги на ветер.", "Ijara — pulni shamolga sovurish."],
    ["hook", 2, "hold", 3, "А взнос где взять?", "Badalni qayerdan olasan?"],
    ["stake", 2, "wide_detail", 5, "Ставка тут — свобода: переехать за работой или двадцать лет сидеть с банком.", "Bu yerda gap erkinlikda: ish ortidan ko‘chish yoki yigirma yil bank bilan qolish."],
    ["stake", 1, "hold", 3, "Зато потом стены свои, никто не выгонит.", "Keyin devorlar o‘zingniki, hech kim haydamaydi."],
    ["stake", 2, "detail_wide", 5, "Пока ты платишь банку, хозяин съёмной хотя бы чинит тебе кран.", "Sen bankka to‘layotganda, ijara egasi hech bo‘lmasa jo‘mrakni tuzatib beradi."],
    ["fact", 2, "detail_wide", 5, "Банк просит четверть цены сразу, а в Ташкенте это годы накоплений.", "Bank narxning chorak qismini darhol so‘raydi, Toshkentda bu yillab jamg‘arma.", { fact: 1, figure: "25%" }],
    ["fact", 1, "hold", 3, "Ну так копим, и родители помогут.", "Yig‘amiz-da, ota-onam ham yordam beradi."],
    ["math", 2, "wide_detail", 6, "Прикинь: аренда пять миллионов в месяц, а платёж по кредиту почти восемь.", "Chamala: ijara oyiga besh million, kredit to‘lovi esa qariyb sakkiz million.", { sfx: "ceramic_set_down" }],
    ["math", 1, "reaction", 4, "Восемь? Это же почти вся зарплата.", "Sakkiz? Bu deyarli butun maosh-ku."],
    ["math", 2, "detail_wide", 5, "Разницу в три миллиона откладывай, и через пять лет взнос твой.", "Uch million farqni chetga qo‘y, besh yilda boshlang‘ich to‘lov seniki."],
    ["math", 1, "reaction", 4, "А если цены за пять лет улетят?", "Besh yilda narxlar osmonga chiqib ketsa-chi?"],
    ["conclusion", 1, "hold", 3, "Так что, всю жизнь по чужим углам?", "Nima, butun umr begona burchaklardami?"],
    ["conclusion", 2, "detail_wide", 5, "Снимать — не стыд, а пауза. Плохо, когда мечту берут в долг на полжизни.", "Ijara — uyat emas, tanaffus. Yomoni, orzuni yarim umrlik qarzga olish.", { pauseBefore: true }],
    ["fork", 2, "reaction", 4, "Вы бы взяли ипотеку на двадцать лет?", "Siz yigirma yillik ipotekaga rozi bo‘larmidingiz?"],
  ],
};

export const SCRIPT_TUTOR: FixtureScript = {
  topic: "Без репетитора в вуз не поступить",
  fact: "ФАКТ: Пример для тестов: в вузы подали около миллиона заявлений, а мест было около 300 тысяч.",
  ids: ["P02", "P07"],
  extras: { subjectEn: "exam answer sheet", ambience: "office",
    titlesRu: ["Когда репетитор дороже машины", "Ловушка платного спокойствия", "Поступить без репетитора"],
    titlesUz: ["Repetitor mashinadan qimmat bo‘lganda", "Pullik xotirjamlik tuzog‘i", "Repetitorsiz kirish"] },
  conflictRu: "Без репетитора поступление кажется невозможным, а год занятий стоит как машина и ничего не гарантирует.",
  payoffRu: "Репетитор помогает, но бежать к тесту придётся самому, а платим мы за спокойствие.",
  rows: [
    ["hook", 1, "hold", 3, "Без репетитора в вуз не поступить.", "Repetitorsiz oliygohga kirib bo‘lmaydi."],
    ["hook", 2, "hold", 3, "А тест сдаёт репетитор?", "Testni repetitor topshiradimi?"],
    ["stake", 2, "wide_detail", 4, "Год занятий стоит как подержанная машина, а гарантии никто не даёт.", "Bir yillik dars eski mashinadek turadi, kafolatni esa hech kim bermaydi."],
    ["stake", 1, "hold", 3, "Зато ребёнок под присмотром, не во дворе.", "Har holda bola nazoratda, ko‘chada emas."],
    ["stake", 2, "detail_wide", 5, "Под присмотром он учится слушать, а на экзамене слушать некого.", "Nazoratda u tinglashni o‘rganadi, imtihonda esa tinglaydigan odam yo‘q."],
    ["fact", 2, "detail_wide", 5, "Заявлений подали около миллиона, а мест — меньше трети от этого.", "Arizalar qariyb million, joylar esa uchdan biridan ham kam.", { fact: 1, figure: "300" }],
    ["fact", 1, "hold", 3, "Тем более! Конкурс же, без помощи никак.", "Shunisi-da! Tanlov bor, yordamsiz bo‘lmaydi."],
    ["math", 2, "wide_detail", 5, "Смотри: два часа с репетитором в день и ноль часов самому — слабая ставка.", "Qara: kuniga ikki soat repetitor bilan, o‘zing esa nol soat — zaif garov.", { sfx: "page_turn" }],
    ["math", 1, "reaction", 4, "А сам он что, учебник откроет?", "O‘zi darslik ochadimi, nima?"],
    ["math", 2, "detail_wide", 5, "Откроет, если час в день решать прошлые тесты. Бесплатно, на телефоне.", "Ochadi, agar kuniga bir soat o‘tgan testlarni yechsa. Bepul, telefonda."],
    ["math", 1, "reaction", 4, "Час в день за целый год?", "Butun yil kuniga bir soatmi?"],
    ["conclusion", 1, "hold", 3, "Так что, совсем без репетитора?", "Nima, umuman repetitorsizmi?"],
    ["conclusion", 2, "detail_wide", 5, "Репетитор — костыль, а не ноги. Платим за спокойствие, а бежим сами.", "Repetitor — tayoq, oyoq emas. Xotirjamlikka to‘laymiz, yugurish esa o‘zimizga.", { pauseBefore: true }],
    ["fork", 2, "reaction", 4, "Отдали бы эти деньги репетитору или ребёнку?", "Bu pulni repetitorga berardingizmi yoki bolaga?"],
  ],
};

export function fixtureBoard(s: FixtureScript) {
  return { ...planBBoard(s.rows, s.ids, s.extras), titleRu: s.topic, titleUz: s.topic, conflictRu: s.conflictRu, payoffRu: s.payoffRu };
}
