// A hybrid beat sheet that passes every studio check (wedding on credit, RU).
import type { HybridBoard, HybridBeat } from "../hybridScript.js";

const motion = (subject: string) =>
  `Slow push-in toward ${subject}, soft parallax between foreground and background layers, warm light flickers gently across the surfaces, ` +
  `dust motes drift through the air, the camera settles at the end of the move with a calm steady hold while small details keep moving naturally.`;

type Row = [HybridBeat["shotMode"], HybridBeat["speaker"], HybridBeat["emotion"], string, string, string];
const ROWS: Row[] = [
  ["talking_closeup", "Madina", "surprised", "wedding hall", "the woman at a wedding hall table, waist-up, facing camera, holding a thick invitation card, garlands behind her", "Двести гостей, один вечер, а платить потом пять лет. Это свадьба или кредит?"],
  ["broll_motion", "Madina", "serious", "bank office", "a modern Tashkent bank branch counter with a loan contract, Uzbek som banknotes and a stamp, a queue of people seen from behind", "В махалле всё чаще играют свадьбу в долг, и банк тут главный гость."],
  ["broll_motion", "Rustam", "serious", "courtyard", "a courtyard with long wedding tables under string lights, guests seen far away", "Зал, плов, музыканты, машины для кортежа. Счёт растёт быстрее, чем список гостей."],
  ["talking_closeup", "Rustam", "skeptical", "courtyard", "the man in a doppi cap in the courtyard, chest-up, three-quarter view, arms folded", "Ну а родня как же? Не позовёшь тётю из Самарканда — обидятся же все."],
  ["broll_motion", "Madina", "explaining", "kitchen", "a kitchen table with a notebook of handwritten sums and a calculator", "Давай посчитаем. Каждый миллион в долг на пять лет — это шестьдесят платежей подряд."],
  ["broll_motion", "Madina", "serious", "kitchen", "a wall calendar with months crossed out in red marker", "Пять лет подряд каждый месяц ты отдаёшь деньги за один вечер в зале."],
  ["broll_motion", "Rustam", "worried", "street", "a young couple seen from behind walking past a car dealership window", "А машина, учёба детей, своё жильё — всё откладывается на потом, на годы."],
  ["talking_closeup", "Madina", "displeased", "street", "the woman on an evening street, waist-up, facing camera, shopping bag in hand", "Свадьба проходит за один вечер. А долг остаётся с молодой семьёй надолго."],
  ["broll_motion", "Madina", "serious", "registry office", "a registry office hall with a sign about a two hundred guest limit, a crowd far away", "Власти уже ограничили свадьбы двумястами гостями, чтобы семьи меньше тратили."],
  ["broll_motion", "Rustam", "serious", "registry office", "a stack of invitation cards on a desk, a hand crossing names off a list", "Список гостей сокращают, а цена каждого места за столом всё равно растёт."],
  ["broll_motion", "Madina", "warm_smile", "courtyard", "a small family dinner in a courtyard, people seen from a distance, warm lamps", "Можно позвать только своих. Тех, кто правда рядом, и без кредита в банке."],
  ["talking_closeup", "Rustam", "warm_smile", "courtyard", "the man in a doppi cap at the family table, waist-up, facing camera, smiling", "Уважение — это люди за столом, Мадина, а не долг на целых пять лет."],
];

/** Sounds the viewer «sees»: a stamp at the bank, the calculator in the kitchen, one swish at the turn. */
const SOUND: Record<number, Pick<HybridBeat, "sfx" | "ambience">> = {
  1: { sfx: ["stamp_paper"], ambience: "hall" },
  4: { sfx: ["calculator_clicks"] },
  5: { sfx: ["clock_ticking"] },
  8: { sfx: ["whoosh", "stamp_paper"], ambience: "hall" },
  10: { sfx: ["piala_clink"] },
};

export const HYBRID_BOARD: HybridBoard = {
  titleRu: "Свадьба в долг",
  narrativeMode: "debate",
  hookSummary: "Свадьба на двести гостей, которую семья выплачивает пять лет.",
  oneLinePremise: "Пышная свадьба в кредит съедает пять лет бюджета семьи.",
  locationsList: ["wedding hall", "bank office", "courtyard", "kitchen", "street", "registry office"],
  scenes: ROWS.map(([shotMode, speaker, emotion, location, visualPromptEn, speechRu], i) => ({
    shotMode, speaker, emotion, location, visualPromptEn, speechRu, ...SOUND[i],
    badgeText: location === "registry office" && speechRu.includes("двумястами") ? "Лимит: 200 гостей" : "",
    motionPromptEn: motion(visualPromptEn.split(",")[0]),
  })),
};
