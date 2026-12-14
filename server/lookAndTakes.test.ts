import "./legacyStudioMode.js";
/**
 * The 2D/3D look switch, the animation director's text rules and the
 * best-of-N rules (takes, slots, the part that goes on screen). No network.
 */
import test from "node:test";
import assert from "node:assert/strict";
import type { SceneItem, ShotPlan } from "./types";

function plan(over: Partial<ShotPlan> = {}): ShotPlan {
  return {
    participants: ["P10", "P12"],
    locationId: "courtyard",
    locationDescription: "mahalla courtyard with a tapchan under a grapevine",
    timeOfDay: "late afternoon",
    lightingDirection: "warm sun from the left",
    patternScaleNote: "",
    isNewLocation: false,
    shotSize: "medium",
    observableAction: "Anvar leans forward and shows a flick of the wrist",
    propStartState: "",
    propEndState: "",
    cameraMotion: "locked",
    envMotion: "",
    recommendedWanMode: "wan_fast",
    ...over,
  };
}

function scene(over: Partial<SceneItem> = {}, shot: Partial<ShotPlan> = {}): SceneItem {
  return {
    index: 0,
    characterId: "P10",
    characterNameRu: "Анвар",
    characterNameUz: "Anvar",
    visibleIds: ["P10", "P12"],
    speakerRuId: "P10",
    speakerUzId: "P10",
    speechType: "on_screen",
    settingSheet: "courtyard",
    sceneTitleRu: "",
    sceneTitleUz: "",
    visualDirection: "",
    action: "",
    emotionBefore: "",
    emotionAfter: "",
    soundEvent: "",
    ruNarration: "Не плечом. Запястьем — щёлк!",
    uzNarration: "Yelkadan emas. Bilakdan — chirt!",
    ruSubtitle: "",
    uzSubtitle: "",
    targetSeconds: 4,
    shotPlan: plan(shot),
    ...over,
  } as SceneItem;
}

test("look: every prompt builder follows the order's look; 2D stays the default", async () => {
  const look = await import("./look");
  const vs = await import("./visualStyle");
  assert.equal(look.currentLook(), "2d");
  assert.equal(vs.styleProfile(), vs.CANONICAL_STYLE_PROFILE);
  assert.match(vs.negativeKeyframePrompt(), /photorealistic 3D/, "2D forbids 3D");
  const s = scene();
  const master2d = vs.buildMasterFramePrompt({ bible: { locationId: "courtyard", locationDescription: "yard", timeOfDay: "day", lightingDirection: "left", patternScaleNote: "" } as never, castIds: ["P10", "P12"], referenceRoles: [] });
  assert.match(master2d.prompt, /wide 2D hand-drawn frame/);

  look.withLook("3d", () => {
    assert.equal(look.currentLook(), "3d");
    assert.match(vs.styleProfile(), /^Ultra-realistic 3D animated feature film still/);
    assert.match(vs.negativeKeyframePrompt(), /cel shading, ink outlines/, "3D forbids the flat drawing");
    assert.doesNotMatch(vs.negativeKeyframePrompt(), /photorealistic 3D/);
    assert.match(vs.negativeMotionPrompt(), /2D drawing/);
    assert.equal(vs.paletteSheetFor("bazaar"), "style/3d/bazaar.png");
    assert.equal(vs.paletteSheetFor("family"), "style/3d/courtyard.png");
    const master3d = vs.buildMasterFramePrompt({ bible: { locationId: "courtyard", locationDescription: "yard", timeOfDay: "day", lightingDirection: "left", patternScaleNote: "" } as never, castIds: ["P10", "P12"], referenceRoles: [] });
    assert.match(master3d.prompt, /wide realistic 3D-rendered frame/);
    assert.doesNotMatch(master3d.prompt, /2D|hand-drawn|ink outline/);
    const motion = vs.buildWanMotionPrompt({ scene: s, mode: "wan_fast" });
    assert.match(motion.prompt, /^Realistic 3D animated film/);
    assert.doesNotMatch(motion.prompt, /ink outlines|line style/);
    assert.equal(look.soundMedium(), "a realistic 3D animated film");
  });
  assert.equal(look.currentLook(), "2d", "the look ends with the order's run");
});

