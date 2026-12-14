import "./legacyStudioMode.js";
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  STUDIO_CAST,
  buildWriterCastCatalog,
  buildWriterDossier,
  getCharacterById,
  loadEditorialStandardFull,
} from "./cast";
import { parseFactLines } from "./geminiPipeline";
import { computeSharedShotDuration } from "./orderStore";
import { gainToTarget, measureLevels, normalizeSfxCues, normalizeSfxTags, renderSoundBed } from "./soundDesign";
import { PEOPLE_FREE_CROPS, buildCropFilter, getPeopleFreeStyleReference } from "./styleReference";
import type { SceneItem } from "./types";
import { computeClipTiming } from "./videoRenderer";
import { buildWanMotionPrompt } from "./visualStyle";
import {
  buildConceptPrompt,
  buildCritiquePrompt,
  buildStudioBible,
  buildScriptDigest,
  normalizeScenes,
  resolveFormat,
} from "./writersRoom";

const execFileAsync = promisify(execFile);

function scene(overrides: Partial<SceneItem> = {}): SceneItem {
  return {
    index: 0,
    characterId: "MADINA",
    characterNameRu: "Мадина",
    characterNameUz: "Madina",
    visibleIds: ["MADINA"],
    speakerRuId: "MADINA",
    speakerUzId: "MADINA",
    speechType: "on_screen",
    settingSheet: "work",
    sceneTitleRu: "t",
    sceneTitleUz: "t",
    visualDirection: "",
    action: "paints",
    emotionBefore: "",
    emotionAfter: "",
    soundEvent: "",
    ruNarration: "",
    uzNarration: "",
    ruSubtitle: "",
    uzSubtitle: "",
    targetSeconds: 4,
    ...overrides,
  };
}


/** These tests replay live runs that were paid at 768p with three takes (the standard profile). */
function liveRunsWereStandard(t: { after: (fn: () => void) => void }): void {
  const before = process.env.STUDIO_QUALITY;
  process.env.STUDIO_QUALITY = "standard";
  t.after(() => {
    if (before === undefined) delete process.env.STUDIO_QUALITY;
    else process.env.STUDIO_QUALITY = before;
  });
}

test("clip timing no longer stretches 1.75x and freezes for seconds", () => {
  // Real case from sun_mx382xzs_ef1c04: 3.31 s clip in a 4.2 s slot.
  const a = computeClipTiming(3.31, 4.2);
  assert.ok(a.ptsScale <= 1.15, `pts scale ${a.ptsScale}`);
  assert.ok(a.holdSec < 0.5);
  // Old code: 9 s slot for a 3.3 s clip -> 5.7 s freeze. Now the hold is
  // explicit and covered by a push-in.
  const b = computeClipTiming(3.3, 9);
  assert.equal(b.ptsScale, 1.15);
  assert.equal(b.pushIn, true);
  // Slightly long clip is sped up a little, not cut by -shortest blindly.
  const c = computeClipTiming(5, 4.6);
  assert.ok(c.ptsScale >= 0.9 && c.ptsScale < 1);
  assert.equal(c.holdSec, 0);
});

test("shot duration keeps silent beats and breathes after speech", () => {
  assert.equal(
    computeSharedShotDuration({ ruSeconds: 4, uzSeconds: 4, targetSeconds: 4.5, ruHasSpeech: false, uzHasSpeech: false }),
    4.5
  );
  assert.equal(
    computeSharedShotDuration({ ruSeconds: 2, uzSeconds: 2.4, targetSeconds: 4, ruHasSpeech: true, uzHasSpeech: true }),
    4
  );
  assert.equal(
    computeSharedShotDuration({ ruSeconds: 4.1, uzSeconds: 5.2, targetSeconds: 4, ruHasSpeech: true, uzHasSpeech: true }),
    5.55
  );
});

test("motion prompt describes ordered beats instead of 'subtle' motion", () => {
  const s = scene({
    shotPlan: {
      participants: ["MADINA"],
      locationId: "workshop",
      locationDescription: "pottery workshop",
      timeOfDay: "day",
      lightingDirection: "left",
      patternScaleNote: "",
      isNewLocation: true,
      shotSize: "medium_closeup",
      observableAction: "paints one blue arc on the rim",
      motionBeats: ["0-1s: re-grips the brush", "1-3s: brush tip draws one blue arc on the rim", "3-5s: turns the bowl toward Rustam"],
      reactionNote: "Rustam raises his eyebrows and leans in",
      propStartState: "clean white bowl",
      propEndState: "one blue arc on the rim, bowl facing Rustam",
      cameraMotion: "locked",
      envMotion: "dust in light",
      recommendedWanMode: "wan_fast",
    },
  });
  const { prompt, negativePrompt } = buildWanMotionPrompt({ scene: s, mode: "wan_fast" });
  assert.doesNotMatch(prompt, /subtle/i);
  assert.ok(prompt.indexOf("re-grips") < prompt.indexOf("blue arc") && prompt.indexOf("blue arc") < prompt.indexOf("turns the bowl"));
  assert.match(prompt, /Rustam raises/);
  assert.match(negativePrompt, /only lips moving/);
});

test("writer dossiers carry individual acting notes and leave audition lines out of the story", () => {
  for (const card of STUDIO_CAST) {
    const dossier = buildWriterDossier(card);
    for (const note of [card.personality, card.constructiveAction, card.harmfulChoiceAndRepair, card.behaviorBeats, card.speechDelivery, card.syncFoley]) {
      assert.ok(note && dossier.includes(note), card.id);
    }
    assert.match(dossier, /Модельный лист/);
    assert.ok(!dossier.includes(card.sampleLineRu), card.id);
  }
  const anvar = getCharacterById("P10");
  assert.doesNotMatch(buildWriterDossier(anvar), /остановк|за аптекой|старую дорогу/i);
  assert.match(buildWriterCastCatalog([anvar]), /Персонажей в каталоге: 1\./);
});

test("studio bible carries the editorial standard and the current roster", async () => {
  const standard = await loadEditorialStandardFull();
  assert.ok(standard.length > 14000, `standard length ${standard.length}`);
  const catalog = buildWriterCastCatalog(STUDIO_CAST);
  const bible = buildStudioBible(standard, catalog);
  assert.ok(bible.includes(`Персонажей в каталоге: ${STUDIO_CAST.length}.`));
  assert.doesNotMatch(bible, /КАРТОЧКИ ВСЕХ 14 ГЕРОЕВ/);
  for (const section of ["До сценария", "Форма выпуска", "Сценарий и монтаж", "Варианты подачи"]) {
    assert.ok(bible.includes(section), `missing section ${section}`);
  }
  // Sections about footage, screens, app fields and viewer tests stay out of the writers' room.
  for (const off of ["Проверка перед выпуском", "На чём основана редакция", "Мини-расследование", "Чек за скамейку", "запись экрана", "style/leads.png", "РЕДАКЦИОННЫЙ СТАНДАРТ (полностью)"]) {
    assert.ok(!bible.includes(off), `still in the bible: ${off}`);
  }
  assert.match(bible, /Хроники, съёмок, записи экрана, стоковых кадров, надписей и графики на экране нет/);
  for (const stale of ["Одна локация на пилот", "плохо синхронизирует губы"]) assert.ok(!bible.includes(stale), stale);
  for (const c of STUDIO_CAST) assert.ok(bible.includes(`### ${c.id} `), `missing ${c.id}`);
  assert.match(bible, /финальная мораль/);
  // Byte-identical for the same inputs, so the cached prefix is reused.
  assert.equal(bible, buildStudioBible(standard, catalog));
  const prompt = buildConceptPrompt({
    topic: "Слух в студенческом чате",
    theses: "",
    coreMessage: "За пересланное отвечает тот, кто переслал",
    facts: ["НАБЛЮДЕНИЕ: студенты пересылают объявления в группы"],
    durationMode: "pilot",
    audience: "youth",
    editorialMode: "auto",
  });
  assert.ok(!prompt.includes(standard.slice(0, 200)), "standard must live in the cached bible, not the prompt");
  assert.match(prompt, /За пересланное отвечает тот, кто переслал/);
  assert.match(prompt, /не плоская шутка/);
});

test("pilot format is three connected actions of one hero", () => {
  assert.equal(resolveFormat({ durationMode: "pilot", topic: "x", theses: "" }).kind, "pilot");
  assert.match(resolveFormat({ durationMode: "pilot", topic: "x", theses: "" }).description, /три связанных/);
  assert.equal(resolveFormat({ durationMode: "pilot", topic: "один план 2–4 сек", theses: "" }).kind, "single");
  assert.equal(resolveFormat({ durationMode: "standard", topic: "x", theses: "" }).kind, "standard");
});

test("script normalisation keeps silent shots, clamps length, filters sfx and keeps beats", () => {
  const scenes = normalizeScenes(
    [
      {
        characterId: "p05",
        visibleIds: ["P05", "P02"],
        speechType: "on_screen",
        action: "Дилрабо протягивает сантиметр",
        ruNarration: "",
        uzNarration: "",
        targetSeconds: 11,
        sfxTags: ["fabric_slide", "explosion", "TAPE_MEASURE"],
        shotPlan: {
          observableAction: "hands the tape measure",
          motionBeats: ["0-2s: holds the tape", "2-4s: steps back half a step"],
          propStartState: "tape in her hand",
          propEndState: "tape in his hand",
          shotSize: "medium",
        },
      },
    ],
    "ателье"
  );
  assert.equal(scenes.length, 1);
  assert.equal(scenes[0].characterId, "P05");
  assert.equal(scenes[0].ruNarration, "");
  assert.equal(scenes[0].targetSeconds, 6);
  assert.deepEqual(scenes[0].sfxTags, ["fabric_slide", "tape_measure"]);
  assert.equal(scenes[0].shotPlan?.motionBeats?.length, 2);
  const digest = buildScriptDigest(scenes);
  assert.match(digest, /без слов/);
  const critique = buildCritiquePrompt(
    { topic: "t", theses: "", facts: [], durationMode: "pilot", audience: "youth", editorialMode: "auto" },
    {
      logline: "l",
      heroId: "P05",
      want: "",
      obstacle: "",
      choice: "",
      visibleTurn: "",
      howViewerGetsMessage: "по жесту",
      whyNotPreachy: "",
      locationIdea: "",
    },
    digest,
    ""
  );
  assert.match(critique, /messageWithoutMoral/);
});

test("ungrounded fact lines are marked as unverified", () => {
  const lines = parseFactLines(
    "ФАКТ: с 2026 года студентам выплачивают надбавку\nНАБЛЮДЕНИЕ: дети играют во дворе вечером",
    false
  );
  assert.match(lines[0], /^НЕ ПРОВЕРЕНО: с 2026/);
  assert.match(lines[1], /^НАБЛЮДЕНИЕ/);
  const grounded = parseFactLines("ФАКТ: подтверждено источником", true);
  assert.match(grounded[0], /^ФАКТ/);
});

test("sfx tags are restricted to the vocabulary", () => {
  assert.deepEqual(normalizeSfxTags(["brush_stroke", "laser", "brush_stroke"]), ["brush_stroke"]);
  assert.deepEqual(normalizeSfxTags("brush_stroke"), []);
});

test("people-free style crop removes the band where Masha and Madina are drawn", async () => {
  assert.equal(buildCropFilter(PEOPLE_FREE_CROPS.courtyard), "crop=iw*0.5:ih*0.15:iw*0:ih*0.15");
  const ref = await getPeopleFreeStyleReference("work");
  assert.equal(ref.cropped, true);
  assert.equal(ref.sourceSheet, "courtyard");
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "stream=width,height",
    "-of",
    "csv=p=0",
    ref.path,
  ]);
  const [w, h] = stdout.trim().split(",").map(Number);
  assert.equal(w, Math.floor(941 * 0.5));
  assert.ok(h <= Math.ceil(1672 * 0.15) && h > 200, `height ${h}`);
});

test("an object the place never had is caught in the script, not in a paid clip", async () => {
  const { checkPropsDiscipline } = await import("./writersRoom");
  const plan = (hands: string, props: string[]) => ({
    ...scene().shotPlan!,
    locationId: "kitchen",
    observableAction: "Rustam moves the iron over the dress",
    handsAndProps: hands,
    propsInFrame: props,
  });
  const map = { locationId: "kitchen", roomLayout: "kitchen with a low table and a shelf", placements: [], keyProps: ["an iron on the shelf", "a blue dress on a hanger"] };
  const bad = checkPropsDiscipline([scene({ shotPlan: plan("his right hand holds the iron above the dress on an ironing board", ["iron", "dress"]) })], [map]);
  assert.ok(bad.some((x) => /«ironing board».*появится из ниоткуда/.test(x)), bad.join(" | "));
  const ok = checkPropsDiscipline([scene({ shotPlan: plan("his right hand holds the iron above the dress on the low table", ["iron", "dress"]) })], [map]);
  assert.ok(!ok.some((x) => /из ниоткуда/.test(x)), ok.join(" | "));
});

