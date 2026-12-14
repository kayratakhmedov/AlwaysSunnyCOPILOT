import { test } from "node:test";
import assert from "node:assert/strict";
import { geminiWatchEnabled, parseWatch, plannedShots, watchPrompt, watchWarnings } from "./geminiWatch.js";
import type { SceneItem } from "./types.js";

const scene = (over: Partial<SceneItem>): SceneItem =>
  ({ characterId: "ZAFAR", characterNameRu: "Зафар", ruNarration: "Привет", uzNarration: "Salom", sfxTags: [], ...over }) as SceneItem;

test("shot list follows the edit timeline", () => {
  const shots = plannedShots([scene({}), scene({ characterNameRu: "Лола", replyRu: "Да", replyCharacterId: "ZAFAR", sfxCues: [{ tag: "door", atSec: 1 }] })], [4.5, 6], "ru");
  assert.deepEqual(shots.map((s) => [s.fromSec, s.toSec]), [[0, 4.5], [4.5, 10.5]]);
  assert.equal(shots[1].reply, "Да");
  assert.deepEqual(shots[1].sounds, ["door"]);
  const p = watchPrompt(shots, "ru");
  assert.ok(p.includes("4.5–10.5 s · Лола") && p.includes("JSON"));
});

test("watch answer is parsed defensively and majors come first", () => {
  const r = parseWatch('```json\n{"problems":[{"shot":2,"atSec":7,"kind":"lips","severity":"minor","note":"губы отстают"},{"shot":1,"atSec":1,"kind":"weird","severity":"major","note":"лицо плывёт"},{"kind":"sound"}],"overall":"смотрится"}\n```');
  assert.equal(r.problems.length, 2);
  assert.equal(r.problems[1].kind, "other");
  const w = watchWarnings("ru", r);
  assert.ok(w[0].includes("серьёзно") && w[0].includes("план 1"));
  assert.ok(w[1].includes("губы"));
});

test("watch is off by default (owner, 2026-12-14), on only with STUDIO_GEMINI_WATCH=on and a key", () => {
  const saved = { k: process.env.GEMINI_API_KEY, w: process.env.STUDIO_GEMINI_WATCH };
  try {
    process.env.GEMINI_API_KEY = "x";
    delete process.env.STUDIO_GEMINI_WATCH;
    assert.equal(geminiWatchEnabled(), false);
    process.env.STUDIO_GEMINI_WATCH = "on";
    assert.equal(geminiWatchEnabled(), true);
    delete process.env.GEMINI_API_KEY;
    assert.equal(geminiWatchEnabled(), false);
  } finally {
    if (saved.k === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = saved.k;
    if (saved.w === undefined) delete process.env.STUDIO_GEMINI_WATCH; else process.env.STUDIO_GEMINI_WATCH = saved.w;
  }
});