test("look: a 3D order never takes a 2D portrait in place of a missing 3D one", async () => {
  const look = await import("./look");
  const cast = await import("./cast");
  assert.match(cast.getCharacterImageDiskPath("P10"), /cast\/references\/P10\.png$/);
  look.withLook("3d", () => {
    if (look.fileReady(look.portrait3dPath("P10"))) {
      assert.match(cast.getCharacterImageDiskPath("P10"), /cast\/references_3d\/P10\.png$/);
    } else {
      assert.throws(() => cast.getCharacterImageDiskPath("P10"), /3D-портрет героя Анвар \(P10\) ещё не сделан/);
    }
    // The source of the 3D twin is always the approved 2D portrait.
    assert.match(cast.getCharacter2dPortraitPath("P10"), /cast\/references\/P10\.png$/);
  });
  const p = look.buildPortrait3dPrompt("Anvar");
  assert.match(p.prompt, /same age, face shape, eyes/);
  assert.match(p.prompt, /Exactly one person/);
  assert.doesNotMatch(p.prompt, /Who this is|Correction/);
  const vs = await import("./visualStyle");
  const p2 = look.buildPortrait3dPrompt("Anvar", { appearance: vs.describeCharacterAppearanceForPrompt("P10"), fixEn: "Keep the silver moustache thick." });
  assert.match(p2.prompt, /Who this is: Anvar \(70-year-old retired bus driver\): silver moustache, dark square skullcap/);
  assert.match(p2.prompt, /recognises him at once/);
  assert.match(p2.prompt, /Correction after the previous attempt: Keep the silver moustache thick\./);
  const r = look.buildRestyleFramePrompt({ people: [{ imageIndex: 2, name: "Anvar" }, { imageIndex: 3, name: "Aziz" }], hasPlaceSample: true, placeSampleIndex: 4 });
  assert.match(r.prompt, /same camera position, framing and lens, the same people in the same places/);
  assert.match(r.prompt, /Anvar \(image 2\), Aziz \(image 3\)/);
  assert.match(r.prompt, /Image 4 shows how this kind of place looks in 3D/);
});

test("animation director: short, English, positive; the code adds only the order of the references", async () => {
  const d = await import("./animationDirector");
  const good =
    "Anvar, the old man seated on the right, leans toward Aziz and speaks, his mouth moving with the words. At 1 s he lifts his right hand and flicks the wrist once, sharply. Aziz watches his hand closely, lips closed. Anvar settles back and smiles. The camera stays still.";
  assert.deepEqual(d.motionPromptIssues(good), []);
  assert.match(d.motionPromptIssues("Анвар встаёт").join(), /кириллица/);
  assert.match(d.motionPromptIssues("He stands up.").join(), /слишком коротко/);
  assert.match(d.motionPromptIssues(`${good} His feet do not slide.`).join(), /запрет «not»/);
  assert.match(d.motionPromptIssues(`${good} It isn't fast.`).join(), /запрет/);
  const composed = d.composeDirectedPrompt({ motion: good, hasEndFrame: false, references: ["master", "P10", "P12"] });
  assert.ok(composed.startsWith(good));
  assert.match(composed, /Reference images in order: 1 — master shot of this room \(places and sizes\); 2 — Anvar; 3 — Aziz\.$/);
  assert.doesNotMatch(composed, /opening keyframe/, "no end frame: nothing about the last frame");
  assert.match(d.composeDirectedPrompt({ motion: good, hasEndFrame: true, references: [] }), /ending keyframe is the last frame/);

  const prompt = d.buildDirectorPrompt({ scene: scene(), hasEndFrame: false, clipSeconds: 5, onScreenSeconds: 3 });
  assert.match(prompt, /лучший отрезок ~3,0 с/);
  assert.match(prompt, /Only Anvar .*speaks/);
  assert.match(prompt, /Anvar — Анвар, 70-year-old retired bus driver/);
  assert.match(prompt, /рот двигается естественно в такт словам/);
  assert.match(prompt, /вставание — наклон вперёд, упор руками, выпрямление на месте/);
  const wide = d.buildDirectorPrompt({ scene: scene({}, { shotSize: "wide" }), hasEndFrame: true, clipSeconds: 5, onScreenSeconds: 5 });
  assert.match(wide, /лица маленькие: играй телом/);
  assert.match(wide, /прийти точно в конечный кадр/);
  // Places come from the frames: a slide the frames do not show was played as standing up (live, «Половина очка», plan 5).
  assert.match(wide, /Места людей задают начальный и конечный кадры/);
  assert.match(wide, /остаётся на месте/);
  assert.doesNotMatch(prompt, /Места людей задают/, "no frames to hold on to, no rule");
});