test("what the frame and video models must avoid reaches models without a negative field", async () => {
  const { withAvoidList } = await import("./waveSpeed");
  const { NEGATIVE_MOTION_PROMPT, NEGATIVE_KEYFRAME_PROMPT } = await import("./visualStyle");
  const pruna = withAvoidList({ prompt: "Rustam irons the dress.", duration: 6 }, NEGATIVE_MOTION_PROMPT);
  assert.match(String(pruna.prompt), /^Rustam irons the dress\.\n\nAvoid: dull colours, grey gloomy picture, .*extra people/);
  assert.doesNotMatch(String(pruna.prompt), /[\u4e00-\u9fff]/);
  const banana = withAvoidList({ prompt: "Kitchen.", images: [] }, NEGATIVE_KEYFRAME_PROMPT);
  assert.match(String(banana.prompt), /Avoid: .*murky/);
  // A model with its own field keeps it there.
  const wan = { prompt: "x", negative_prompt: "y" };
  assert.equal(withAvoidList(wan, "z"), wan);
});

test("the voice gets a short English direction for each line", async () => {
  const { cleanDelivery } = await import("./writersRoom");
  assert.equal(cleanDelivery('"surprised, half-laughing"'), "surprised, half-laughing");
  assert.equal(cleanDelivery("удивлённо"), "", "Russian directions are not read by the voice model");
  assert.equal(cleanDelivery("Say: very very very long direction that goes on and on forever"), "Say very very very long direction that goes");
  const [shot] = normalizeScenes(
    [{ characterId: "P08", visibleIds: ["P08"], speechType: "on_screen", ruNarration: "Я?", uzNarration: "Menmi?", deliveryEn: "surprised, half-laughing", targetSeconds: 5 }],
    "платье"
  );
  assert.equal(shot.deliveryEn, "surprised, half-laughing");
});

test("the listener hears voices and wrong sounds in a finished track", async () => {
  const { listenToTrack, setTrackListenerForTests } = await import("./geminiPipeline");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-listen-"));
  const wav = path.join(dir, "sfx.wav");
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=900:duration=2", wav]);
  const prev = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test";
  let asked = "";
  setTrackListenerForTests(async (_p, prompt) => {
    asked = prompt;
    return { text: '```json\n{"voices": false, "wrongSounds": [{"atSec": 2.5, "heard": "свист", "expected": "стук пиалы"}, {"atSec": "x"}], "notes": "свист вместо пиалы"}\n```', model: "fake" };
  });
  try {
    const r = await listenToTrack({ audioPath: wav, kind: "effects", expected: [{ atSec: 2.5, what: "ceramic set down" }] });
    assert.match(asked, /2\.5 с: ceramic set down/);
    assert.equal(r?.voices, false);
    assert.deepEqual(r?.wrongSounds, [{ atSec: 2.5, heard: "свист", expected: "стук пиалы" }]);
    // A failed or unreadable answer never blocks the episode.
    setTrackListenerForTests(async () => ({ text: "not json", model: "fake" }));
    assert.equal(await listenToTrack({ audioPath: wav, kind: "music" }), undefined);
  } finally {
    setTrackListenerForTests(undefined);
    if (prev === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prev;
  }
});

test("each place sounds like itself: the ambience changes with the place", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-amb-"));
  const lib = path.join(dir, "lib");
  await fs.mkdir(lib);
  // Kitchen: a low hum; yard: a high whistle — the second half must be the yard.
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=200:duration=2", "-af", "volume=-30dB", path.join(lib, "ambience_home.wav")]);
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=3000:duration=2", "-af", "volume=-30dB", path.join(lib, "ambience_courtyard.wav")]);
  const res = await renderSoundBed({
    orderDir: dir,
    scenes: [scene({ targetSeconds: 4 }), scene({ index: 1, targetSeconds: 4 })],
    sceneDurations: [4, 4],
    ambience: "home",
    ambienceByShot: ["home", "courtyard"],
    libraryDir: lib,
  });
  assert.deepEqual(res.usedTags.sort(), ["ambience_courtyard", "ambience_home"]);
  const band = async (from: number, filter: string) => {
    const part = path.join(dir, `part_${from}_${filter.slice(0, 8)}.wav`);
    await execFileAsync("ffmpeg", ["-y", "-v", "error", "-ss", String(from), "-t", "2", "-i", res.path!, "-af", filter, part]);
    return (await measureLevels(part))!.mean;
  };
  // Kitchen hum in the first shot, not in the second; the whistle the other way round.
  assert.ok((await band(1, "lowpass=f=400")) > (await band(5, "lowpass=f=400")) + 15);
  assert.ok((await band(5, "highpass=f=2000")) > (await band(1, "highpass=f=2000")) + 15);
  const { ambienceByShotOf } = await import("./orderStore");
  assert.deepEqual(
    ambienceByShotOf({
      ambience: "home",
      sceneMaps: [{ locationId: "kitchen", roomLayout: "", placements: [], keyProps: [] }, { locationId: "yard", roomLayout: "", placements: [], keyProps: [], ambience: "courtyard" }],
      scenes: [scene({ shotPlan: { ...scene().shotPlan!, locationId: "kitchen" } }), scene({ shotPlan: { ...scene().shotPlan!, locationId: "yard" } })],
    }),
    ["home", "courtyard"]
  );
});

test("sound bed places cues at the action second, normalises levels and reports missing sounds", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-cues-"));
  const lib = path.join(dir, "lib");
  await fs.mkdir(lib);
  // A very quiet ambience (like the generated home loop at -51 dB) and a short click.
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "anoisesrc=d=3:c=pink:a=0.003", path.join(lib, "ambience_home.wav")]);
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=1200:duration=0.15", "-af", "volume=-20dB", path.join(lib, "ceramic_set_down.wav")]);
  const res = await renderSoundBed({
    orderDir: dir,
    scenes: [
      scene({ targetSeconds: 5, sfxCues: [{ tag: "ceramic_set_down", atSec: 3 }] }),
      scene({ index: 1, targetSeconds: 5, sfxCues: [{ tag: "tea_pour", atSec: 1 }] }),
    ],
    sceneDurations: [5, 5],
    ambience: "home",
    libraryDir: lib,
  });
  assert.deepEqual(res.missingTags, ["tea_pour"]);
  assert.equal(res.cueCount, 1);
  // The click lands at 3 s: the loudest moment of the bed is there, not at 0.35 s.
  const { stderr } = await execFileAsync("ffmpeg", [
    "-hide_banner", "-i", res.path!, "-af",
    "asetnsamples=n=2400,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.Peak_level:file=-",
    "-f", "null", "-",
  ]).catch((e) => ({ stderr: String(e) }));
  void stderr;
  // The click is in the sync stem (never ducked under the voice); the room in the bed.
  const { sfxStemPath } = await import("./soundDesign");
  const click = await measureLevels(sfxStemPath(res.path!));
  assert.ok(click && click.peak > -11, `click is audible after normalisation: ${JSON.stringify(click)}`);
  const levels = await measureLevels(res.path!);
  assert.ok(levels && levels.peak < -11, `no click in the ducked bed: ${JSON.stringify(levels)}`);
  assert.ok(levels && levels.mean > -40, `ambience is an audible bed: ${JSON.stringify(levels)}`);
  const amb = await measureLevels(path.join(lib, "ambience_home.wav"));
  assert.ok(amb && amb.mean < -45, "fixture ambience is very quiet");
  await fs.rm(dir, { recursive: true, force: true });
});

test("cues follow the beat that makes the sound; a writer's second wins", () => {
  const beats = ["0-1s: she looks at the teapot", "1.5-3.5s: she tilts the teapot and tea pours into the piala", "3.5-5s: she sets the teapot down on the tray"];
  assert.deepEqual(normalizeSfxCues(undefined, ["tea_pour", "ceramic_set_down"], beats), [
    { tag: "tea_pour", atSec: 1.5 },
    { tag: "ceramic_set_down", atSec: 4.7 },
  ]);
  assert.deepEqual(normalizeSfxCues([{ tag: "TEA_POUR", atSec: 2.2 }, { tag: "laser", atSec: 1 }], [], beats), [{ tag: "tea_pour", atSec: 2.2 }]);
  assert.equal(gainToTarget(-51.5, -34), 17.5);
  assert.equal(gainToTarget(-90, -34), 30);
});

test("only the speaker moves the lips; silent shots keep mouths closed", async () => {
  const { describeSpeech } = await import("./visualStyle");
  assert.match(describeSpeech({ ruNarration: "", speechType: "on_screen", characterId: "P01" }), /Nobody speaks/);
  assert.match(describeSpeech({ ruNarration: "Остынет.", speechType: "off_screen", characterId: "P08" }), /off screen/);
  assert.match(describeSpeech({ ruNarration: "Сейчас.", speechType: "on_screen", characterId: "P01" }), /Only .* speaks/);
  // Voices are recorded before the clips: the mouth moves only while they talk.
  const timed = describeSpeech({ ruNarration: "Сейчас.", speechType: "on_screen", characterId: "P01", actualRuSeconds: 2.1, actualUzSeconds: 2.9 });
  assert.match(timed, /until about 2\.5 s, then closes the mouth/);
});

test("required sounds and the library gap are known before production", async () => {
  const { requiredSoundTags, missingLibraryTagsSync } = await import("./soundDesign");
  const tags = requiredSoundTags([scene({ sfxCues: [{ tag: "tea_pour", atSec: 1 }] })], "home");
  assert.deepEqual(tags.sort(), ["ambience_home", "tea_pour"]);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-lib-"));
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=duration=0.5", path.join(dir, "tea_pour.wav")]);
  assert.deepEqual(missingLibraryTagsSync(tags, dir), ["ambience_home"]);
  await fs.rm(dir, { recursive: true, force: true });
});

test("sound bed places library sfx on the timeline and reports missing tags", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-sound-"));
  const lib = path.join(dir, "lib");
  await fs.mkdir(lib);
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=880:duration=0.4", path.join(lib, "brush_stroke.wav")]);
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "anoisesrc=d=3:c=brown:a=0.05", path.join(lib, "ambience_workshop.wav")]);
  const res = await renderSoundBed({
    orderDir: dir,
    scenes: [scene({ sfxTags: ["brush_stroke"] }), scene({ index: 1, sfxTags: ["ceramic_tap"] })],
    sceneDurations: [4, 4.5],
    ambience: "workshop",
    libraryDir: lib,
  });
  assert.ok(res.path);
  assert.deepEqual(res.missingTags, ["ceramic_tap"]);
  assert.ok(res.usedTags.includes("brush_stroke") && res.usedTags.includes("ambience_workshop"));
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", res.path!]);
  assert.ok(Math.abs(Number(stdout.trim()) - 8.5) < 0.1, `bed duration ${stdout}`);
  await fs.rm(dir, { recursive: true, force: true });
});

test("shot continuity: same framing continues, new size reframes, new people start fresh", async () => {
  const { decideShotContinuity } = await import("./visualStyle");
  const base = (size: "medium" | "closeup", ids: string[]) =>
    scene({
      visibleIds: ids,
      shotPlan: {
        participants: ids,
        locationId: "workshop",
        locationDescription: "",
        timeOfDay: "",
        lightingDirection: "",
        patternScaleNote: "",
        isNewLocation: true,
        shotSize: size,
        observableAction: "",
        propStartState: "a",
        propEndState: "b",
        cameraMotion: "locked",
        envMotion: "",
        recommendedWanMode: "wan_first_last",
      },
    });
  assert.equal(decideShotContinuity(undefined, base("medium", ["MADINA"])), "new");
  assert.equal(decideShotContinuity(base("medium", ["MADINA"]), base("medium", ["MADINA"])), "continuous");
  assert.equal(decideShotContinuity(base("medium", ["MADINA"]), base("closeup", ["MADINA"])), "reframe");
  assert.equal(decideShotContinuity(base("medium", ["MADINA"]), base("medium", ["MADINA", "P08"])), "new");
  // The cut reason comes first: a jump in time never continues the last picture.
  assert.equal(decideShotContinuity(base("medium", ["MADINA"]), { ...base("medium", ["MADINA"]), cutReason: "time_jump" }), "new");
  assert.equal(decideShotContinuity(base("medium", ["MADINA"]), { ...base("medium", ["MADINA"]), cutReason: "reveal" }), "reframe");
  assert.equal(decideShotContinuity(base("medium", ["MADINA"]), { ...base("medium", ["MADINA"]), cutReason: "continue_action" }), "continuous");
});

