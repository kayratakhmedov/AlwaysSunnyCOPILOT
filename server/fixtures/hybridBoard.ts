// A hybrid beat sheet that passes every studio check (wedding on credit, RU).
import type { HybridBoard, HybridBeat } from "../hybridScript.js";

const motion = (subject: string) =>
  `Slow push-in toward ${subject}, soft parallax between foreground and background layers, warm light flickers gently across the surfaces, ` +
  `dust motes drift through the air, the camera settles at the end of the move with a calm steady hold while small details keep moving naturally.`;

type Row = [HybridBeat["shotMode"], HybridBeat["speaker"], HybridBeat["emotion"], string, string, string];
const ROWS: Row[] = [
  ["talking_closeup", "Madina", "surprised", "wedding hall", "the woman at a wedding hall table, waist-up, facing camera, holding a thick invitation card, garlands behind her", "Двести гостей, один вечер, а платить потом пять лет. Это свадьба или кредит?"],
  ["broll_motion", "Madina", "serious", "bank office", "a clerk's hands sliding a loan contract and Uzbek som banknotes across a counter in the foreground, a queue of people seen from behind in the middle ground, a modern Tashkent bank branch in the background", "В махалле всё чаще играют свадьбу в долг, и банк тут главный гость."],
  ["broll_motion", "Rustam", "serious", "courtyard", "long wedding tables with plov dishes in the foreground, guests seen far away in the middle ground, a Tashkent courtyard under string lights in the background", "Зал, плов, музыканты, машины для кортежа. Счёт растёт быстрее, чем список гостей."],
  ["talking_closeup", "Rustam", "skeptical", "courtyard", "the man in a doppi cap in the courtyard, chest-up, three-quarter view, arms folded", "Ну а родня как же? Не позовёшь тётю из Самарканда — обидятся же все."],
  ["broll_motion", "Madina", "explaining", "kitchen", "a woman's hands holding a calculator over a notebook of plain lines in the foreground, a teapot in the middle ground, a warm Tashkent kitchen in the background", "Давай посчитаем. Каждый миллион в долг на пять лет — это шестьдесят платежей подряд."],
  ["broll_motion", "Madina", "serious", "kitchen", "a man's hand turning a wall calendar page in the foreground, a kitchen doorway in the middle ground, an evening window in the background", "Пять лет подряд каждый месяц ты отдаёшь деньги за один вечер в зале."],
  ["broll_motion", "Rustam", "worried", "street", "a young couple seen from behind walking in the foreground, a car dealership window in the middle ground, a busy Tashkent street in the background", "А машина, учёба детей, своё жильё — всё откладывается на потом, на годы."],
  ["talking_closeup", "Madina", "displeased", "street", "the woman on an evening street, waist-up, facing camera, shopping bag in hand", "Свадьба проходит за один вечер. А долг остаётся с молодой семьёй надолго."],
  ["broll_motion", "Madina", "serious", "registry office", "a plain notice board in the foreground, a crowd far away in the middle ground, a bright registry office hall in the background", "Власти уже ограничили свадьбы двумястами гостями, чтобы семьи меньше тратили."],
  ["broll_motion", "Rustam", "serious", "registry office", "a hand lifting a stack of invitation cards from a desk in the foreground, a family seated in the middle ground, a living room with a carpet in the background", "Список гостей сокращают, а цена каждого места за столом всё равно растёт."],
  ["broll_motion", "Madina", "warm_smile", "courtyard", "a dastarkhan with bread and tea in the foreground, a small family dinner seen from a distance in the middle ground, a courtyard with warm lamps in the background", "Можно позвать только своих. Тех, кто правда рядом, и без кредита в банке."],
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
    badgeText: i === 0 ? "Свадьба в кредит" : location === "registry office" && speechRu.includes("двумястами") ? "Лимит: 200 гостей" : "",
    motionPromptEn: motion(visualPromptEn.split(",")[0]),
  })),
};