test("takes, slots and the part on screen", async () => {
  const store = await import("./orderStore");
  const gp = await import("./geminiPipeline");
  const vs = await import("./visualStyle");
  const speaking = scene();
  const holding = scene({ ruNarration: "", speechType: "narration" }, { observableAction: "Anvar holds still, watching the top spin" });
  const offScreen = scene({ speechType: "off_screen" }, { observableAction: "the top spins on the packed earth" });
  const prev = process.env.WAVESPEED_TAKES;
  const prevQuality = process.env.STUDIO_QUALITY;
  try {
    delete process.env.WAVESPEED_TAKES;
    delete process.env.STUDIO_QUALITY;
    assert.equal(store.takesFor(speaking, {}), 1, "draft profile: one take while the studio is in tests");
    process.env.STUDIO_QUALITY = "standard";
    assert.equal(store.takesFor(speaking, {}), 3, "best of three in the standard profile");
    assert.equal(store.takesFor(holding, {}), 1, "a held pose without a line: one take");
    assert.equal(store.takesFor(offScreen, {}), 3, "motion with a line over it: several takes");
    assert.equal(store.takesFor(speaking, { clipTakes: 2 }), 2);
    process.env.WAVESPEED_TAKES = "2";
    assert.equal(store.takesFor(speaking, {}), 2);
    assert.equal(store.takesFor(speaking, { clipTakes: 9 }), 4, "never more than four");
  } finally {
    if (prev === undefined) delete process.env.WAVESPEED_TAKES;
    else process.env.WAVESPEED_TAKES = prev;
    if (prevQuality === undefined) delete process.env.STUDIO_QUALITY;
    else process.env.STUDIO_QUALITY = prevQuality;
  }
  const pruna = { visualProvider: "wavespeed" as const, videoModel: "pruna-ai/p-video-2-pro/reference-to-video" };
  assert.equal(vs.needsEndFrame(speaking), false);
  assert.equal(store.slotMinSeconds(pruna, speaking), 0, "a free shot may be shorter than the clip");
  const posed = scene({}, { recommendedWanMode: "wan_first_last" });
  assert.equal(vs.needsEndFrame(posed), true);
  assert.equal(store.slotMinSeconds(pruna, posed), 5, "a shot that ends on a drawn frame lasts the whole clip");
  assert.equal(store.slotMinSeconds({ visualProvider: "gradio" }, posed), 0);

  assert.deepEqual(gp.clampSegment(1.2, 3, 5), { startSec: 1.2, endSec: 4.2 });
  assert.deepEqual(gp.clampSegment(4.5, 3, 5), { startSec: 2, endSec: 5 });
  assert.deepEqual(gp.clampSegment(-1, 3, 5), { startSec: 0, endSec: 3 });
  assert.deepEqual(gp.clampSegment(Number.NaN, 6, 5), { startSec: 0, endSec: 5 }, "a slot longer than the clip takes all of it");
});

test("portrait props: said out loud as absent unless the shot uses them", async () => {
  const vs = await import("./visualStyle");
  const duel = await import("./styleDuel");
  const look = await import("./look");
  // Anvar's newspaper is not in «Щёлк»; Aziz's spinning top is.
  const out = vs.describePortraitPropsLeftOut(["P10", "P12"], ["a small painted wooden spinning top with a white cord"]);
  assert.match(out, /no folded newspaper \(the one Anvar holds in the portrait\)/);
  assert.doesNotMatch(out, /spinning top/);
  assert.equal(vs.describePortraitPropsLeftOut(["P10"], "Anvar unfolds a newspaper"), "", "a shot that uses the prop keeps it");
  assert.equal(vs.describePortraitPropsLeftOut(["P11"]), "", "no portrait prop, nothing to say");
  // Every frame of the duel and its master frame say it.
  const { scenes, sceneMaps } = duel.buildDuelScript();
  const bible = { locationDescription: "courtyard", timeOfDay: "day", lightingDirection: "from the left" } as never;
  for (const [i, scene] of scenes.entries()) {
    const p = vs.buildShotFromMasterPrompt({ scene, bible, referenceRoles: [], castIds: ["P10", "P12"] }).prompt;
    assert.match(p, /no folded newspaper/, `shot ${i + 1}`);
  }
  const master = vs.buildMasterFramePrompt({ bible, map: sceneMaps[0], castIds: ["P10", "P12"], referenceRoles: [] }).prompt;
  assert.match(master, /no folded newspaper/);
  assert.match(look.buildRestyleFramePrompt({ people: [{ imageIndex: 2, name: "Anvar" }], hasPlaceSample: false }).prompt, /Objects come only from image 1/);
});