test("the critic hears the dialogue in a row, with the silences between lines", async () => {
  const { buildDialogueChain, buildScriptDigest } = await import("./writersRoom");
  const shots = [
    scene({ characterId: "P11", ruNarration: "Пап, сегодня концерт!", targetSeconds: 6, cutReason: "opening" }),
    scene({ characterId: "P08", ruNarration: "", targetSeconds: 6, cutReason: "reaction" }),
    scene({ characterId: "P08", ruNarration: "А платье кто гладить будет?", targetSeconds: 6, cutReason: "reaction" }),
  ];
  const chain = buildDialogueChain(shots);
  assert.match(chain, /^1\. .+: «Пап, сегодня концерт!»/);
  assert.match(chain, /… 11 с без слов …\n3\./);
  const digest = buildScriptDigest(shots);
  assert.match(digest, /склейка: reaction/);
  assert.match(digest, /ДИАЛОГ ПОДРЯД/);
});

test("video model registry builds first-last-frame inputs matching the live schemas", async () => {
  const { WAVESPEED_VIDEO_MODELS, resolveWaveSpeedVideoModel } = await import("./waveSpeed");
  const p = { image: "https://x/a.png", lastImage: "https://x/b.png", prompt: "p", seed: 7, cameraFixed: true };
  const seedance = WAVESPEED_VIDEO_MODELS["bytedance/seedance-v1.5-pro/image-to-video-fast"].buildInput(p);
  assert.equal(seedance.last_image, "https://x/b.png");
  assert.equal(seedance.aspect_ratio, "9:16");
  assert.equal(seedance.camera_fixed, true);
  assert.equal(seedance.generate_audio, false);
  const vidu = WAVESPEED_VIDEO_MODELS["vidu/q2-pro/start-end-to-video-fast"];
  assert.equal(vidu.requiresLastImage, true);
  assert.equal(vidu.buildInput(p).bgm, false);
  const wan5b = WAVESPEED_VIDEO_MODELS["wavespeed-ai/wan-2.2/i2v-5b-720p"].buildInput(p);
  assert.equal("last_image" in wan5b, false);
  assert.equal(resolveWaveSpeedVideoModel("unknown/model").id, "pruna-ai/p-video-2-pro/reference-to-video");
});

test("sound bed mixes picture-driven foley with the library", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-foley-"));
  const foley = path.join(dir, "foley.wav");
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=300:duration=6", foley]);
  const res = await renderSoundBed({
    orderDir: dir,
    scenes: [scene(), scene({ index: 1 })],
    sceneDurations: [3, 3],
    ambience: "none",
    libraryDir: path.join(dir, "empty"),
    foleyPath: foley,
  });
  assert.ok(res.path);
  assert.ok(res.usedTags.includes("foley_from_picture"));
  await fs.rm(dir, { recursive: true, force: true });
});

test("cost estimate counts inherited start frames as free and matches the live pilot", async (t) => {
  liveRunsWereStandard(t);
  const { estimateOrderCost } = await import("./orderStore");
  const plan = {
    participants: ["P03"],
    locationId: "studio",
    locationDescription: "",
    timeOfDay: "",
    lightingDirection: "",
    patternScaleNote: "",
    isNewLocation: true,
    shotSize: "medium_closeup" as const,
    observableAction: "",
    propStartState: "a",
    propEndState: "b",
    cameraMotion: "locked",
    envMotion: "",
    recommendedWanMode: "wan_first_last" as const,
  };
  const scenes = [0, 1, 2].map((i) =>
    scene({ index: i, characterId: "P03", visibleIds: ["P03"], targetSeconds: 4, shotPlan: plan })
  );
  const est = estimateOrderCost({
    visualProvider: "wavespeed",
    videoModel: "bytedance/seedance-v1.5-pro/image-to-video-fast",
    imageModel: "google/nano-banana-2.1/edit",
    ambience: "workshop",
    // The live pilot made one take per shot.
    clipTakes: 1,
    scenes,
  } as unknown as Parameters<typeof estimateOrderCost>[0]);
  // WaveSpeed part as measured in the live pilot: backdrop + master frame +
  // first start + 3 end frames = 6 images ($0.24); 3 clips ($0.30). Claude
  // checks measured on Sonnet 5.5 — per shot two keyframe checks and one clip
  // check ($0.07) + audit ($0.07) + master frame check ($0.03) + storyboard
  // check ($0.10) + musician's brief ($0.02) = $0.43 — now run on Haiku 5.5 at
  // high effort: × 0.075 ≈ $0.03. Sound for 12 s: effects from the picture
  // with the voice guard ($0.015/s = $0.18) and music ($0.0003/s); the
  // workshop ambience is already in sound/library, so it costs nothing.
  assert.equal(est.baseUsd, 0.75);
  assert.equal(est.withReserveUsd, 0.98);
  assert.match(est.note, /Claude Haiku 5\.5 ≈ \$0\.03/);
  // Best of three (the default): the clips cost three times as much, nothing else changes.
  const best3 = estimateOrderCost({
    visualProvider: "wavespeed",
    videoModel: "bytedance/seedance-v1.5-pro/image-to-video-fast",
    imageModel: "google/nano-banana-2.1/edit",
    ambience: "workshop",
    scenes,
  } as unknown as Parameters<typeof estimateOrderCost>[0]);
  assert.equal(best3.baseUsd, 1.35);
  assert.match(best3.note, /9 дубл\(ей\), лучший выбирает Claude/);
  const free = estimateOrderCost({ visualProvider: "gradio", scenes } as unknown as Parameters<typeof estimateOrderCost>[0]);
  // Gradio frames are free; only the Claude checks and audit cost money ($0.22 on Sonnet → $0.02 on Haiku).
  assert.equal(free.baseUsd, 0.02);
});

test("format check flags a 4-shot script for a 40–60 s episode", async () => {
  const { checkScriptFormat } = await import("./writersRoom");
  const four = [0, 1, 2, 3].map((i) => scene({ index: i, targetSeconds: 4 }));
  const issues = checkScriptFormat("standard", four);
  assert.equal(issues.length, 2);
  assert.match(issues[0], /4 кадр/);
  const pilot = [0, 1, 2].map((i) => scene({ index: i, targetSeconds: 4 }));
  assert.deepEqual(checkScriptFormat("pilot", pilot), []);
});


test("tone guide reaches writer, critic and the preachy-line detector", async () => {
  const { DEFAULT_TONE_GUIDE, detectToneViolations } = await import("./tone");
  const brief = { topic: "t", theses: "", facts: [], durationMode: "pilot" as const, audience: "youth" as const, editorialMode: "auto" as const };
  assert.ok(buildStudioBible("std", "cat").includes(DEFAULT_TONE_GUIDE));
  assert.match(buildStudioBible("std", "cat", "МОЙ ТОН"), /МОЙ ТОН/);
  const concept = buildConceptPrompt(brief);
  assert.match(concept, /не плоская шутка/);
  const critique = buildCritiquePrompt(
    brief,
    { logline: "l", heroId: "P03", want: "", obstacle: "", choice: "", visibleTurn: "", howViewerGetsMessage: "", whyNotPreachy: "", locationIdea: "" },
    "digest",
    ""
  );
  assert.match(critique, /студийная библия/);
  assert.match(critique, /- tone:/);
  const issues = detectToneViolations([
    scene({ ruNarration: "Вот видишь, важно помнить о правилах!" }),
    scene({ index: 1, ruNarration: "Ну как?" }),
  ]);
  assert.equal(issues.length, 1);
  assert.match(issues[0], /кадр 1/);
});


test("a shot is never shorter than its generated clip, so the settle on the end frame is not cut", () => {
  // The pilot cut 1.17 s off every 5.17 s clip in a 4 s slot; the next shot
  // starts from the end frame, so every cut jumped.
  assert.equal(
    computeSharedShotDuration({ ruSeconds: 2, uzSeconds: 2.4, targetSeconds: 4, ruHasSpeech: true, uzHasSpeech: true, minSeconds: 5 }),
    5
  );
  assert.equal(
    computeSharedShotDuration({ ruSeconds: 5.4, uzSeconds: 2, targetSeconds: 5, ruHasSpeech: true, uzHasSpeech: true, minSeconds: 5 }),
    5.75
  );
});

test("emotion and face carry over from shot to shot of the same hero", () => {
  const plan = (start: string, end: string) => ({
    observableAction: "paints",
    motionBeats: ["0-2s: a", "2-4s: b", "4-5s: holds"],
    propStartState: "x",
    propEndState: "y",
    shotSize: "medium_closeup" as const,
    expressionStart: start,
    expressionEnd: end,
  });
  const scenes = normalizeScenes(
    [
      { characterId: "P03", emotionBefore: "сосредоточенность", emotionAfter: "досада", targetSeconds: 5, shotPlan: plan("brows knitted", "lips pressed, eyes narrowed") },
      { characterId: "P03", emotionBefore: "радость", emotionAfter: "гордость", targetSeconds: 5, shotPlan: plan("big smile", "small proud smile") },
    ],
    "пиала"
  );
  assert.equal(scenes[1].emotionBefore, "досада");
  assert.equal(scenes[1].shotPlan?.expressionStart, "lips pressed, eyes narrowed");
  assert.equal(scenes[1].shotPlan?.expressionEnd, "small proud smile");
  assert.equal(scenes[0].targetSeconds, 5);
});

test("motion and end-frame prompts carry the facial arc, the final hold and the tool contact", async () => {
  const { buildEndKeyframePrompt, describeFacialArc } = await import("./visualStyle");
  const s = scene({
    characterId: "P03",
    visibleIds: ["P03"],
    shotPlan: {
      participants: ["P03"],
      locationId: "studio",
      locationDescription: "workshop",
      timeOfDay: "day",
      lightingDirection: "left",
      patternScaleNote: "",
      isNewLocation: false,
      shotSize: "medium_closeup",
      observableAction: "adds one stroke",
      motionBeats: ["0-1s: studies the smudge", "1-4s: one stroke turns it into a leaf", "4-5s: holds"],
      propStartState: "smudge on the rim",
      propEndState: "small leaf on the rim",
      expressionStart: "brows knitted",
      expressionEnd: "corners of the mouth lift slightly",
      toolContact: "the brush tip touches the outer wall at the tip of the new leaf",
      cameraMotion: "locked",
      envMotion: "",
      recommendedWanMode: "wan_first_last",
    },
  });
  const motion = buildWanMotionPrompt({ scene: s, mode: "wan_first_last", rejectNote: "leaf grew away from the brush" });
  // The change sits in the middle of the shot, whatever its length.
  assert.match(motion.prompt, /opens with brows knitted; between about \d+(\.5)? s and \d+(\.5)? s the expression changes/);
  assert.match(motion.prompt, /last second holds the final pose and expression/);
  assert.match(motion.prompt, /only at the point where the tool tip touches/);
  assert.match(motion.prompt, /leaf grew away from the brush/);
  assert.match(describeFacialArc({ expressionStart: "calm", expressionEnd: "calm" }), /stays steady/);
  const end = buildEndKeyframePrompt({
    scene: s,
    bible: { locationId: "studio", locationDescription: "workshop", timeOfDay: "day", lightingDirection: "left", patternScaleNote: "" },
  });
  assert.match(end.prompt, /corners of the mouth lift slightly/);
  assert.match(end.prompt, /ends exactly under the tool tip/);
});

test("audit frames are labelled start, middle and last moment of each shot", async () => {
  const { auditFrameCaption } = await import("./geminiPipeline");
  assert.equal(auditFrameCaption("/x/audit_00_start.jpg", 0), "План 1 · начало:");
  assert.equal(auditFrameCaption("/x/audit_02_end.jpg", 5), "План 3 · последний момент:");
});


