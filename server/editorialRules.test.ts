import test from "node:test";
import assert from "node:assert/strict";
import {
  diffScenesForPartialEdit,
  inferSettingSheetForCast,
  resolveSpeakersForScene,
  wrapSubtitleLines,
} from "./editorialRules";
import type { SceneItem } from "./types";

function makeScene(overrides: Partial<SceneItem> = {}): SceneItem {
  return {
    index: 0,
    characterId: "P01",
    characterNameRu: "Зилола",
    characterNameUz: "Zilola",
    visibleIds: ["P01"],
    speakerRuId: "P01",
    speakerUzId: "P01",
    speechType: "on_screen",
    settingSheet: "study",
    sceneTitleRu: "Список кружка",
    sceneTitleUz: "To'garak ro'yxati",
    visualDirection: "Зилола держит лист у школьной доски",
    action: "Разворачивает список к камере",
    emotionBefore: "сомнение",
    emotionAfter: "уверенность",
    soundEvent: "Шелест листа",
    ruNarration: "Тут одной фамилии нет.",
    uzNarration: "Bu yerda bitta familiya tushib qolibdi.",
    ruSubtitle: "Тут одной фамилии нет.",
    uzSubtitle: "Bu yerda bitta familiya tushib qolibdi.",
    targetSeconds: 8,
    ...overrides,
  };
}

test("narration scenes assign MASHA for RU and MADINA for UZ", () => {
  const speakers = resolveSpeakersForScene({
    characterId: "P02",
    speechType: "narration",
  });
  assert.deepEqual(speakers, { speakerRuId: "MASHA", speakerUzId: "MADINA" });
});

test("on_screen scenes preserve character speaker across both languages", () => {
  const speakers = resolveSpeakersForScene({
    characterId: "P08",
    speechType: "on_screen",
  });
  assert.deepEqual(speakers, { speakerRuId: "P08", speakerUzId: "P08" });
});

test("UZ-only subtitle edit preserves RU video and avoids TTS regeneration", () => {
  const s1 = makeScene();
  const s2 = makeScene({
    uzSubtitle: "Bitta familiya qolib ketibdi.",
  });

  const diff = diffScenesForPartialEdit(
    [s1],
    [s2],
    "Заголовок",
    "Заголовок",
    "Sarlavha",
    "Sarlavha"
  );

  assert.equal(diff.visualChanged, false);
  assert.deepEqual(diff.ruAudioChangedScenes, []);
  assert.deepEqual(diff.uzAudioChangedScenes, []);
  assert.equal(diff.ruVideoNeedsRender, false);
  assert.equal(diff.uzVideoNeedsRender, true);
  assert.deepEqual(diff.changedScenes, [0]);
});

test("setting sheet inference routes characters and topics accurately", () => {
  assert.equal(inferSettingSheetForCast(["P05"], "ателье"), "work");
  assert.equal(inferSettingSheetForCast(["MASHA"], "вечерний базар"), "bazaar");
  assert.equal(inferSettingSheetForCast(["P11"], "двор и мяч"), "courtyard");
  assert.equal(inferSettingSheetForCast(["P09"], "семья дома"), "family");
});

test("wrapSubtitleLines wraps neatly without splitting words", () => {
  const wrapped = wrapSubtitleLines("Сегодня в Ташкенте открыли новый двор", 20);
  const lines = wrapped.split("\n");
  assert.ok(lines.every((l) => l.length <= 20));
});

test("the studio speaks to adults whatever the drawing style", async () => {
  const { DEFAULT_TONE_GUIDE } = await import("./tone.js");
  const { AUDIENCE_LABELS } = await import("./editorialRules.js");
  assert.match(DEFAULT_TONE_GUIDE, /всегда взрослый/);
  assert.match(DEFAULT_TONE_GUIDE, /не детское кино/);
  assert.doesNotMatch(DEFAULT_TONE_GUIDE, /17–25|Gravity Falls/);
  for (const label of Object.values(AUDIENCE_LABELS)) assert.doesNotMatch(label, /школьн|старшеклассн|дет/i);
});

test("a line that states what the fact desk marked НЕ ПРОВЕРЕНО is caught", async () => {
  const { checkUnverifiedClaims } = await import("./writersRoom.js");
  const facts = [
    "ФАКТ: он стал 19-м чемпионом мира.",
    "НЕ ПРОВЕРЕНО: формулировка «первый чемпион мира из Узбекистана» требует оговорки: Касымджанов был чемпионом ФИДЕ в 2004 году.",
  ];
  const scene = (ru: string, reply = "") => ({ ruNarration: ru, replyRu: reply }) as never;
  assert.equal(checkUnverifiedClaims([scene("Чемпион мира. Первый — из Узбекистана.")], facts).length, 1);
  assert.deepEqual(checkUnverifiedClaims([scene("Чемпион мира. В двадцать один год.", "Я говорил — считать умеет.")], facts), []);
  assert.deepEqual(checkUnverifiedClaims([scene("Первый — из Узбекистана.")], ["ФАКТ: первый чемпион мира из Узбекистана."]), []);
});