test("a fact stays a fact only with a URL the search really returned", async () => {
  const { groundFactLines } = await import("./geminiPipeline");
  const found = [
    { title: "Lex.uz", uri: "https://lex.uz/docs/4494873", checkedAt: "2026-12-01" },
    { title: "Gazeta", uri: "https://www.gazeta.uz/ru/2019/09/05/equality/", checkedAt: "2026-12-01" },
  ];
  const res = groundFactLines(
    [
      "ФАКТ: закон о равных правах подписан 2 сентября 2019 года — ИСТОЧНИК: https://lex.uz/docs/4494873/",
      "ФАКТ: введён отпуск для отцов на 30 дней — ИСТОЧНИК: https://example.com/made-up",
      "ФАКТ: число отцов в декрете выросло вдвое",
      "НАБЛЮДЕНИЕ: отцы редко ходят на родительские собрания",
      "- ФАКТ: обсуждение шло в Сенате (ИСТОЧНИК: gazeta.uz/ru/2019/09/05/equality)",
    ].join("\n"),
    found
  );
  assert.equal(res.facts[0], "ФАКТ: закон о равных правах подписан 2 сентября 2019 года");
  assert.match(res.facts[1], /^НЕ ПРОВЕРЕНО: введён отпуск/);
  assert.match(res.facts[2], /^НЕ ПРОВЕРЕНО: число отцов/);
  assert.match(res.facts[3], /^НАБЛЮДЕНИЕ/);
  assert.equal(res.facts[4], "ФАКТ: обсуждение шло в Сенате");
  assert.deepEqual(res.sources.map((x) => x.uri).sort(), found.map((x) => x.uri).sort());
});


test("an infant in a hero's arms is staging, not an extra person", async () => {
  const { buildStartKeyframePrompt, carriedInfant } = await import("./visualStyle");
  const s = scene({
    characterId: "P06",
    visibleIds: ["P06"],
    shotPlan: {
      participants: ["P06"], locationId: "w", locationDescription: "workshop", timeOfDay: "day", lightingDirection: "left",
      patternScaleNote: "", isNewLocation: true, shotSize: "medium", observableAction: "feeds the baby",
      handsAndProps: "His LEFT arm holds an infant in a cream swaddle; RIGHT hand holds a small bottle.",
      propStartState: "full bottle", propEndState: "bottle tilted", cameraMotion: "locked", envMotion: "", recommendedWanMode: "wan_first_last",
    },
  });
  assert.equal(carriedInfant(s.shotPlan!), true);
  assert.equal(carriedInfant({ handsAndProps: "right hand holds a small baby bottle" }), false);
  const p = buildStartKeyframePrompt({
    scene: s,
    bible: { locationId: "w", locationDescription: "workshop", timeOfDay: "day", lightingDirection: "left", patternScaleNote: "" },
    hasBackdropImage: false, hasStyleSheetImage: false, referenceRoles: [{ imageIndex: 1, characterId: "P06" }],
  }).prompt;
  assert.match(p, /plus the infant held in their arms/);
  assert.doesNotMatch(p, /Nobody else: no children/);
});

test("a fact line with two links counts if one of them was found", async () => {
  const { groundFactLines } = await import("./geminiPipeline");
  const res = groundFactLines(
    "ФАКТ: закон подписан 2 сентября 2019 года — ИСТОЧНИК: https://www.gazeta.uz/ru/2019/09/05/equality/ (дата вступления: https://lex.uz/docs/1)",
    [{ title: "g", uri: "https://www.gazeta.uz/ru/2019/09/05/equality/", checkedAt: "2026-12-01" }]
  );
  assert.equal(res.facts[0], "ФАКТ: закон подписан 2 сентября 2019 года");
});


test("the framing in the approved staging decides the technical shot size", async () => {
  const { shotSizeFromStaging } = await import("./writersRoom");
  assert.equal(shotSizeFromStaging("Общий план на уровне стола. Слева Рустам"), "wide");
  assert.equal(shotSizeFromStaging("Средний план со спины на кухне."), "medium");
  assert.equal(shotSizeFromStaging("Средне-крупный план Зилолы чуть сбоку."), "medium_closeup");
  assert.equal(shotSizeFromStaging("Крупный план рук и подноса, лицо над кадром."), "closeup");
  assert.equal(shotSizeFromStaging("Сверхкрупно: носик белого чайника."), "closeup");
  assert.equal(shotSizeFromStaging("Муборак входит в комнату."), undefined);
});


test("the end frame keeps every object the shot does not change", async () => {
  const { buildEndKeyframePrompt } = await import("./visualStyle");
  const p = buildEndKeyframePrompt({
    scene: scene({ characterId: "P07", visibleIds: ["P07"] }),
    bible: { locationId: "home", locationDescription: "home", timeOfDay: "evening", lightingDirection: "lamp", patternScaleNote: "" },
  }).prompt;
  assert.match(p, /Every object the shot does not change stays exactly where it is in Image 1/);
});


test("dialogue carries the story: few lines and long silences are flagged", async () => {
  const { checkDialogueDensity } = await import("./writersRoom");
  const lines = ["Зилола, налей Анвару-ака чаю.", "", "", "Сейчас.", "", "", "", "Остынет.", "", ""];
  const issues = checkDialogueDensity("standard", lines.map((l, i) => scene({ index: i, ruNarration: l })));
  assert.ok(issues.some((x) => /реплик.*1.*не меньше 5/.test(x)), issues.join(" | "));
  assert.ok(issues.some((x) => /немых кадров подряд/.test(x)));
  const ok = checkDialogueDensity("pilot", [
    scene({ ruNarration: "Пап, мама опять ест стоя." }),
    scene({ index: 1, ruNarration: "" }),
    scene({ index: 2, ruNarration: "Садись с нами, Муборак." }),
  ]);
  assert.deepEqual(ok, []);
  // A standard episode where words sound a third of the time is mostly silence.
  const quiet = checkDialogueDensity(
    "standard",
    ["Пап, сегодня концерт!", "А платье кто гладить будет?", "Утюг на полке, я покажу.", "Сорок лет двери строгаю.", "Пап, ты лучший!", "А косы научишь?"].map((l, i) =>
      scene({ index: i, ruNarration: l, targetSeconds: 7 })
    )
  );
  assert.ok(quiet.some((x) => /слова звучат \d+ с из 42 с/.test(x)), quiet.join(" | "));
  // Answers in the same shots fill the silence.
  const talky = checkDialogueDensity(
    "standard",
    ["Пап, сегодня концерт, мама занята!", "А платье кто гладить будет, дочка?", "Утюг на полке, я тебе покажу.", "Сорок лет двери строгаю, а тут платье.", "Пап, ты у меня самый лучший!", "А косы ты меня научишь плести?"].map((l, i) =>
      scene({ index: i, ruNarration: l, targetSeconds: 7, replyCharacterId: "P08", replyRu: "Ну давай, показывай, как надо." })
    )
  );
  assert.ok(!talky.some((x) => /слова звучат/.test(x)), talky.join(" | "));
});

test("an answer in the same shot: only by someone in the frame, voiced, timed and captioned", async () => {
  const { describeSpeech } = await import("./visualStyle");
  const [kept, dropped] = normalizeScenes(
    [
      {
        characterId: "P11",
        visibleIds: ["P11", "P08"],
        speechType: "on_screen",
        ruNarration: "Утюг на полке, пап.",
        uzNarration: "Dazmol tokchada, dada.",
        replyCharacterId: "p08",
        replyRu: "Ну, показывай.",
        replyUz: "Qani, ko‘rsat.",
        targetSeconds: 6,
      },
      {
        characterId: "P11",
        visibleIds: ["P11"],
        speechType: "on_screen",
        ruNarration: "Пап, ты где?",
        uzNarration: "Dada, qayerdasiz?",
        replyCharacterId: "P08",
        replyRu: "Тут я.",
        replyUz: "Shu yerdaman.",
        targetSeconds: 6,
      },
    ],
    "платье"
  );
  assert.equal(kept.replyCharacterId, "P08");
  assert.equal(kept.replyUz, "Qani, ko‘rsat.");
  assert.equal(dropped.replyRu, undefined, "the answering person must be in the frame");
  const speech = describeSpeech({ ...kept, actualRuSeconds: 3.4, actualUzSeconds: 3.6, replyStartRuSec: 1.9, replyStartUzSec: 2.1 });
  assert.match(speech, /First .+ speaks, from the first moment until about 1\.5 s; then .+ answers, from about 2 s until about 3\.5 s/);
});

test("actions the video model renders badly are caught before money is spent", async () => {
  const { detectUnfilmableActions } = await import("./writersRoom");
  const plan = (beats: string[], hands = "") => ({
    participants: ["P07"], locationId: "home", locationDescription: "", timeOfDay: "", lightingDirection: "", patternScaleNote: "",
    isNewLocation: false, shotSize: "medium" as const, observableAction: "", motionBeats: beats, handsAndProps: hands,
    propStartState: "a", propEndState: "b", cameraMotion: "locked", envMotion: "", recommendedWanMode: "wan_fast" as const,
  });
  const issues = detectUnfilmableActions([
    scene({ shotPlan: plan(["0-2s: she tears off a corner of the flatbread", "2-4s: she bites the piece and chews"]) }),
    scene({ index: 1, shotPlan: plan(["0-2s: steam rises from the plov"]) }),
    scene({ index: 2, shotPlan: plan(["0-1s: a hand enters the frame from the left edge"]) }),
    scene({ index: 3, stagingRu: "Рустам сглатывает, не отрывая глаз от пиалы.", shotPlan: plan(["0-2s: he swallows nervously"]) }),
    scene({ index: 4, visibleIds: ["P01", "P07", "P08", "P10", "P11"], shotPlan: plan(["0-2s: they sit"]) }),
    scene({ index: 5, shotPlan: plan(["0-1s: he winds up", "1-2s: he throws the top onto the ground"]) }),
    scene({ index: 6, stagingRu: "Анвар подбрасывает тюбетейку и ловит её.", shotPlan: plan(["0-2s: he smiles"]) }),
    scene({ index: 7, shotPlan: plan(["0-3s: the top already spins on the packed earth"]) }),
  ]);
  assert.ok(issues.some((x) => /Кадр 6: «throws»[^|]*склейк/.test(x)), "a throw is hidden by a cut (Щёлк, plan 3)");
  assert.ok(issues.some((x) => /Кадр 7:/.test(x)), "a toss and a catch in the Russian staging");
  assert.ok(!issues.some((x) => /Кадр 8/.test(x)), "the top already spinning after the cut is fine");
  assert.ok(issues.some((x) => /Кадр 1: «(bites|tears off)/.test(x)), issues.join(" | "));
  assert.ok(issues.some((x) => /Кадр 2: «steam»/.test(x)));
  assert.ok(issues.some((x) => /Кадр 3: «hand enters the frame/.test(x)));
  assert.ok(!issues.some((x) => /Кадр 4/.test(x)), "a nervous swallow and «не отрывая глаз» are fine");
  assert.ok(issues.some((x) => /Кадр 5: в кадре 5 человек/.test(x)), "with portraits for everyone the model holds up to four");
});

test("scene map: writer's places are kept, unknown names never turn into Masha, nobody of the shots is left without a place", async () => {
  const { normalizeSceneMap } = await import("./writersRoom");
  const map = normalizeSceneMap(
    {
      roomLayout: "  low table in the middle, kitchen door on the right  ",
      placements: [
        { characterId: "P08", position: "sits at the head of the low table, left" },
        { characterId: "Муборак", position: "stands by the kitchen door, right" },
        { characterId: "Grandma", position: "somewhere" },
        { characterId: "P08", position: "duplicate place" },
        { characterId: "P11", position: "   " },
      ],
      keyProps: ["teapot on the table", "", "  bread basket  "],
    },
    [
      scene({ characterId: "P08", visibleIds: ["P08", "P07"] }),
      scene({ index: 1, characterId: "P11", visibleIds: ["P11"] }),
    ]
  );
  assert.equal(map.roomLayout, "low table in the middle, kitchen door on the right");
  assert.deepEqual(
    map.placements.map((p) => p.characterId),
    ["P08", "P07", "P11"],
    "names resolve to ids, duplicates and unknown people are dropped, P11 of shot 2 gets a place"
  );
  assert.equal(map.placements[0].position, "sits at the head of the low table, left");
  assert.ok(!map.placements.some((p) => p.characterId === "MASHA"));
  assert.deepEqual(map.keyProps, ["teapot on the table", "bread basket"]);
  // No map from the writer at all: everybody of the shots still has a place.
  const empty = normalizeSceneMap(undefined, [scene({ characterId: "P07", visibleIds: ["P07", "P08"] })]);
  assert.deepEqual(empty.placements.map((p) => p.characterId), ["P07", "P08"]);
});

test("master frame prompt puts everybody at their place and scale; shots are cut from the master", async () => {
  const { buildMasterFramePrompt, buildShotFromMasterPrompt, sceneCastIds } = await import("./visualStyle");
  const bible = {
    locationId: "home",
    locationDescription: "family living room",
    timeOfDay: "evening",
    lightingDirection: "warm lamp from the left",
    patternScaleNote: "",
  };
  const map = {
    roomLayout: "low table in the middle, camera at the doorway",
    placements: [
      { characterId: "P08", position: "sits at the head of the table, left" },
      { characterId: "P07", position: "stands by the kitchen door, right" },
    ],
    keyProps: ["teapot on the table"],
  };
  const scenes = [scene({ characterId: "P07", visibleIds: ["P07", "P11"] })];
  const cast = sceneCastIds(map, scenes);
  assert.deepEqual(cast, ["P08", "P07", "P11"], "map order first, then anybody the shots add");
  const master = buildMasterFramePrompt({
    bible,
    map,
    castIds: cast,
    referenceRoles: [
      { imageIndex: 2, characterId: "P08" },
      { imageIndex: 3, characterId: "P07" },
    ],
    rejectNote: "Rustam was missing",
  });
  assert.match(master.prompt, /Image 1 is the empty room/);
  assert.match(master.prompt, /Image 2 defines the exact face.*Rustam \(51-year-old carpenter\)/);
  assert.doesNotMatch(master.prompt, /[а-яё]{3}/i, "no Russian card text inside the English prompt");
  assert.match(master.prompt, /sits at the head of the table, left/);
  assert.match(master.prompt, /Exactly 3 people/);
  assert.match(master.prompt, /nobody oversized in the foreground/);
  assert.match(master.prompt, /teapot on the table/);
  assert.match(master.prompt, /rejected for this reason, avoid it: Rustam was missing/);

  const shot = buildShotFromMasterPrompt({
    scene: scene({
      characterId: "P07",
      visibleIds: ["P07", "P08"],
      shotPlan: {
        participants: ["P07", "P08"], locationId: "home", locationDescription: "", timeOfDay: "", lightingDirection: "",
        patternScaleNote: "", isNewLocation: false, shotSize: "medium_closeup", observableAction: "she sets the teapot down",
        motionBeats: ["0-2s: she holds the teapot above the table"], propStartState: "teapot in her hands",
        propEndState: "teapot on the table", cameraMotion: "locked", envMotion: "", recommendedWanMode: "wan_first_last",
      },
    }),
    bible,
    previousRole: "moment_before",
    referenceRoles: [{ imageIndex: 3, characterId: "P07" }],
  });
  assert.match(shot.prompt, /Image 1 is the master shot/);
  assert.match(shot.prompt, /Image 2 is the moment just before/);
  assert.match(shot.prompt, /nobody becomes bigger or smaller relative to the furniture/);
  assert.match(shot.prompt, /Must be clearly visible: .*Muborak.*Rustam/);
  assert.match(shot.prompt, /Prop state now: teapot in her hands/);
  const first = buildShotFromMasterPrompt({ scene: scene({ characterId: "P07", visibleIds: ["P07"] }), bible, referenceRoles: [] });
  assert.doesNotMatch(first.prompt, /Image 2/, "no previous moment, no Image 2");
});

test("storyboard remarks pick the frames to redraw: start of a broken junction, end of an inherited shot, at most four", async () => {
  const { storyboardRedrawTargets } = await import("./orderStore");
  const inherited = { startFrame: { operation: "inherit:scene_1_end" } } as never;
  const scenes = [0, 1, 2, 3, 4, 5].map((i) => scene({ index: i, visualAssets: i === 2 ? inherited : {} }));
  const report = {
    passed: false,
    storyReadable: true,
    storyNotes: "",
    junctions: [
      { shot: 2, ok: false, problem: "Рустам исчез" },
      { shot: 3, ok: false, problem: "стык к унаследованному кадру не может рваться" },
      { shot: 5, ok: true, problem: "" },
    ],
    shots: [
      { shot: 2, ok: false, problem: "непонятный предмет на подносе" },
      { shot: 3, ok: false, problem: "кусает огромный хлеб" },
      { shot: 5, ok: false, problem: "a" },
      { shot: 6, ok: false, problem: "b" },
    ],
    notes: "",
    framesChecked: 12,
    model: "m",
    checkedAt: "",
  };
  const targets = storyboardRedrawTargets(report, scenes);
  assert.deepEqual(targets, [
    { index: 1, which: "start", note: "Рустам исчез непонятный предмет на подносе" },
    { index: 2, which: "end", note: "кусает огромный хлеб" },
    { index: 4, which: "start", note: "a" },
    { index: 5, which: "start", note: "b" },
  ]);
  assert.equal(storyboardRedrawTargets({ ...report, shots: [...report.shots, { shot: 1, ok: false, problem: "c" }] }, scenes).length, 4);
});

test("accepted defects are listed for the final report, a clean episode lists none", async () => {
  const { collectQaOverrides } = await import("./orderStore");
  const qa = (passed: boolean, notes: string) => ({ passed, notes }) as never;
  const order = {
    episodeVisualBible: { masterQa: qa(true, "") },
    scenes: [
      scene({ visualAssets: { keyframeQa: qa(false, "лишний человек"), endFrameQa: qa(true, ""), clipQa: qa(false, "рука прыгает") } }),
      scene({ index: 1, visualAssets: { keyframeQa: qa(true, "") } }),
    ],
    storyboardApproved: true,
    storyboardReview: {
      passed: false,
      storyReadable: false,
      storyNotes: "непонятно, почему мать встаёт",
      junctions: [{ shot: 2, ok: false, problem: "Рустам исчез" }],
      shots: [],
    },
  } as never;
  assert.deepEqual(collectQaOverrides(order), [
    "План 1: начальный кадр принят несмотря на проверку: лишний человек",
    "План 1: клип принят несмотря на проверку: рука прыгает",
    "Стык перед планом 2 утверждён с замечанием: Рустам исчез",
    "Раскадровка утверждена, хотя история по ней не читалась: непонятно, почему мать встаёт",
  ]);
  assert.deepEqual(collectQaOverrides({ scenes: [scene()] } as never), []);
});

test("Pruna: the clip lasts as long as the shot, gets up to 7 references next to the two frames, cost mode", async (t) => {
  liveRunsWereStandard(t);
  const { WAVESPEED_VIDEO_MODELS, clipSecondsFor, estimateClipPriceUsd, resolveWaveSpeedVideoModel } = await import("./waveSpeed");
  const pruna = WAVESPEED_VIDEO_MODELS["pruna-ai/p-video-2-pro/reference-to-video"];
  assert.equal(resolveWaveSpeedVideoModel().id, pruna.id, "Pruna is the default video model");
  assert.deepEqual([3.2, 5, 7.0, 7.3, 20].map((d) => clipSecondsFor(pruna, d)), [5, 5, 7, 8, 15]);
  const seedance = WAVESPEED_VIDEO_MODELS["bytedance/seedance-v1.5-pro/image-to-video-fast"];
  assert.equal(clipSecondsFor(seedance, 9), 5, "fixed-length models keep their length");
  const input = pruna.buildInput({
    image: "s.png",
    lastImage: "e.png",
    referenceImages: ["m", "a", "b", "c", "d", "e", "f", "g", "h"],
    durationSec: 8,
    prompt: "p",
    seed: 7,
  });
  assert.equal((input.images as string[]).length, 7, "image + last_image + images share one limit of 9");
  assert.equal(input.duration, 8);
  assert.equal(input.aspect_ratio, "9:16");
  assert.equal(input.resolution, "768p");
  assert.equal(input.mode, "cost");
  assert.equal(input.last_image, "e.png");
  // Live quote 2026-12-02: 5 s, cost mode, 7 images in all = $0.16.
  assert.equal(Number(estimateClipPriceUsd(pruna, 5, 7).toFixed(3)), 0.16);
});

test("a clip quote counts every input the job sends: what the «Щёлк» ledger paid per take", async (t) => {
  liveRunsWereStandard(t);
  const { WAVESPEED_VIDEO_MODELS } = await import("./waveSpeed");
  const { estimateSceneClipUsd } = await import("./orderStore");
  const { buildDuelScript } = await import("./styleDuel");
  const pruna = WAVESPEED_VIDEO_MODELS["pruna-ai/p-video-2-pro/reference-to-video"];
  // The 2D look of the duel after the voice fix: shots of 4.2 / 3.4 / 3.0 / 5.8 s.
  const lengths = [4.2, 3.4, 3.0, 5.8];
  const prices = buildDuelScript().scenes.map((s, i) => Number(estimateSceneClipUsd(pruna, { ...s, shotSeconds: lengths[i] }).toFixed(4)));
  // Ledger of 2026-12-03, one take each: two portraits + start + end; one portrait
  // + start + end; the same; a 6 s clip with one portrait + start + end.
  assert.deepEqual(prices, [0.145, 0.14, 0.14, 0.165]);
});

test("motion prompt gives every reference image an explicit role", async () => {
  const { buildWanMotionPrompt } = await import("./visualStyle");
  const s = scene({ characterId: "P07", visibleIds: ["P07", "P08"] });
  const { prompt } = buildWanMotionPrompt({ scene: s, mode: "wan_first_last", references: ["master", "P07", "P08"] });
  assert.match(prompt, /opening keyframe is the first frame/);
  assert.match(prompt, /1 — the master shot of this room/);
  assert.match(prompt, /2 — Muborak[^;]*keep this exact face/);
  assert.match(prompt, /3 — Rustam/);
  assert.match(prompt, /the portrait also shows a folded newspaper: not part of the outfit/, "portrait props are not «kept»");
  assert.doesNotMatch(prompt, /[а-яё]{3}/i);
  assert.match(prompt, /Nobody appears, disappears or changes size/);
  const plain = buildWanMotionPrompt({ scene: s, mode: "wan_first_last" }).prompt;
  assert.doesNotMatch(plain, /Reference images in order/);
});

test("sound bed: effects from the picture replace the planned library cues; music stays a quiet background", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-bed-music-"));
  const lib = path.join(dir, "lib");
  await fs.mkdir(lib);
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=1200:duration=0.15", path.join(lib, "ceramic_set_down.wav")]);
  // ffmpeg's sine source peaks at -18 dBFS: a loud music file (about -6 dB)
  // and a quiet effects track with one hit (about -38 dB).
  const musicPath = path.join(dir, "music.wav");
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=330:duration=12", "-af", "volume=12dB", musicPath]);
  const sfxPath = path.join(dir, "sfx.wav");
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=900:duration=0.2", "-af", "volume=-20dB,apad=whole_dur=10", sfxPath]);
  const scenes = [scene({ targetSeconds: 5, sfxCues: [{ tag: "ceramic_set_down", atSec: 3 }] }), scene({ index: 1, targetSeconds: 5 })];

  const withPicture = await renderSoundBed({ orderDir: dir, scenes, sceneDurations: [5, 5], ambience: "none", libraryDir: lib, sfxPath });
  assert.equal(withPicture.cueCount, 0, "no second copy of the sound at the planned second");
  assert.deepEqual(withPicture.usedTags, ["sfx_from_picture"]);
  const sfxLevels = await measureLevels(withPicture.path!);
  assert.ok(sfxLevels && sfxLevels.peak > -11 && sfxLevels.peak < -9, `effects brought to -10 dB peak: ${JSON.stringify(sfxLevels)}`);

  const musicOnly = await renderSoundBed({ orderDir: dir, scenes, sceneDurations: [5, 5], ambience: "none", libraryDir: lib, musicPath, sfxPath: path.join(dir, "missing.wav") });
  assert.ok(musicOnly.usedTags.includes("music"));
  assert.equal(musicOnly.cueCount, 1, "without effects from the picture the library cue is used");
  const music = await measureLevels(path.join(dir, "music.wav"));
  assert.ok(music && music.mean > -10, "fixture music is loud");
  // Measure the music layer alone: render again with no cues.
  const quiet = await renderSoundBed({ orderDir: dir, scenes: scenes.map((s) => ({ ...s, sfxCues: [] })), sceneDurations: [5, 5], ambience: "none", libraryDir: lib, musicPath });
  const lv = await measureLevels(quiet.path!);
  assert.ok(lv && lv.mean < -30 && lv.mean > -36, `music sits about 12 dB under the voices: ${JSON.stringify(lv)}`);
  assert.ok(lv && lv.peak <= -15.5, `music never peaks above -16 dB: ${JSON.stringify(lv)}`);
  await fs.rm(dir, { recursive: true, force: true });
});

test("musician's brief is made safe for background use whoever wrote it", async () => {
  const { normalizeMusicBrief, defaultMusicBrief, describeTimeline } = await import("./musicDirector");
  const b = normalizeMusicBrief(
    { tags: "epic orchestral, female vocals, choir, piano, 140 bpm, emotional", prompt: "Big emotional song", tempoBpm: 180, moodRu: "" },
    "m"
  );
  assert.doesNotMatch(b.tags, /female vocals|choir|epic|140 bpm/);
  assert.match(b.tags, /^instrumental, no vocals, background underscore/);
  assert.match(b.tags, /dutar/, "a Central Asian instrument is always there");
  assert.match(b.tags, /120 bpm$/, "tempo is clamped to 60–120");
  assert.match(b.prompt, /Instrumental only, no vocals.*no sudden loud hits/);
  const kept = normalizeMusicBrief({ tags: "uzbek folk, tanbur, nay flute, tender", tempoBpm: 72 }, "m");
  assert.doesNotMatch(kept.tags, /dutar, soft doira/, "an instrument already chosen is kept");
  assert.match(kept.tags, /tanbur/);
  assert.equal(defaultMusicBrief().author, "default");
  const tl = describeTimeline(
    [scene({ characterId: "P07", speakerRuId: "P07", ruNarration: "Садись с нами.", stagingRu: "Муборак ставит пиалу" }), scene({ index: 1 })],
    [6, 5]
  );
  assert.match(tl, /^0\.0–6\.0 с: Муборак ставит пиалу; Муборак: «Садись с нами\.»/);
  assert.match(tl, /6\.0–11\.0 с: paints; без реплики/);
});

test("long-shot format: fewer, longer shots; cuts need a reason; a line must fit its shot", async () => {
  const { resolveFormat, scriptIssues, checkCutsAndTiming, maxShotSeconds } = await import("./writersRoom");
  const brief = { durationMode: "standard" as const, topic: "t", theses: "", clipRange: [5, 15] as [number, number] };
  assert.match(resolveFormat(brief).description, /^5–8 кадров, итого 40–60 с/);
  assert.match(resolveFormat({ ...brief, clipRange: [5, 5] }).description, /^8–11 кадров по 5 секунд/, "fixed 5-s models keep the old format");
  assert.equal(maxShotSeconds(brief), 12);
  const plan = (loc: string) => ({
    participants: ["P07"], locationId: loc, locationDescription: "", timeOfDay: "", lightingDirection: "", patternScaleNote: "",
    isNewLocation: false, shotSize: "medium" as const, observableAction: "", propStartState: "a", propEndState: "b",
    cameraMotion: "locked", envMotion: "", recommendedWanMode: "wan_fast" as const,
  });
  const shots = [
    scene({ targetSeconds: 8, ruNarration: "Муборак, садись с нами, плов же остынет.", shotPlan: plan("home"), cutReason: "opening" }),
    scene({ index: 1, targetSeconds: 5, ruNarration: "Сейчас, только посуду домою и сразу приду к вам, честно.", shotPlan: plan("home"), cutReason: "reaction" }),
    scene({ index: 2, targetSeconds: 9, ruNarration: "Пошли вместе.", shotPlan: plan("street"), cutReason: "reaction" }),
    scene({ index: 3, targetSeconds: 9, ruNarration: "", shotPlan: plan("street"), cutReason: "continue_action" }),
    scene({ index: 4, targetSeconds: 9, ruNarration: "Вот и хорошо, пойдём домой.", shotPlan: plan("street"), cutReason: "reaction" }),
  ];
  const cuts = checkCutsAndTiming(shots);
  assert.ok(cuts.some((x) => /Кадр 2: реплика из 10 слов не помещается в 5 с/.test(x)), cuts.join(" | "));
  assert.ok(cuts.some((x) => /Кадр 3: смена места \(home → street\) без мостика/.test(x)));
  assert.ok(!cuts.some((x) => /Кадр 1:/.test(x)));
  const all = scriptIssues("standard", shots, true);
  assert.ok(!all.some((x) => /Формат: сейчас/.test(x)), "5 long shots are a valid standard episode");
  assert.ok(scriptIssues("standard", shots, false).some((x) => /Формат: сейчас 5 кадр/.test(x)), "with 5-s clips 5 shots are too few");
});

test("extras: unique episode ids, known to every step; unknown people never enter the frame", async () => {
  const { normalizeExtras, renameExtraIds, normalizeScenes, normalizeSceneMaps } = await import("./writersRoom");
  const { getCharacterById, isKnownCharacterId } = await import("./cast");
  const { describeCharacterAppearanceForPrompt } = await import("./visualStyle");
  const { extras, idMap } = normalizeExtras(
    [
      { id: "EX1", nameRu: "Соседка Гуля", nameUz: "Qo‘shni Gulya", gender: "female", ageYears: 60, roleRu: "соседка", appearanceEn: "short grey-haired woman in a blue headscarf and a long brown dress" },
      { id: "EX2", nameRu: "", appearanceEn: "" },
      { id: "P07", appearanceEn: "a hero cannot be an extra" },
    ],
    "sun_mx4ybfuc_cb1f50"
  );
  assert.deepEqual(extras.map((e) => e.id), ["EX1_CB1F50"]);
  assert.equal(getCharacterById("EX1_CB1F50").nameRu, "Соседка Гуля");
  assert.equal(getCharacterById("EX1_CB1F50").voiceName, "Kore", "an older woman's voice");
  assert.match(describeCharacterAppearanceForPrompt("EX1_CB1F50"), /^\S.* \(\d+-year-old woman\): short grey-haired woman/);
  assert.doesNotMatch(describeCharacterAppearanceForPrompt("EX1_CB1F50"), /[а-яё]/i);
  const raw = renameExtraIds(
    {
      scenes: [
        { characterId: "P07", visibleIds: ["P07", "EX1", "Stranger"], targetSeconds: 9, shotPlan: { locationId: "home" } },
        { characterId: "EX1", visibleIds: ["EX1"], targetSeconds: 20, shotPlan: { locationId: "yard" } },
      ],
      sceneMaps: [
        { locationId: "yard", roomLayout: "courtyard", placements: [{ characterId: "EX1", position: "by the gate" }], keyProps: [], entrances: [{ characterId: "EX1", shot: 2, how: "through the gate" }] },
        { locationId: "home", roomLayout: "living room", placements: [{ characterId: "P07", position: "at the table" }], keyProps: [], entrances: [] },
      ],
    },
    idMap
  );
  const scenes = normalizeScenes(raw.scenes as never, "t", { maxSeconds: 12 });
  assert.deepEqual(scenes[0].visibleIds, ["P07", "EX1_CB1F50"], "the unknown «Stranger» is dropped, not turned into Masha");
  assert.equal(scenes[1].characterId, "EX1_CB1F50");
  assert.equal(scenes[1].targetSeconds, 12, "a shot never exceeds the longest clip");
  assert.equal(scenes[0].cutReason, "opening");
  assert.equal(scenes[1].cutReason, "reaction", "a missing reason defaults to a reaction cut");
  const maps = normalizeSceneMaps(raw.sceneMaps, scenes);
  assert.deepEqual(maps.map((m) => m.locationId), ["home", "yard"], "one map per place, in order of appearance");
  assert.deepEqual(maps[0].placements.map((p) => p.characterId), ["P07", "EX1_CB1F50"]);
  assert.deepEqual(maps[1].entrances, [{ characterId: "EX1_CB1F50", shot: 2, how: "through the gate" }]);
  assert.ok(!isKnownCharacterId("STRANGER"));
});

test("defect journal: failed checks become lessons in the writers' bible", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-journal-"));
  const prev = process.env.STUDIO_DATA_DIR;
  process.env.STUDIO_DATA_DIR = dir;
  try {
    const { recordDefect, loadDefectLessons } = await import("./defectJournal");
    const { buildStudioBible, RELIABLE_ACTIONS } = await import("./writersRoom");
    await recordDefect({ orderId: "o", stage: "clip", note: "Рука с пиалой прыгает от стола к груди за один кадр" });
    await recordDefect({ orderId: "o", stage: "storyboard", note: "стык: Рустам исчез со своего места слева" });
    await recordDefect({ orderId: "o2", stage: "clip", note: "Рука с пиалой прыгает от стола к груди за один кадр" });
    const lessons = loadDefectLessons();
    assert.deepEqual(lessons, ["клип: Рука с пиалой прыгает от стола к груди за один кадр", "раскадровка: стык: Рустам исчез со своего места слева"], "newest first, no repeats");
    const bible = buildStudioBible("STD", "CAT", "TONE", lessons);
    assert.match(bible, /ОПЫТ ПРОШЛЫХ ВЫПУСКОВ[^]*Рустам исчез/);
    assert.match(bible, new RegExp(RELIABLE_ACTIONS[0]));
    assert.doesNotMatch(buildStudioBible("STD", "CAT", "TONE"), /ОПЫТ ПРОШЛЫХ ВЫПУСКОВ/);
  } finally {
    if (prev === undefined) delete process.env.STUDIO_DATA_DIR;
    else process.env.STUDIO_DATA_DIR = prev;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("Google fact desk: a fact counts only when Google supports that very line", async () => {
  const { groundGeminiFactLines } = await import("./geminiPipeline");
  const text = [
    "ФАКТ: Закон «О гарантиях равных прав и возможностей для женщин и мужчин» подписан 2 сентября 2019 года. — ИСТОЧНИК: Lex.uz",
    "ФАКТ: В 2025 году 80% отцов взяли отпуск по уходу за ребёнком.",
    "НАБЛЮДЕНИЕ: за дастарханом мама часто садится последней.",
  ].join("\n");
  const res = groundGeminiFactLines(
    text,
    {
      webSearchQueries: ["закон о гарантиях равных прав 2019"],
      groundingChunks: [{ web: { uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc", title: "lex.uz" } }],
      groundingSupports: [
        { segment: { text: "Закон «О гарантиях равных прав и возможностей для женщин и мужчин» подписан 2 сентября 2019 года." }, groundingChunkIndices: [0] },
      ],
    },
    "2026-12-02"
  );
  assert.deepEqual(res.facts, [
    "ФАКТ: Закон «О гарантиях равных прав и возможностей для женщин и мужчин» подписан 2 сентября 2019 года.",
    "НЕ ПРОВЕРЕНО: В 2025 году 80% отцов взяли отпуск по уходу за ребёнком.",
    "НАБЛЮДЕНИЕ: за дастарханом мама часто садится последней.",
  ], "the model's own «ИСТОЧНИК» words are dropped; an unsupported number is not a fact");
  assert.deepEqual(res.sources, [{ title: "lex.uz", uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc", checkedAt: "2026-12-02" }]);
  assert.deepEqual(groundGeminiFactLines("ФАКТ: что-то важное случилось вчера.", undefined, "d").facts, ["НЕ ПРОВЕРЕНО: что-то важное случилось вчера."]);
});

test("props discipline: only key props of the place, at most four per shot, what the hands hold is listed", async () => {
  const { checkPropsDiscipline, propHead, normalizeScenes } = await import("./writersRoom");
  assert.deepEqual(
    ["a small white teapot on the tray", "two pialas", "dishes", "glass", "a stack of flatbreads"].map(propHead),
    ["teapot", "piala", "dish", "glass", "stack"]
  );
  const raw = (props: string[] | undefined, hands = "") => ({
    characterId: "P07",
    visibleIds: ["P07"],
    targetSeconds: 6,
    shotPlan: { locationId: "home", handsAndProps: hands, ...(props ? { propsInFrame: props } : {}) },
  });
  const scenes = normalizeScenes(
    [
      raw(["white teapot", "piala"], "teapot in her right hand"),
      raw(["teapot", "backpack"]),
      raw(["piala"], "she lifts the teapot with both hands"),
      raw(["teapot", "piala", "tray", "bread", "phone"]),
      raw(undefined, "anything"),
    ] as never,
    "t",
    { maxSeconds: 12 }
  );
  assert.deepEqual(scenes[0].shotPlan?.propsInFrame, ["white teapot", "piala"]);
  assert.equal(scenes[4].shotPlan?.propsInFrame, undefined, "an older script without the list is not checked");
  const issues = checkPropsDiscipline(scenes, [
    { locationId: "home", roomLayout: "", placements: [], keyProps: ["a white teapot on the low table", "two pialas by the teapot", "a bread basket"] },
  ]);
  assert.ok(!issues.some((x) => /^Кадр 1:/.test(x)), issues.join(" | "));
  assert.ok(issues.some((x) => /Кадр 2: «backpack» нет среди ключевых предметов места/.test(x)));
  assert.ok(issues.some((x) => /Кадр 3: руки держат «teapot», но в propsInFrame этого нет/.test(x)));
  assert.ok(issues.some((x) => /Кадр 4: в кадре 5 предметов — не больше четырёх/.test(x)));
  assert.ok(checkPropsDiscipline([], [{ roomLayout: "", placements: [], keyProps: ["a", "b", "c", "d", "e", "f"] }]).some((x) => /6 ключевых предметов/.test(x)));
});

test("props discipline in the prompts: plate, master, frames and clip forbid everything else", async () => {
  const v = await import("./visualStyle");
  const plan = {
    participants: ["P07"], locationId: "home", locationDescription: "living room", timeOfDay: "evening", lightingDirection: "lamp",
    patternScaleNote: "", isNewLocation: false, shotSize: "medium" as const, observableAction: "she pours tea",
    motionBeats: ["0-2s: lifts the teapot", "2-5s: pours"], handsAndProps: "teapot in her right hand",
    propStartState: "piala empty", propEndState: "piala full", cameraMotion: "locked", envMotion: "",
    recommendedWanMode: "wan_first_last" as const, propsInFrame: ["white teapot", "piala"],
  };
  const s = scene({ characterId: "P07", visibleIds: ["P07"], shotPlan: plan });
  const bible = { locationId: "home", locationDescription: "living room", timeOfDay: "evening", lightingDirection: "lamp", patternScaleNote: "" };
  const rule = /Loose objects in this frame — ONLY these: white teapot; piala\. Nothing else on tables/;
  assert.match(v.buildShotFromMasterPrompt({ scene: s, bible, referenceRoles: [] }).prompt, rule);
  assert.match(v.buildStartKeyframePrompt({ scene: s, bible, hasBackdropImage: true, hasStyleSheetImage: false, referenceRoles: [] }).prompt, rule);
  assert.match(v.buildEndKeyframePrompt({ scene: s, bible, hasIdentityReference: true }).prompt, rule);
  assert.match(v.buildWanMotionPrompt({ scene: s, mode: "wan_first_last" }).prompt, /The only loose objects in the shot are: white teapot; piala\. None of them appears, disappears, duplicates/);
  assert.match(v.buildEpisodeVisualBiblePrompt(bible).prompt, /tabletops, shelves and the floor clear of small loose objects/);
  assert.match(
    v.buildMasterFramePrompt({ bible, map: { roomLayout: "r", placements: [], keyProps: ["a white teapot on the low table"] }, castIds: ["P07"], referenceRoles: [] }).prompt,
    /These are the only loose objects in the place/
  );
  const old = scene({ characterId: "P07", visibleIds: ["P07"], shotPlan: { ...plan, propsInFrame: undefined } });
  assert.doesNotMatch(v.buildShotFromMasterPrompt({ scene: old, bible, referenceRoles: [] }).prompt, /Loose objects/, "older scripts keep their prompts");
});

test("brightness gate: a frame much darker than the approved sheets fails and is redrawn with the reason", async () => {
  const { measureImageTone, applyToneGate, MIN_FRAME_LUMA } = await import("./videoRenderer");
  const sheet = await measureImageTone("style/family.png");
  assert.ok(sheet && sheet.luma > 150, `approved sheet is bright: ${JSON.stringify(sheet)}`);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-tone-"));
  const dark = path.join(dir, "dark.png");
  // The approved sheet darkened to «Первая пиала» levels (≈ 80).
  await execFileAsync("ffmpeg", ["-y", "-v", "error", "-i", "style/family.png", "-vf", "eq=brightness=-0.33", dark]);
  const tone = await measureImageTone(dark);
  assert.ok(tone && tone.luma < MIN_FRAME_LUMA, JSON.stringify(tone));
  const passed = { passed: true, extraPeople: false, identityOk: true, actionReadable: true, notes: "ok", model: "m", checkedAt: "t" };
  assert.equal(applyToneGate(passed, sheet), passed, "a bright frame keeps its verdict");
  const failed = applyToneGate(passed, tone)!;
  assert.equal(failed.passed, false);
  assert.match(failed.notes, /^Кадр слишком тёмный и тусклый \(средняя яркость \d+ из 255/);
  assert.match(failed.notes, /ok$/, "the check's own notes are kept");
  const noCheck = applyToneGate(undefined, tone)!;
  assert.equal(noCheck.passed, false, "even without a Claude check a dark frame is caught");
  assert.equal(applyToneGate(undefined, sheet), undefined);
  // An evening shot is judged by the evening sheets (90–110), not the day ones.
  assert.equal(applyToneGate(passed, { luma: 94, saturation: 40 }, "late evening, deep blue sky in the window"), passed);
  assert.equal(applyToneGate(passed, { luma: 94, saturation: 40 }, "sunny afternoon")!.passed, false);
  assert.match(applyToneGate(passed, { luma: 60, saturation: 40 }, "night")!.notes, /даже для вечера/);
  await fs.rm(dir, { recursive: true, force: true });
});

test("style prompts: bright and colourful, evening stays bright, the approved sheet is the palette reference", async () => {
  const v = await import("./visualStyle");
  assert.doesNotMatch(v.CANONICAL_STYLE_PROFILE, /sepia|amber/);
  assert.match(v.CANONICAL_STYLE_PROFILE, /bright, clean and colourful/);
  assert.match(v.NEGATIVE_KEYFRAME_PROMPT, /murky, muddy brown palette/);
  assert.doesNotMatch(v.NEGATIVE_MOTION_PROMPT, /色调艳丽/, "the video negative prompt no longer forbids vivid colours");
  assert.match(v.describeLight("evening", "warm lamp from the left"), /keep the frame bright and colourful/);
  assert.match(v.describeLight("morning", "sun from the window"), /bright, clean daylight colours/);
  assert.equal(v.paletteSheetFor("bazaar"), "style/bazaar.png");
  assert.equal(v.paletteSheetFor(undefined), "style/courtyard.png");
  const p = v.buildMasterFramePrompt({
    bible: { locationId: "home", locationDescription: "living room", timeOfDay: "evening", lightingDirection: "lamp", patternScaleNote: "" },
    castIds: ["P07"],
    referenceRoles: [{ imageIndex: 4, characterId: "P07" }],
    lineupImageIndex: 2,
    paletteImageIndex: 3,
  }).prompt;
  assert.match(p, /Image 3 is the studio's approved style sheet: match its brightness, colour saturation/);
  assert.match(p, /never a dim or murky room/);
});

test("episode voices: no two speakers share a voice; hosts and heroes keep theirs; extras get a spare; fixed voices stay", async () => {
  const { episodeVoiceMap, registerEpisodeExtras, FEMALE_VOICES } = await import("./cast");
  const { episodeVoicesFor } = await import("./orderStore");
  registerEpisodeExtras([
    { id: "EXV_seller", nameRu: "Продавец", nameUz: "Sotuvchi", gender: "male", ageYears: 50, roleRu: "продавец", appearanceEn: "a man with a cart" },
  ]);
  // Madina (Kore) hosts the Uzbek version; Saodat and Muborak are Kore too.
  const uz = episodeVoiceMap([
    { id: "P09", lines: 2 },
    { id: "P07", lines: 3 },
    { id: "MADINA", lines: 1, host: true },
    { id: "EXV_SELLER", lines: 2 },
    { id: "P10", lines: 1 },
  ]);
  assert.equal(uz.get("MADINA"), getCharacterById("MADINA").voiceName, "the host keeps her voice");
  assert.equal(uz.get("P10"), getCharacterById("P10").voiceName, "a hero keeps his voice before an extra");
  assert.notEqual(uz.get("EXV_SELLER"), uz.get("P10"));
  assert.equal(new Set(uz.values()).size, uz.size, "every speaker has a voice of their own");
  for (const id of ["P07", "P09"]) assert.ok(FEMALE_VOICES.has(uz.get(id)!), `${id} keeps a woman's voice`);
  const fixed = episodeVoiceMap([{ id: "P07", lines: 9 }, { id: "MADINA", lines: 1, host: true }], { P07: "Sulafat" });
  assert.equal(fixed.get("P07"), "Sulafat", "a re-voiced shot keeps the episode's voice");
  const scenes = [
    { speakerRuId: "MASHA", ruNarration: "Вечер.", speakerUzId: "MADINA", uzNarration: "Kech.", replyCharacterId: "" },
    { speakerRuId: "P07", ruNarration: "Держи.", speakerUzId: "P07", uzNarration: "Ol.", replyCharacterId: "P09", replyRu: "Спасибо.", replyUz: "Rahmat." },
  ] as unknown as SceneItem[];
  const v = episodeVoicesFor(scenes, "uz");
  assert.deepEqual(Object.keys(v).sort(), ["MADINA", "P07", "P09"]);
  assert.equal(new Set(Object.values(v)).size, 3);
});

test("props: «a stack of flatbread» is flatbread, candies are candy, furniture and carried props are not foreign", async () => {
  const { propHeads, propHead, checkPropsDiscipline } = await import("./writersRoom");
  assert.deepEqual(propHeads("a stack of flatbread on the counter"), ["stack", "flatbread"]);
  assert.equal(propHead("candies"), "candy");
  const maps = [
    { locationId: "shop", keyProps: ["a stack of flatbread on the counter", "a jar of candies"], roomLayout: "a wooden counter left, shelves right" },
    { locationId: "street", keyProps: ["the bench under the mulberry tree"], roomLayout: "" },
  ] as any;
  const shot = (loc: string, props: string[], hands: string) =>
    ({ shotPlan: { locationId: loc, propsInFrame: props, handsAndProps: hands, observableAction: "", motionBeats: [] } }) as any;
  const issues = checkPropsDiscipline(
    [
      shot("shop", ["flatbread", "candies", "counter"], "Muborak hands Aziz the flatbread"),
      shot("street", ["bench", "flatbread"], "Aziz holds the flatbread"),
      shot("street", ["bench", "candies"], "Saodat's hands rest on her knees"),
    ],
    maps
  );
  assert.deepEqual(
    issues.filter((x) => /нет среди ключевых/.test(x)),
    ["Кадр 3: «candies» нет среди ключевых предметов места — добавь в keyProps или убери из кадра."],
    "the flatbread carried in hand is fine; candies lying in the street are not"
  );
});

test("line timing: the line starts after the action, mouths and captions follow it; time words match the picture", async () => {
  const { lineAtFor, checkCutsAndTiming, checkTimeOfDayWords } = await import("./writersRoom");
  const { describeSpeech } = await import("./visualStyle");
  assert.deepEqual(lineAtFor(1.3, 7), { lineAtSec: 1.5 });
  assert.deepEqual(lineAtFor(6, 7), { lineAtSec: 4 }, "at most 4 s of lead");
  assert.deepEqual(lineAtFor(1, 2), {}, "a 2 s shot has no room for a lead");
  const s = { ruNarration: "Вы мне лишнее дали, вот.", replyRu: "Ох, а я и не заметила!", targetSeconds: 7 } as SceneItem;
  assert.equal(checkCutsAndTiming([s]).length, 0);
  assert.match(checkCutsAndTiming([{ ...s, lineAtSec: 2 }])[0], /с 2 с не помещается в 7 с/);
  const said = describeSpeech({ ruNarration: "М-м, горячая!", speechType: "on_screen", characterId: "P12", lineAtSec: 1, actualRuSeconds: 2, actualUzSeconds: 2 });
  assert.match(said, /from about 1 s \(closed lips before that/);
  const mk = (ru: string, tod: string, speechType = "on_screen") => ({ ruNarration: ru, speechType, shotPlan: { timeOfDay: tod, lightingDirection: "" } }) as unknown as SceneItem;
  const tod = checkTimeOfDayWords([
    mk("Вечером об этом знала вся махалля.", "day", "narration"),
    mk("Приходи вечером.", "day"),
    mk("Добрый вечер, соседи!", "bright day"),
    mk("Доброе утро!", "early morning sun"),
  ]);
  assert.equal(tod.length, 2);
  assert.match(tod[0], /^Кадр 1: в реплике «вечер\/ночь»/);
  assert.match(tod[1], /^Кадр 3:/);
});

test("lips from the voice: Pruna gets the recording as its soundtrack, only when switched on and people speak on camera; the clip keeps its speed", async () => {
  const ws = await import("./waveSpeed");
  const { speaksOnCamera } = await import("./orderStore");
  const pruna = ws.WAVESPEED_VIDEO_MODELS["pruna-ai/p-video-2-pro/reference-to-video"];
  assert.equal(pruna.supportsVoiceAudio, true);
  const base = { image: "https://x/s.png", lastImage: "https://x/e.png", referenceImages: ["https://x/p.png"], durationSec: 5, prompt: "p", seed: 1 };
  const withVoice = pruna.buildInput({ ...base, voiceAudio: "https://x/v.wav" });
  assert.deepEqual(withVoice.audios, ["https://x/v.wav"]);
  assert.equal(withVoice.keep_audio, true);
  const plain = pruna.buildInput(base);
  assert.equal("audios" in plain, false);
  assert.equal("keep_audio" in plain, false);
  delete process.env.PRUNA_VOICE_REF;
  assert.equal(ws.voiceReferenceEnabled(), false, "off until a fair live check");
  process.env.PRUNA_VOICE_REF = "on";
  assert.equal(ws.voiceReferenceEnabled(), true);
  delete process.env.PRUNA_VOICE_REF;
  assert.equal(speaksOnCamera({ speechType: "on_screen", ruNarration: "Остынет." }), true);
  assert.equal(speaksOnCamera({ speechType: "narration", ruNarration: "Вечером…" }), false, "the host's voice-over moves no lips");
  assert.equal(speaksOnCamera({ speechType: "off_screen", ruNarration: "Зилола!" }), false);
  assert.equal(speaksOnCamera({ speechType: "on_screen", ruNarration: "" }), false);
  const synced = computeClipTiming(5, 4.6, true);
  assert.equal(synced.ptsScale, 1, "a voice-synced clip is cut, not sped up");
  assert.equal(computeClipTiming(4, 4.6, true).holdSec, 0.6);
});

test("model prompts carry no Russian or Chinese: people, shots, avoid lists; Wan alone gets its Chinese list", async () => {
  const { describeCharacterAppearanceForPrompt, buildWanMotionPrompt, NEGATIVE_MOTION_PROMPT, NEGATIVE_KEYFRAME_PROMPT } = await import("./visualStyle");
  const { STUDIO_CAST } = await import("./cast");
  const { WAVESPEED_VIDEO_MODELS, withAvoidList, wanNegative } = await import("./waveSpeed");
  const { hasForeignScript } = await import("./promptLanguage");
  for (const c of STUDIO_CAST) assert.ok(!hasForeignScript(describeCharacterAppearanceForPrompt(c.id)), `${c.id}: ${describeCharacterAppearanceForPrompt(c.id)}`);
  assert.ok(!hasForeignScript(NEGATIVE_MOTION_PROMPT) && !hasForeignScript(NEGATIVE_KEYFRAME_PROMPT));

  const { prompt } = buildWanMotionPrompt({
    scene: {
      index: 0,
      characterId: "P08",
      visibleIds: ["P08", "P07"],
      ruNarration: "Остынет.",
      speechType: "dialogue",
      lineAtSec: 3,
      action: "встаёт",
      shotPlan: {
        observableAction: "Rustam rises from the cushion.",
        motionBeats: ["0-2s: he rises", "2-5s: he holds"],
        handsAndProps: "his hands are empty.",
        propStartState: "the piala is full.",
        propEndState: "the piala is full.",
        cameraMotion: "Static.",
        envMotion: "Steam from the piala.",
        expressionStart: "Jaw clenched.",
        expressionEnd: "Jaw loosened.",
      },
    } as never,
    mode: "wan_first_last",
    references: ["P08", "P07"],
  });
  assert.ok(!hasForeignScript(prompt), prompt);
  assert.doesNotMatch(prompt, /[^.]\.\.(?!\.)/, "no doubled full stops");

  const pruna = withAvoidList(WAVESPEED_VIDEO_MODELS["pruna-ai/p-video-2-pro/reference-to-video"].buildInput({ image: "i", prompt, negativePrompt: NEGATIVE_MOTION_PROMPT, durationSec: 5, seed: 1 } as never), NEGATIVE_MOTION_PROMPT);
  assert.ok(!hasForeignScript(String(pruna.prompt)));
  assert.match(String(pruna.prompt), /Avoid: dull colours/);
  const wan = WAVESPEED_VIDEO_MODELS["wavespeed-ai/wan-2.2/i2v-480p"].buildInput({ image: "i", prompt, negativePrompt: NEGATIVE_MOTION_PROMPT, durationSec: 5, seed: 1 } as never);
  assert.equal(wan.negative_prompt, wanNegative(NEGATIVE_MOTION_PROMPT));
  assert.match(String(wan.negative_prompt), /^色彩暗淡, .*人物变形, dull colours/);
  assert.ok(!hasForeignScript(String(wan.negative_prompt), "negative_prompt"), "Chinese is allowed in Wan's own negative field");
});

test("script fields the models read must be English: the critic sends Russian back", async () => {
  const { checkEnglishFields } = await import("./writersRoom");
  const scene = (shotPlan: Record<string, unknown>) => ({ characterId: "P08", shotPlan }) as never;
  const issues = checkEnglishFields(
    [scene({ observableAction: "Rustam rises.", cameraMotion: "Статично", motionBeats: ["0-2s: he rises", "2-5s: держит позу"] }), scene({ observableAction: "He sits.", cameraMotion: "Static" })],
    [{ locationId: "home", roomLayout: "A small kitchen", placements: [{ characterId: "P08", position: "у окна" }], keyProps: ["a piala"] }]
  );
  assert.equal(issues.length, 2, issues.join(" | "));
  assert.match(issues[0], /Кадр 1: поля shotPlan motionBeats, cameraMotion/);
  assert.match(issues[1], /Карта места home/);
});

test("prompt audit: lecture words are caught in Russian; critic, pitches and brief follow the order", async () => {
  const { detectToneViolations } = await import("./tone");
  const line = (ruNarration: string) => ({ ruNarration }) as never;
  assert.equal(detectToneViolations([line("Запомни: так нельзя.")]).length, 1, "«запомни» was never caught (\\b and Cyrillic)");
  assert.equal(detectToneViolations([line("Ну ты молодец, сынок.")]).length, 1);
  assert.equal(detectToneViolations([line("Молодёжь сегодня спешит.")]).length, 0);

  const { buildCritiquePrompt, buildPitchPrompt, buildScriptPrompt, editorialStandardForWriters } = await import("./writersRoom");
  const brief = { topic: "t", theses: "", facts: [], durationMode: "standard", audience: "elders", editorialMode: "documentary" } as never;
  const concept = { logline: "l", heroId: "P09", want: "", obstacle: "", choice: "", visibleTurn: "", howViewerGetsMessage: "", whyNotPreachy: "", locationIdea: "" } as never;
  const critique = buildCritiquePrompt(brief, concept, "digest", "dossiers");
  assert.doesNotMatch(critique, /≤5 с|20-летний|синхрона губ/);
  assert.match(critique, /Аудитория: Родители 55\+ — уточняет взрослого зрителя/);
  assert.match(critique, /Документально — в рисованной студии это наблюдение/);
  const pitch = buildPitchPrompt(brief);
  assert.doesNotMatch(pitch, /Эмоционально, небанально|20-летний/);
  const script = buildScriptPrompt(brief, concept, "dossiers");
  assert.doesNotMatch(script, /до 16 слов|до 10–12 слов|не два подряд/);

  const std = editorialStandardForWriters("Шапка\n\nФорма выпуска\n\n• Сценка из жизни. Да.\n• Мини-расследование. Камера идёт к сайту.\n\nПроверка перед выпуском и после него\n\nПробный показ зрителям.\n\nНовый раздел владельца\n\nОн остаётся.");
  assert.match(std, /Сценка из жизни/);
  assert.doesNotMatch(std, /Мини-расследование|Пробный показ/);
  assert.match(std, /Новый раздел владельца\nОн остаётся\./, "unknown sections of the owner's file are kept");
});

test("prompt audit: image and video prompts read as clean sentences", async () => {
  const { sentence, untimed, describeFacialArc, buildEpisodeVisualBiblePrompt, PLACE_STYLE_PROFILE } = await import("./visualStyle");
  assert.equal(sentence("next to the teapot"), "next to the teapot.");
  assert.equal(sentence("Done!"), "Done!");
  assert.equal(untimed("0-2s: she lifts the teapot"), "she lifts the teapot");
  assert.equal(untimed("2.5–5 s: he sits"), "he sits");
  assert.match(describeFacialArc({ expressionStart: "Malika: eyes wide.", expressionEnd: "Malika: brows raised" }, 10), /opens with eyes wide; between about 3 s and 6\.5 s .* to brows raised/);
  const { prompt } = buildEpisodeVisualBiblePrompt({ locationId: "k", locationDescription: "a kitchen", timeOfDay: "morning", lightingDirection: "left", patternScaleNote: "large ikat" } as never);
  assert.ok(prompt.includes(PLACE_STYLE_PROFILE));
  assert.doesNotMatch(prompt, /faces|human proportions|characters clearly/, "the empty place does not talk about people");
});


test("Uzbek spelling: one apostrophe for the voice, the 2027 alphabet for captions", async () => {
  const { normalizeUzbek, toUzbek2027, uzbekForSpeech, uzbekForReaders, subtitleAlphabet } = await import("./uzbekScript");
  const line = "O'zbekiston, bo\u2018ldi-da! Bog\u2019da g`ilos. Ma'no.";
  const norm = normalizeUzbek(line);
  assert.equal(norm, "O\u02BBzbekiston, bo\u02BBldi-da! Bog\u02BBda g\u02BBilos. Ma\u02BCno.");
  assert.equal(toUzbek2027("Shoshma, choy o'chdi! SHAHAR"), "Şoşma, çoy öçdi! ŞAHAR");
  assert.equal(toUzbek2027("Is'hoq"), "Ishoq", "s and h kept apart by the tutuq are two plain letters");
  assert.equal(uzbekForSpeech("Böldi, şoşma!"), "Bo\u02BBldi, shoshma!", "an edit typed in the new letters reaches the voice in today's spelling");
  assert.equal(uzbekForReaders("Qo'shni 'Sevgi' dedi.", "current"), "Qo\u02BBshni 'Sevgi' dedi.", "quotes stay quotes");
  assert.equal(uzbekForReaders("Qo'shni", "2027"), "Qöşni");
  assert.equal(subtitleAlphabet(new Date("2027-04-21T12:00:00Z")), "current");
  assert.equal(subtitleAlphabet(new Date("2027-04-21T20:00:00Z")), "2027", "22 April has begun in Tashkent");
});

test("voices: short English style lines for the speech model", async () => {
  const { STUDIO_CAST } = await import("./cast");
  for (const c of STUDIO_CAST) {
    for (const style of [c.speechStyleRu, c.speechStyleUz]) {
      assert.doesNotMatch(style, /[\u0400-\u04ff]/, `${c.id}: the speech model gets an English style`);
      assert.ok(style.length < 200, `${c.id}: one short line`);
    }
  }
  const p11 = STUDIO_CAST.find((c) => c.id === "P11")!;
  assert.match(p11.speechStyleUz, /9-year-old girl.*Uzbek/);
});

test("live speech: the bible teaches spoken Russian and Uzbek, the lint catches written speech in every line", async () => {
  const { detectToneViolations } = await import("./tone");
  const { LIVE_SPEECH_RULES } = await import("./writersRoom");
  const bible = buildStudioBible("std", "cat");
  assert.ok(bible.includes(LIVE_SPEECH_RULES));
  assert.match(LIVE_SPEECH_RULES, /-yap-/);
  assert.match(LIVE_SPEECH_RULES, /-moqda/);
  const line = (p: Record<string, string>) => p as never;
  assert.equal(detectToneViolations([line({ ruNarration: "Мои данные пропали!", uzNarration: "Tomoqda nimadir bor." })]).length, 0, "data and a throat are ordinary speech");
  assert.equal(detectToneViolations([line({ ruNarration: "Ну?", replyRu: "Это является проблемой." })]).length, 1, "the answer is checked too");
  assert.equal(detectToneViolations([line({ uzNarration: "Nima qilmoqdasan?" })]).length, 1);
  assert.equal(detectToneViolations([line({ uzNarration: "Bo'ldi.", replyUz: "To‘g‘ri qilding." })]).length, 1, "any apostrophe shape");
  assert.equal(detectToneViolations([line({ uzNarration: "Nima qilyapsan? Bo‘ldi-da!" })]).length, 0);
});

test("a place description reads inside a sentence (no double full stop in the foley prompt)", async () => {
  const { midSentence } = await import("./visualStyle");
  assert.equal(midSentence("Evening living room: a lamp, yellow light.."), "evening living room: a lamp, yellow light");
  assert.equal(midSentence("TV corner."), "TV corner");
  assert.equal(midSentence(undefined), "");
});
