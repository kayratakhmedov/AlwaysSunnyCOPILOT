import { FEMALE_VOICES, getCharacterById, getEpisodeExtra } from "./cast.js";
import { endFramesOn } from "./studioMode.js";
import { NEGATIVE_KEYFRAME_3D, NEGATIVE_MOTION_3D, PLACE_3D_PROFILE, STYLE_3D_PROFILE, currentLook, frameMedium } from "./look.js";
import { EMOTION_EN, VIEW_EN, type PackEmotion, type PackView } from "./castPack.js";
import type {
  SceneMap,
  EpisodeVisualBible,
  ResolvedWanMode,
  SceneItem,
  SettingSheetId,
  ShotPlan,
  WanMode,
} from "./types.js";

export const STYLE_PROFILE_VERSION = "sunny-2d-canon-v1";

/**
 * The studio's look, written from its approved sheets (style/*.png), not from
 * memory. The earlier wording ("sepia-brown", "evening amber", "paper grain")
 * produced frames half as bright as the sheets (mean luma ≈ 80 against ≈ 160)
 * and a muddy brown palette; the sheets are bright, clean and colourful.
 */
export const CANONICAL_STYLE_PROFILE =
  "Modern Uzbekistan 2D hand-drawn animation illustration as in the studio's approved sheets: bright, clean and colourful, natural human proportions, confident dark warm-brown ink outlines, flat saturated colours with crisp two-tone cel shading, vivid complementary accents (teal, pomegranate red, saffron orange, sky blue, leaf green), strong ikat and textile patterns, faint paper texture, high-key lighting with well-lit faces, characters clearly separated from the background, grounded contact shadows. Never dim, murky, hazy or brownish-monochrome.";

/**
 * The same look for a place with nobody in it. The full profile speaks of
 * "natural human proportions", "well-lit faces" and "characters clearly
 * separated", which the empty-room prompt then contradicted ("ZERO people").
 */
export const PLACE_STYLE_PROFILE =
  "Modern Uzbekistan 2D hand-drawn animation background as in the studio's approved sheets: bright, clean and colourful, confident dark warm-brown ink outlines, flat saturated colours with crisp two-tone cel shading, vivid complementary accents (teal, pomegranate red, saffron orange, sky blue, leaf green), strong ikat and textile patterns, faint paper texture, high-key lighting, grounded shadows. Never dim, murky, hazy or brownish-monochrome.";

/** Approved sheet that shows the studio's palette and rendering (passed as a reference image). */
export function paletteSheetFor(settingSheet: string | undefined): string {
  if (currentLook() === "3d") return `style/3d/${settingSheet === "bazaar" ? "bazaar" : "courtyard"}.png`;
  const id = ["courtyard", "bazaar", "leads", "study", "work", "family"].includes(settingSheet ?? "") ? settingSheet : "courtyard";
  return `style/${id}.png`;
}

/**
 * An end frame only where the plan needs one: a pose or a prop state that
 * must be reached (the writers' recommendedWanMode). Elsewhere the model
 * moves freely; a forced end frame made the moonwalk of the 2026-12-03 test.
 */
export function needsEndFrame(scene: SceneItem): boolean {
  // One start frame only (owner, 2026-12-14): no interpolation jumps. STUDIO_END_FRAMES=on brings them back.
  if (!endFramesOn()) return false;
  return (scene.shotPlan ?? buildDefaultShotPlan(scene)).recommendedWanMode === "wan_first_last";
}

/**
 * Evening and night scenes stay bright: the approved evening bazaar sheet has
 * a deep blue sky, glowing bulbs and saturated colours, not a dark room.
 */
export function describeLight(timeOfDay: string, lightingDirection: string): string {
  const dark = /evening|night|dusk|dark|lamp|candle|вечер|ноч|сумер/i.test(`${timeOfDay} ${lightingDirection}`);
  return dark
    ? `Light: ${timeOfDay}, ${lightingDirection} — but keep the frame bright and colourful: several warm light sources, well-lit faces, vivid clothes and textiles, deep blue evening tones in windows; never a dim or murky room.`
    : `Light: ${timeOfDay}, ${lightingDirection}; bright, clean daylight colours.`;
}

export const NEGATIVE_KEYFRAME_PROMPT =
  "frames, borders, split panels, polaroid border, card mat, collage, duplicate people, extra limbs, extra fingers, deformed hands, text, subtitles, watermark, signature, artist name, filename, logo, photorealistic 3D, anime chibi, dim, dark underexposed, murky, muddy brown palette, sepia monochrome, desaturated, washed out, haze";

// English for every model; the Wan adapter adds Wan's own Chinese list (waveSpeed.ts).
export const NEGATIVE_MOTION_PROMPT =
  "dull colours, grey gloomy picture, overexposed, blurry details, subtitles, watermark, signature, border, picture frame, extra fingers, badly drawn hands, deformed face, cluttered background, characters changing shape, 3D render, photorealistic, static image, frozen pose, only lips moving, only blinking, talking head, slow motion, morphing prop, extra people, camera zoom only";

/** The order's look (look.ts): the 2D texts above, or their 3D twins. */
export function styleProfile(): string {
  return currentLook() === "3d" ? STYLE_3D_PROFILE : CANONICAL_STYLE_PROFILE;
}
export function placeStyleProfile(): string {
  return currentLook() === "3d" ? PLACE_3D_PROFILE : PLACE_STYLE_PROFILE;
}
export function negativeKeyframePrompt(): string {
  return currentLook() === "3d" ? NEGATIVE_KEYFRAME_3D : NEGATIVE_KEYFRAME_PROMPT;
}
export function negativeMotionPrompt(): string {
  return currentLook() === "3d" ? NEGATIVE_MOTION_3D : NEGATIVE_MOTION_PROMPT;
}

export function sanitizePublicVisualPrompt(text: string): string {
  return text
    .replace(/\b[\w\-/]+\.(png|jpg|jpeg|json|mp4|wav|txt|md)\b/gi, "")
    .replace(/\b(MASHA|MADINA|P\d{2})\b/g, (m) => {
      try {
        return getCharacterById(m).nameUz;
      } catch {
        return m;
      }
    })
    .replace(/\s+/g, " ")
    // Script fields that end with a full stop met the template's own one.
    .replace(/([^.])\.\.(?!\.)/g, "$1.")
    .trim();
}

/**
 * The studio's people in English, for image and video models. The prompts
 * used to carry the Russian card text («Рустам (Столяр…): Тёмная тюбетейка…»)
 * inside English instructions, and the look included the props held in the
 * portraits (Anvar's and Muborak's newspaper, Rustam's tape measure), which
 * asked the model to «keep» an object the shot never had.
 */
const HERO_LOOK_EN: Record<string, { role: string; look: string; portraitProp?: string }> = {
  MASHA: { role: "host of the Russian channel", look: "wheat-blonde bob haircut, subtle freckles, teal-green dress with a large bold Uzbek ikat pattern, dark trousers", portraitProp: "a small notebook" },
  MADINA: { role: "host of the Uzbek channel", look: "long dark braided hair, expressive eyebrows, pomegranate-red striped chapan robe worn over a light dress" },
  P01: { role: "16-year-old schoolgirl", look: "two dark braids, plum tunic with a small print, straight dark trousers", portraitProp: "a black backpack" },
  P02: { role: "17-year-old schoolboy of sturdy build", look: "dark skullcap, light collared shirt with rolled-up sleeves", portraitProp: "sheets of drawings" },
  P03: { role: "21-year-old design student", look: "thin round glasses, low bun, long dress of colourful adras silk", portraitProp: "sketchbooks" },
  P04: { role: "23-year-old university student, tall", look: "short dark hair, light striped chapan over a T-shirt", portraitProp: "a blue shoulder bag" },
  P05: { role: "29-year-old seamstress", look: "dark hair gathered low, blue dress with a small floral print, terracotta apron", portraitProp: "scissors and threads" },
  P06: { role: "35-year-old literature teacher", look: "rectangular glasses, side parting, olive sleeveless nimcha vest over a light shirt", portraitProp: "a small dark notebook" },
  P07: { role: "43-year-old shopkeeper", look: "crimson adras dress, burgundy lozim trousers, hair gathered at the back of the head", portraitProp: "a folded newspaper" },
  P08: { role: "51-year-old carpenter", look: "dark skullcap, grey in his stubble, short quilted button-up work jacket", portraitProp: "a yellow tape measure" },
  P09: { role: "68-year-old retired kindergarten teacher", look: "floral headscarf, grey temples, velvet nimcha vest, floral dress", portraitProp: "a wicker basket" },
  P10: { role: "70-year-old retired bus driver", look: "silver moustache, dark square skullcap, long striped chapan with a green sash", portraitProp: "a folded newspaper" },
  P11: { role: "9-year-old schoolgirl", look: "two short braids with orange hair ties, coral adras tunic, blue lozim trousers, red sneakers" },
  P12: { role: "10-year-old schoolboy", look: "tousled dark hair, light yaktak shirt with dark trim, blue trousers", portraitProp: "a painted spinning top on a string" },
};

/** Just the name ("Anvar"), for a second mention after the full description. */
export function shortCharacterName(characterId: string): string {
  const id = characterId.trim().toUpperCase();
  return getEpisodeExtra(id)?.nameUz ?? getCharacterById(id).nameUz;
}

export function describeCharacterAppearanceForPrompt(characterId: string): string {
  const id = characterId.trim().toUpperCase();
  const extra = getEpisodeExtra(id);
  if (extra) {
    return `${extra.nameUz} (${extra.ageYears}-year-old ${extra.gender === "female" ? "woman" : "man"}): ${sanitizePublicVisualPrompt(extra.appearanceEn)}`;
  }
  const hero = getCharacterById(id);
  const en = HERO_LOOK_EN[id];
  if (!en) return `${hero.nameUz}: ${sanitizePublicVisualPrompt(hero.appearanceEn ?? hero.wardrobe)}`;
  const prop = en.portraitProp ? ` (the portrait also shows ${en.portraitProp}: not part of the outfit, it appears only when the shot lists it)` : "";
  return `${hero.nameUz} (${en.role}): ${en.look}${prop}`;
}

const RESULT_ACTION_RE =
  /мазок|крас|рису|кист|пиал|пиш|став|клад|переда|откры|закры|берет|берёт|подним|сгреб|убира|ремонт|измер|реж|налив|смеш|кле|paint|brush|stroke|piala|draw|write|hand|open|close|pick|place|pour|fix|wipe/i;

/**
 * Image models read "medium closeup" loosely; the first live keyframe came
 * back full body, so the hands and the prop were too small for a phone.
 */
// "baby bottle" is a prop, not a baby.
const INFANT_RE = /\b(infant|newborn|toddler|baby(?!\s*(?:bottle|food|monitor|powder|wipes|formula)))\b/i;

/**
 * An infant carried by a hero is part of the staging, not a cast member: the
 * people rule used to say "no children", so the image model would drop the
 * baby and the frame check would call it an extra person.
 */
export function carriedInfant(plan: Pick<ShotPlan, "handsAndProps">): boolean {
  // Only the hands-and-props staging says who is physically in the frame; a
  // hero who merely looks at the baby off-frame must not get one in his arms.
  return INFANT_RE.test(plan.handsAndProps ?? "");
}

function peopleRule(castNames: string[], plan: ShotPlan): string {
  const count = `Exactly ${castNames.length} ${castNames.length === 1 ? "person is" : "people are"} in the frame: ${castNames.join(" and ")}`;
  return carriedInfant(plan)
    ? `${count}, plus the infant held in their arms exactly as described in the staging below. Nobody else: no other children, no background figures, no partial faces at the edges.`
    : `${count}. Nobody else: no children, no background figures, no partial faces at the edges.`;
}

export function describeFraming(shotSize: ShotPlan["shotSize"]): string {
  switch (shotSize) {
    case "wide":
      return "Framing: wide shot, full body with the surrounding room visible.";
    case "medium":
      return "Framing: medium shot from the knees up; hands and the prop clearly visible.";
    case "medium_closeup":
      return "Framing: medium close-up from the chest up. The hands, the tool and the prop are large in the lower half of the frame; legs and feet are NOT visible.";
    case "closeup":
      return "Framing: close-up. The hands and the prop fill most of the frame; the face may be partly visible at the top edge.";
  }
}

export function buildDefaultShotPlan(scene: SceneItem, topic = ""): ShotPlan {
  if (scene.shotPlan) {
    return scene.shotPlan;
  }
  const combined = `${scene.action} ${scene.visualDirection} ${topic}`.toLowerCase();
  const isWorkshopTopic =
    combined.includes("мастерск") ||
    combined.includes("пиал") ||
    combined.includes("керам") ||
    combined.includes("гончар") ||
    combined.includes("workshop") ||
    scene.settingSheet === "work";

  const hasResultChange = RESULT_ACTION_RE.test(combined);

  return {
    participants:
      scene.visibleIds && scene.visibleIds.length > 0
        ? scene.visibleIds
        : [scene.characterId],
    locationId: isWorkshopTopic ? "workshop" : scene.settingSheet || "courtyard",
    locationDescription: isWorkshopTopic
      ? "Traditional Uzbek artisan craft workshop with wooden workbench, ceramic vessels on shelves, and sunlit window"
      : scene.settingSheet === "bazaar"
        ? "Warm evening Uzbek bazaar stall with pomegranates and hanging lamp"
        : "Sunny Uzbek mahalla courtyard with wooden tapchan under grapevine trellis",
    timeOfDay: scene.settingSheet === "bazaar" ? "warm evening dusk" : "warm golden daylight",
    lightingDirection: "soft directional sunlight from upper-left casting two-tone shadows",
    patternScaleNote: "bold medium-large Uzbek ikat and chapan stripes matching reference scale",
    isNewLocation: isWorkshopTopic,
    shotSize: hasResultChange ? "medium_closeup" : "medium",
    observableAction: sanitizePublicVisualPrompt(scene.action || scene.visualDirection),
    propStartState: hasResultChange
      ? "prop cleanly held/placed before the action begins"
      : "character in natural resting pose in environment",
    propEndState: hasResultChange
      ? "visible completed trace or changed prop position after the hand action"
      : "subtle natural posture shift and expressive reaction",
    cameraMotion: "locked calm camera, zero artificial zoom",
    envMotion: "subtle movement of fabric edge or chapan sleeve reacting to torso turn",
    recommendedWanMode: hasResultChange ? "wan_first_last" : "wan_fast",
  };
}

export function chooseWanModeForScene(
  scene: SceneItem,
  requestedMode: WanMode = "auto"
): ResolvedWanMode {
  if (requestedMode === "wan_fast") return "wan_fast";
  if (requestedMode === "wan_first_last") return "wan_first_last";
  if (requestedMode === "animatic") return "animatic";
  if (requestedMode === "compare") return "wan_first_last";

  const plan = scene.shotPlan ?? buildDefaultShotPlan(scene);
  if (plan.recommendedWanMode === "wan_first_last") {
    return "wan_first_last";
  }
  const startNorm = plan.propStartState.trim().toLowerCase();
  const endNorm = plan.propEndState.trim().toLowerCase();
  if (startNorm && endNorm && startNorm !== endNorm && RESULT_ACTION_RE.test(`${plan.observableAction} ${plan.propEndState}`)) {
    return "wan_first_last";
  }
  return "wan_fast";
}

export function pickStyleSheetForBackdrop(settingSheet: SettingSheetId): SettingSheetId {
  if (settingSheet === "bazaar") return "bazaar";
  return "courtyard";
}

export function buildEpisodeVisualBiblePrompt(bible: EpisodeVisualBible): {
  prompt: string;
  negativePrompt: string;
} {
  const prompt = sanitizePublicVisualPrompt(
    [
      currentLook() === "3d"
        ? "Image 1 shows how this kind of place looks in the studio's 3D look: copy ONLY its rendering, materials, light and bright, saturated colour palette, not its layout or objects."
        : "Image 1 is a people-free crop of the studio style sheet: copy ONLY its 2D line art, crisp two-tone cel shading and its bright, saturated colour palette, not its layout or objects.",
      "Draw ZERO people: no humans, no figures, no silhouettes, no characters of any kind.",
      "Copy only the look of Image 1, never its objects: draw the place exactly as described (no trees or sky indoors, no furniture of Image 1 outdoors).",
      `Paint a 100% empty vertical 9:16 environment of: ${bible.locationDescription}.`,
      describeLight(bible.timeOfDay, bible.lightingDirection),
      `Pattern and detail scale: ${bible.patternScaleNote}.`,
      placeStyleProfile(),
      "Empty place with zero people, clear floor or ground ready for staging, no borders, no frames, no text, no signatures.",
      "Furniture and architecture only: tabletops, shelves and the floor clear of small loose objects (no dishes, cups, bags, papers or food) — the story's objects are placed later.",
    ].join(" ")
  );

  return {
    prompt,
    negativePrompt: `${negativeKeyframePrompt()}, people, person, human, crowd`,
  };
}

/** One input image of a person: the approved portrait, the same person in another view, or only a face to copy the expression from. */
export type ReferenceRole = {
  imageIndex: number;
  characterId: string;
  kind?: "portrait" | "view" | "face" | "identity";
  view?: PackView;
  emotion?: PackEmotion;
};

export function describeReferenceRole(r: ReferenceRole): string {
  const who = describeCharacterAppearanceForPrompt(r.characterId);
  const name = shortCharacterName(r.characterId);
  if (r.kind === "view" && r.view) {
    return `Image ${r.imageIndex} defines the exact face, hair, proportions and outfit of ${who}; it shows this person ${VIEW_EN[r.view]}, the way they are turned in this shot.`;
  }
  if (r.kind === "identity") {
    return `Image ${r.imageIndex} is the SAME ${name} seen from the front, only to keep the face recognisable; it is not another person, and ${name} stays turned as in this shot.`;
  }
  if (r.kind === "face" && r.emotion) {
    return `Image ${r.imageIndex} is ONLY a close-up of ${name}'s face with the expression of this moment (${EMOTION_EN[r.emotion]}): give ${name} exactly this expression; it is not another person and not a separate panel.`;
  }
  return `Image ${r.imageIndex} defines the exact face, hair, proportions and outfit of ${who}.`;
}

export function buildStartKeyframePrompt(params: {
  scene: SceneItem;
  bible: EpisodeVisualBible;
  hasBackdropImage: boolean;
  hasStyleSheetImage: boolean;
  referenceRoles: ReferenceRole[];
  rejectNote?: string;
}): { prompt: string; negativePrompt: string } {
  const { scene, bible, hasBackdropImage, hasStyleSheetImage, referenceRoles } = params;
  const plan = buildDefaultShotPlan(scene);

  const roleInstructions: string[] = [];
  for (const r of referenceRoles) {
    roleInstructions.push(
      describeReferenceRole(r)
    );
  }
  let nextIdx = referenceRoles.length + 1;
  if (hasStyleSheetImage) {
    roleInstructions.push(
      currentLook() === "3d"
        ? `Image ${nextIdx} is ONLY a sample of the 3D look: rendering, materials, light and the bright, saturated palette; do NOT copy any extra people from Image ${nextIdx}.`
        : `Image ${nextIdx} is ONLY a visual style sheet for the outlines, two-tone shading and the bright, saturated palette; do NOT copy any extra people from Image ${nextIdx}.`
    );
    nextIdx++;
  }
  if (hasBackdropImage) {
    roleInstructions.push(
      `Image ${nextIdx} is the fixed empty room/location background; place ONLY the specified character(s) inside it while keeping its architecture, lighting (${bible.lightingDirection}), and furniture consistent.`
    );
  }

  const hasResultChange =
    plan.propStartState.trim().toLowerCase() !== plan.propEndState.trim().toLowerCase();
  const castNames = Array.from(new Set(referenceRoles.map((r) => r.characterId))).map((id) => describeCharacterAppearanceForPrompt(id).split(":")[0]);
  const firstBeat = untimed(plan.motionBeats?.[0]);

  const prompt = sanitizePublicVisualPrompt(
    [
      ...roleInstructions,
      `Compose a single cohesive vertical 9:16 ${plan.shotSize.replace("_", " ")} ${frameMedium()} frame (NOT a pasted sticker or framed card).`,
      describeFraming(plan.shotSize),
      peopleRule(castNames, plan),
      "The reference portraits define appearance only: do not copy the objects the characters hold in their portraits (albums, books, balls, tools) unless this shot uses them.",
      "Props are exactly the objects named in this shot, at their real size relative to the hands.",
      `Location: ${bible.locationDescription} (${bible.timeOfDay}, ${bible.lightingDirection}).`,
      hasResultChange
        ? `This is the FIRST frame of the shot, before the action (${plan.observableAction}). Prop state now: ${plan.propStartState}. Pose: ${firstBeat ?? "the moment just before the hand makes contact"}. The prop is clearly visible, untouched and not yet changed.`
        : `First frame of the shot. Pose: ${firstBeat ?? plan.observableAction}. Prop state: ${plan.propStartState}.`,
      plan.expressionStart ? `Facial expression in this frame: ${plan.expressionStart}.` : "",
      plan.handsAndProps ? `Hands and props, exactly: ${sentence(plan.handsAndProps)}` : "",
      describePropsDiscipline(plan),
      shotPortraitPropsLeftOut(scene, plan, referenceRoles.map((r) => r.characterId)),
      plan.reactionNote ? `Second character placement: ${plan.reactionNote}.` : "",
      params.rejectNote ? `A previous attempt was rejected for this reason, avoid it: ${sentence(params.rejectNote)}` : "",
      "Ground the character naturally in the scene with consistent lighting and soft contact shadows on the table/floor.",
      "Keep face, hands, and main prop comfortably inside the central safe crop zone (upper 15% to 75% of the vertical frame, leaving bottom 22% clear for subtitles).",
      styleProfile(),
      "No white mats, no borders, no split screens, no extra unrequested people, no filenames, no signatures, no generated text.",
    ].join(" ")
  );

  return {
    prompt,
    negativePrompt: negativeKeyframePrompt(),
  };
}

export function buildEndKeyframePrompt(params: {
  scene: SceneItem;
  bible: EpisodeVisualBible;
  hasIdentityReference?: boolean;
  /** Image 3: the hero's face with the expression of the last moment (emotion sheet). */
  endFace?: PackEmotion;
  rejectNote?: string;
}): { prompt: string; negativePrompt: string } {
  const { scene, bible } = params;
  const plan = buildDefaultShotPlan(scene);
  const heroDesc = describeCharacterAppearanceForPrompt(scene.characterId);
  const lastBeat = untimed(plan.motionBeats?.[plan.motionBeats.length - 1]);

  const prompt = sanitizePublicVisualPrompt(
    [
      "Edit Image 1 while strictly preserving the exact camera framing, background room, lighting, character face, hairstyle, outfit patterns, and prop proportions.",
      "Every object the shot does not change stays exactly where it is in Image 1: dishes, food, cups, the teapot, cushions and furniture. Nothing disappears and nothing new appears except the result of the action.",
      describePropsDiscipline(plan),
      shotPortraitPropsLeftOut(scene, plan),
      params.hasIdentityReference
        ? "Image 2 is the character's reference portrait: keep the face, hair and outfit exactly like it."
        : "",
      params.hasIdentityReference && params.endFace
        ? `Image 3 is ONLY a close-up of the same character's face with the expression of this last moment (${EMOTION_EN[params.endFace]}): give the face exactly this expression; it is not another person and not a separate panel.`
        : "",
      `Keep ${heroDesc} recognizable and anchored in the same place in ${bible.locationDescription}.`,
      `Show the LAST moment of the shot, after the action: ${lastBeat ?? plan.observableAction}.`,
      `Final prop state: ${plan.propEndState}.`,
      plan.expressionEnd ? `Facial expression at this last moment: ${plan.expressionEnd}.` : "",
      plan.toolContact
        ? `The tool is still touching the prop: ${plan.toolContact}. The new mark ends exactly under the tool tip; nothing new appears anywhere the tool has not touched, and the change since Image 1 is no bigger than one short stroke.`
        : "",
      plan.handsAndProps ? `Staging of hands and props (keep consistent): ${plan.handsAndProps}` : "",
      plan.reactionNote ? `Second character at the end: ${plan.reactionNote}.` : "",
      params.rejectNote ? `A previous attempt was rejected for this reason, avoid it: ${sentence(params.rejectNote)}` : "",
      "The visible result of the action (mark, pattern, moved object) is crisp and clearly readable. Natural hand contact and contact shadow.",
      "Keep hands and props inside the safe center frame. Do not redraw the room, do not add borders, text, signatures, or extra people.",
    ]
      .filter(Boolean)
      .join(" ")
  );

  return {
    prompt,
    negativePrompt: negativeKeyframePrompt(),
  };
}

/**
 * Expression arc of one shot. The change is placed in the middle and then held:
 * snapping to the end expression in the last frames read as a jump in the edit.
 */
/**
 * Props discipline for a still frame: the only loose objects of the shot.
 * In «Первая пиала» every clip redo came from table clutter — a tray copy,
 * a backpack strap, extra pialas, a teapot — that the model made appear,
 * vanish and jump. Undefined for older scripts without the list.
 */
export function describePropsDiscipline(plan: Pick<ShotPlan, "propsInFrame">): string {
  if (!plan.propsInFrame) return "";
  const list = plan.propsInFrame.map((p) => p.trim()).filter(Boolean);
  return list.length
    ? `Loose objects in this frame — ONLY these: ${list.join("; ")}. Nothing else on tables, shelves, the floor or in hands: no extra cups, bowls, plates, trays, food, bags, phones, papers or clutter, and never a second copy of any of these objects.`
    : "No loose objects in this frame apart from what the hands hold as described: tabletops, shelves and the floor are clear.";
}

const PROP_WORD_SKIP = new Set(["a", "an", "the", "of", "on", "and", "with", "small", "folded", "painted", "yellow", "blue", "black", "dark", "wicker", "sheets", "string", "shoulder"]);

/**
 * The objects our heroes hold in their portraits, said out loud as absent
 * when the shot does not use them. The portrait image outweighs a soft
 * «appears only when the shot lists it»: in the «Щёлк» test Anvar's newspaper
 * came into the master frame from his portrait and then kept moving between
 * his hands, his sash and the bench in both looks, and the whole-storyboard
 * review rejected the plans for it each time.
 */
export function describePortraitPropsLeftOut(ids: string[], ...shotText: Array<string | string[] | undefined>): string {
  const allowed = shotText.flat().filter(Boolean).join(" ").toLowerCase();
  const out: string[] = [];
  for (const raw of new Set(ids.map((x) => x.trim().toUpperCase()))) {
    const prop = HERO_LOOK_EN[raw]?.portraitProp;
    if (!prop) continue;
    const words = prop.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && !PROP_WORD_SKIP.has(w));
    if (words.some((w) => allowed.includes(w))) continue;
    out.push(`no ${prop.replace(/^(a|an|the) /, "")} (the one ${getCharacterById(raw).nameUz} holds in the portrait)`);
  }
  return out.length ? `Not in this scene, nowhere in the frame — not in hands, not tucked in a belt, not on a seat: ${out.join("; ")}.` : "";
}

function shotPortraitPropsLeftOut(scene: SceneItem, plan: ShotPlan, alsoIds: string[] = []): string {
  return describePortraitPropsLeftOut(
    [scene.characterId, ...(scene.visibleIds ?? []), ...alsoIds],
    plan.propsInFrame,
    plan.handsAndProps,
    plan.propStartState,
    plan.observableAction,
    plan.motionBeats
  );
}

/** Props discipline for a clip: the listed objects only, and none moves by itself. */
export function describePropsInMotion(plan: Pick<ShotPlan, "propsInFrame">): string {
  if (!plan.propsInFrame) return "";
  const list = plan.propsInFrame.map((p) => p.trim()).filter(Boolean);
  return list.length
    ? `The only loose objects in the shot are: ${list.join("; ")}. None of them appears, disappears, duplicates or changes place unless a hand visibly moves it; no other object appears.`
    : "No loose object appears during the shot; nothing moves unless a hand visibly moves it.";
}

/**
 * A script phrase placed mid-sentence: no capital, no closing full stop, no
 * leading «Malika:» (the writer names the person; the sentence already does).
 */
function inline(text?: string): string | undefined {
  const t = text?.trim().replace(/^[A-Z][\w'’-]*(?: [A-Z][\w'’-]*)?:\s+/, "").replace(/[.;]+$/, "");
  return t ? t.charAt(0).toLowerCase() + t.slice(1) : undefined;
}

/** A script phrase as a whole sentence: the next instruction must not run into it. */
export function sentence(text?: string): string {
  const t = text?.trim() ?? "";
  return t && !/[.!?]$/.test(t) ? `${t}.` : t;
}

/** A description placed inside a sentence: «Evening living room: a lamp.» → «evening living room: a lamp». */
export function midSentence(text?: string): string {
  const t = (text ?? "").trim().replace(/[\s.;,]+$/, "");
  return /^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t;
}

/** A motion beat for a still frame: «0-2s: she lifts the teapot» → «she lifts the teapot». */
export function untimed(beat?: string): string | undefined {
  return beat?.replace(/^\s*\d+(?:[.,]\d+)?\s*[-–]\s*\d+(?:[.,]\d+)?\s*s(?:ec)?\s*:\s*/i, "").trim() || undefined;
}

export function describeFacialArc(plan: Pick<ShotPlan, "expressionStart" | "expressionEnd">, seconds = 5): string {
  const start = inline(plan.expressionStart);
  const end = inline(plan.expressionEnd);
  if (start && end && start.toLowerCase() !== end.toLowerCase()) {
    // The change sits in the middle of the shot, whatever its length (it was 1.5–3.5 s in a 10 s shot too).
    const half = (x: number) => Math.round(x * 2) / 2;
    const from = half(seconds * 0.3);
    const to = Math.max(from + 1, half(seconds * 0.65));
    return `Facial acting: the shot opens with ${start}; between about ${from} s and ${to} s the expression changes gradually and visibly to ${end} (no sudden snap), then holds.`;
  }
  if (start || end) return `Facial expression stays steady throughout: ${start || end}.`;
  return "";
}

/**
 * Who moves the lips. Mouths that moved without a line looked like silent
 * talking, and the sound-from-picture model turned them into invented speech.
 */
export function describeSpeech(
  scene: Pick<SceneItem, "ruNarration" | "speechType" | "characterId"> &
    Partial<
      Pick<SceneItem, "actualRuSeconds" | "actualUzSeconds" | "replyCharacterId" | "replyRu" | "replyStartRuSec" | "replyStartUzSec" | "lineAtSec">
    >
): string {
  const hasLine = Boolean(scene.ruNarration?.trim());
  if (!hasLine || scene.speechType === "narration") {
    return "Nobody speaks in this shot: everyone's lips stay closed; no talking, no mouthing words.";
  }
  // One picture serves both languages: times are the average of the two
  // recordings, to the half second.
  const avg = (xs: Array<number | undefined>) => {
    const v = xs.filter((x): x is number => typeof x === "number" && x > 0);
    return v.length ? Math.max(0.5, Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 2) / 2) : undefined;
  };
  const nameOf = (id: string) => describeCharacterAppearanceForPrompt(id).split(":")[0];
  const answerAt = scene.replyRu?.trim() && scene.replyCharacterId ? avg([scene.replyStartRuSec, scene.replyStartUzSec]) : undefined;
  const endAt = avg([scene.actualRuSeconds, scene.actualUzSeconds]);
  // The action before the line: mouths stay closed until then.
  const lead = scene.lineAtSec && scene.lineAtSec > 0 ? scene.lineAtSec : 0;
  const from = lead ? `from about ${lead} s (closed lips before that, while the action happens)` : "from the first moment";
  if (answerAt && scene.replyCharacterId) {
    const first =
      scene.speechType === "off_screen"
        ? `First a voice is heard from off screen while everyone in the frame keeps their lips closed`
        : `First ${nameOf(scene.characterId)} speaks, ${from} until about ${Math.max(0.5, answerAt - 0.5)} s`;
    return `${first}; then ${nameOf(scene.replyCharacterId)} answers, from about ${answerAt} s${endAt ? ` until about ${endAt} s` : ""}, turning slightly towards the other. Only one mouth moves at a time; after the answer both keep their mouths closed, and everyone else keeps their lips closed the whole time.`;
  }
  if (scene.speechType === "off_screen") {
    return "The line is heard from off screen: the people in the frame keep their lips closed.";
  }
  const name = nameOf(scene.characterId);
  // The voice starts with the shot.
  const spoken = [scene.actualRuSeconds, scene.actualUzSeconds].filter((x): x is number => typeof x === "number" && x > 0);
  if (spoken.length > 0) {
    const until = Math.max(1, Math.round((spoken.reduce((a, b) => a + b, 0) / spoken.length) * 2) / 2);
    return `Only ${name} speaks, ${lead ? from : "from the first moment of the shot"} until about ${until} s, then closes the mouth and keeps it closed to the end of the shot; everyone else keeps their lips closed the whole time.`;
  }
  return `Only ${name} speaks, one short line early in the shot; everyone else keeps their lips closed.`;
}

/** Everybody of the scene, in map order (falls back to whoever appears in the shots). */
/**
 * Approximate standing height of a character, for the line-up sheet. The
 * cards have no gender field; an extra has one, a hero's voice tells it
 * (Kore and Zephyr are the women's voices of the studio).
 */
export function heightNoteFor(characterId: string): string {
  const c = getCharacterById(characterId);
  const extra = getEpisodeExtra(characterId);
  const female = extra ? extra.gender === "female" : FEMALE_VOICES.has(c.voiceName);
  const age = c.ageYears ?? 30;
  if (age < 8) return "small child, about 115 cm";
  if (age < 12) return "child, about 135 cm";
  if (age < 15) return `young teenage ${female ? "girl" : "boy"}, about ${female ? 152 : 155} cm`;
  if (age < 18) return `teenage ${female ? "girl" : "boy"}, about ${female ? 160 : 172} cm`;
  if (age >= 65) return `elderly ${female ? "woman, about 157" : "man, about 168"} cm, slightly stooped`;
  return `adult ${female ? "woman, about 163" : "man, about 176"} cm`;
}

/**
 * The episode's line-up: everybody standing side by side at one scale. Every
 * master frame of every place gets it, so a person keeps one size for the
 * whole episode, not only inside one room.
 */
export function buildLineupPrompt(params: {
  referenceRoles: ReferenceRole[];
}): { prompt: string; negativePrompt: string } {
  const roles = params.referenceRoles;
  const name = (id: string) => describeCharacterAppearanceForPrompt(id).split(":")[0];
  const prompt = sanitizePublicVisualPrompt(
    [
      ...roles.map(describeReferenceRole),
      `Draw ONE character line-up sheet: these ${roles.length} people standing side by side, full body, front view, feet on one floor line, all at the same distance from the camera and at one consistent scale, against a plain warm light wall.`,
      `Left to right: ${roles.map((r) => `${name(r.characterId)} (${heightNoteFor(r.characterId)})`).join("; ")}.`,
      "Relative heights and body sizes must be natural and exactly as listed; nobody is enlarged or shrunk.",
      `Exactly ${roles.length} people, nobody else.`,
      styleProfile(),
      "No text, no labels, no numbers, no borders.",
    ].join(" ")
  );
  return { prompt, negativePrompt: negativeKeyframePrompt() };
}

/** A studio hero close in age to an extra, whose portrait shows the drawing style (not the face). */
export function stylePortraitIdFor(ageYears: number): string {
  if (ageYears < 13) return "P11";
  if (ageYears < 20) return "P01";
  if (ageYears >= 60) return "P09";
  return "P05";
}

/** Portrait of an episode extra, drawn once in the studio style. */
export function buildExtraPortraitPrompt(extra: {
  nameRu: string;
  gender: "female" | "male";
  ageYears: number;
  roleRu: string;
  appearanceEn: string;
}): { prompt: string; negativePrompt: string } {
  const prompt = sanitizePublicVisualPrompt(
    [
      currentLook() === "3d"
        ? "Image 1 shows the 3D look of this studio: copy its rendering, materials, light, palette and proportions, NOT the person in it."
        : "Image 1 shows the drawing style of this studio: copy its 2D line art, shading, palette and proportions, NOT the person in it.",
      `Draw a NEW person: a ${extra.ageYears}-year-old ${extra.gender === "female" ? "woman" : "man"}${extra.ageYears < 18 ? " (child)" : ""}, ${extra.appearanceEn}.`,
      "Full body, standing, front three-quarter view, neutral relaxed pose, calm expression, plain warm light background.",
      "One person only.",
      styleProfile(),
      "No text, no labels, no borders.",
    ].join(" ")
  );
  return { prompt, negativePrompt: negativeKeyframePrompt() };
}

export function sceneCastIds(map: SceneMap | undefined, scenes: SceneItem[]): string[] {
  const ids = (map?.placements ?? []).map((p) => p.characterId);
  for (const s of scenes) for (const id of [s.characterId, ...(s.visibleIds ?? [])]) if (!ids.includes(id)) ids.push(id);
  return ids;
}

/**
 * The master frame of a scene: one wide frame with everybody at their place.
 * Before it, every shot was drawn from portraits and an empty wide plate, so
 * people vanished from their seats and close-ups came out as giants.
 */
export function buildMasterFramePrompt(params: {
  bible: EpisodeVisualBible;
  map?: SceneMap;
  castIds: string[];
  /** 1-based index of each character's portrait among the input images (Image 1 is the empty room). */
  referenceRoles: ReferenceRole[];
  rejectNote?: string;
  /** 1-based index of the episode's line-up sheet among the input images, if sent. */
  lineupImageIndex?: number;
  /** 1-based index of the approved style sheet (palette and rendering reference), if sent. */
  paletteImageIndex?: number;
}): { prompt: string; negativePrompt: string } {
  const { bible, map, castIds, referenceRoles } = params;
  const name = (id: string) => describeCharacterAppearanceForPrompt(id).split(":")[0];
  const places = castIds.map((id) => {
    const p = map?.placements.find((x) => x.characterId === id);
    return `${name(id)}: ${p?.position || "in a natural place in the room"}`;
  });
  const prompt = sanitizePublicVisualPrompt(
    [
      "Image 1 is the empty room of this scene: keep its architecture, furniture, colours and light exactly.",
      params.lineupImageIndex
        ? `Image ${params.lineupImageIndex} shows everybody of the episode standing side by side at one scale: keep exactly these relative heights and body sizes.`
        : "",
      params.paletteImageIndex
        ? `Image ${params.paletteImageIndex} is the studio's approved style sheet: match its brightness, colour saturation, line quality and rendering exactly — not its people, objects or layout.`
        : "",
      ...referenceRoles.map(
        describeReferenceRole
      ),
      `Draw the MASTER SHOT of this scene: a vertical 9:16 wide ${frameMedium()} frame from the usual camera position that shows the whole acting area and every person of the scene at their place.`,
      map?.roomLayout ? `Room layout: ${map.roomLayout}.` : `Location: ${bible.locationDescription}.`,
      `Places: ${places.join("; ")}.`,
      map?.keyProps?.length
        ? `Key objects and where they are: ${map.keyProps.join("; ")}. These are the only loose objects in the place: tabletops and shelves otherwise clear — no extra cups, plates, trays, food, bags or clutter.`
        : "",
      `Exactly ${castIds.length} ${castIds.length === 1 ? "person" : "people"}: ${castIds.map(name).join(", ")}. Nobody else, no partial figures at the edges.`,
      describePortraitPropsLeftOut(castIds, map?.keyProps, map?.roomLayout),
      "Everybody at a natural, consistent scale relative to the furniture and to each other: adults taller than children, seated people lower than standing ones, nobody oversized in the foreground.",
      "All faces readable; nobody hidden behind furniture; clear space around each person so closer shots can be cut from this frame.",
      params.rejectNote ? `A previous attempt was rejected for this reason, avoid it: ${sentence(params.rejectNote)}` : "",
      describeLight(bible.timeOfDay, bible.lightingDirection),
      styleProfile(),
      "No borders, no split screens, no generated text, no signatures.",
    ]
      .filter(Boolean)
      .join(" ")
  );
  return { prompt, negativePrompt: negativeKeyframePrompt() };
}

/**
 * First frame of a shot drawn FROM the master frame (Image 1) and, when there
 * is one, the previous moment (Image 2): same room, same places, same sizes;
 * only the framing changes.
 */
export function buildShotFromMasterPrompt(params: {
  scene: SceneItem;
  bible: EpisodeVisualBible;
  previousRole?: "same_moment" | "moment_before";
  referenceRoles: ReferenceRole[];
  rejectNote?: string;
  /** Everybody of the scene: a closer framing of the master can catch any of them at the edge. */
  castIds?: string[];
}): { prompt: string; negativePrompt: string } {
  const { scene, bible, referenceRoles } = params;
  const plan = buildDefaultShotPlan(scene);
  const hero = describeCharacterAppearanceForPrompt(scene.characterId).split(":")[0];
  const visible = Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])])).map(
    (id) => describeCharacterAppearanceForPrompt(id).split(":")[0]
  );
  const prompt = sanitizePublicVisualPrompt(
    [
      "Image 1 is the master shot of this scene: the room, where every person is and how big each one is relative to the furniture.",
      params.previousRole === "same_moment"
        ? "Image 2 is this very moment seen from the previous camera: keep everything exactly as it is there — poses, objects, what is on the table."
        : params.previousRole === "moment_before"
          ? "Image 2 is the moment just before this shot: keep the current state from it — who sits or stands where now and every object on the table."
          : "",
      ...referenceRoles.map(
        describeReferenceRole
      ),
      `Now draw the FIRST frame of this shot in the same room with the same people: a vertical 9:16 ${plan.shotSize.replace("_", " ")} ${frameMedium()} frame centred on ${hero}.`,
      describeFraming(plan.shotSize),
      "A closer framing only crops the master shot: nobody becomes bigger or smaller relative to the furniture, nobody moves to another place unless this shot says so, nobody new appears.",
      // A partly visible person at the edge passed the frame check and then
      // failed every take of the clip («an extra old man on the bench», who
      // also grew a cap): only the people of the shot are in its frame.
      `Must be clearly visible: ${visible.join(", ")}. Nobody else is in this frame: place the camera so that anyone else of the scene stays outside it — not even a shoulder, a knee or a sleeve at the edge.`,
      `Pose at the start of this shot: ${sentence(untimed(plan.motionBeats?.[0]) ?? plan.observableAction)} Prop state now: ${sentence(plan.propStartState)}`,
      plan.expressionStart ? `Facial expression in this frame: ${plan.expressionStart}.` : "",
      plan.handsAndProps ? `Hands and props, exactly: ${sentence(plan.handsAndProps)}` : "",
      describePropsDiscipline(plan),
      shotPortraitPropsLeftOut(scene, plan, [...(params.castIds ?? []), ...referenceRoles.map((r) => r.characterId)]),
      plan.reactionNote ? `Second character: ${plan.reactionNote}.` : "",
      params.rejectNote ? `A previous attempt was rejected for this reason, avoid it: ${sentence(params.rejectNote)}` : "",
      describeLight(bible.timeOfDay, bible.lightingDirection),
      "Keep faces, hands and the main prop inside the central safe zone; leave the bottom 22% clear for subtitles.",
      styleProfile(),
      "No borders, no split screens, no generated text.",
    ]
      .filter(Boolean)
      .join(" ")
  );
  return { prompt, negativePrompt: negativeKeyframePrompt() };
}

export type ShotContinuity = "new" | "continuous" | "reframe";

/**
 * How shot N starts relative to shot N-1.
 * - continuous: same place, same people, same framing -> the next clip starts
 *   on the exact last frame of the previous one (no cut, nothing to redraw);
 * - reframe: same place and people, different shot size -> the new start frame
 *   is drawn FROM the previous end frame so the prop, its pattern and the hand
 *   positions carry over across the cut;
 * - new: different place or people -> regular keyframe from portraits + location.
 */
export function decideShotContinuity(prev: SceneItem | undefined, scene: SceneItem): ShotContinuity {
  if (!prev) return "new";
  // The writer's cut reason comes first: after a jump in time or a change of
  // place the previous end frame is the wrong moment (people moved, an
  // ironing board appeared), and a "continuous" start teleported them.
  if (scene.cutReason === "time_jump" || scene.cutReason === "scene_change" || scene.cutReason === "opening") return "new";
  const a = buildDefaultShotPlan(prev);
  const b = buildDefaultShotPlan(scene);
  const samePeople =
    [...new Set(prev.visibleIds)].sort().join(",") === [...new Set(scene.visibleIds)].sort().join(",");
  if (a.locationId !== b.locationId || !samePeople) return "new";
  // A reveal shows what the hero looks at: the same moment from another view.
  return a.shotSize === b.shotSize && scene.cutReason !== "reveal" ? "continuous" : "reframe";
}

export function buildContinuityKeyframePrompt(params: {
  scene: SceneItem;
  previous: SceneItem;
  bible: EpisodeVisualBible;
  referenceRoles: ReferenceRole[];
  rejectNote?: string;
}): { prompt: string; negativePrompt: string } {
  const { scene, previous, bible, referenceRoles } = params;
  const plan = buildDefaultShotPlan(scene);
  const prevPlan = buildDefaultShotPlan(previous);
  const castNames = Array.from(new Set(referenceRoles.map((r) => r.characterId))).map((id) => describeCharacterAppearanceForPrompt(id).split(":")[0]);
  const prompt = sanitizePublicVisualPrompt(
    [
      "Image 1 is the previous moment of this same scene. Keep exactly the same room, light, colours, the characters' faces and outfits, and every prop in its current state.",
      `The prop carries over unchanged from the previous shot: ${prevPlan.propEndState}. Keep its shape, colour and any pattern or mark exactly as in Image 1.`,
      ...referenceRoles.map(describeReferenceRole),
      `Now reframe as a vertical 9:16 ${plan.shotSize.replace("_", " ")} ${frameMedium()} frame of the next moment.`,
      describeFraming(plan.shotSize),
      peopleRule(castNames, plan),
      `Pose at the start of this shot: ${sentence(untimed(plan.motionBeats?.[0]) ?? plan.observableAction)} Prop state now: ${sentence(plan.propStartState)}`,
      plan.expressionStart ? `Facial expression, unchanged from Image 1: ${plan.expressionStart}.` : "",
      plan.handsAndProps ? `Hands and props, exactly: ${sentence(plan.handsAndProps)}` : "",
      describePropsDiscipline(plan),
      shotPortraitPropsLeftOut(scene, plan, referenceRoles.map((r) => r.characterId)),
      params.rejectNote ? `A previous attempt was rejected for this reason, avoid it: ${sentence(params.rejectNote)}` : "",
      `Location: ${bible.locationDescription} (${bible.timeOfDay}, ${bible.lightingDirection}).`,
      "Keep face, hands and the main prop inside the central safe zone; leave the bottom 22% clear for subtitles.",
      styleProfile(),
      "No borders, no split screens, no extra people, no generated text.",
    ].join(" ")
  );
  return { prompt, negativePrompt: negativeKeyframePrompt() };
}

export function buildWanMotionPrompt(params: {
  scene: SceneItem;
  mode: "wan_fast" | "wan_first_last";
  /** Why the previous clip of this shot was rejected by the clip check. */
  rejectNote?: string;
  /**
   * Reference images sent with the clip, in order (models such as Pruna
   * P-Video-2 Pro): "master" is the master shot of the room, anything else is
   * a character id. Each reference gets an explicit role, as the model's
   * documentation asks.
   */
  references?: string[];
}): { prompt: string; negativePrompt: string } {
  const { scene, mode } = params;
  const plan = buildDefaultShotPlan(scene);
  const refs = params.references ?? [];
  const referenceRoles = refs.length
    ? [
        "The opening keyframe is the first frame of the shot and the ending keyframe is its last frame; animate the motion between them.",
        `Reference images in order: ${refs
          .map((r, k) =>
            r === "master"
              ? `${k + 1} — the master shot of this room: everybody keeps the place and the size relative to the furniture shown there`
              : r.includes("@")
                ? `${k + 1} — ${describeCharacterAppearanceForPrompt(r.split("@")[0]).split(":")[0]} ${VIEW_EN[r.split("@")[1] as PackView] ?? ""}: the same person, so the face and outfit hold when they turn`
                : `${k + 1} — ${describeCharacterAppearanceForPrompt(r).split(":")[0]}: keep this exact face, hair, outfit and body proportions`
          )
          .join("; ")}.`,
        `Only these people: ${Array.from(new Set([scene.characterId, ...(scene.visibleIds ?? [])]))
          .map((id) => describeCharacterAppearanceForPrompt(id).split(":")[0])
          .join(", ")}. Nobody appears, disappears or changes size during the shot.`,
      ]
    : [];
  const heroDesc = describeCharacterAppearanceForPrompt(scene.characterId);
  const heroName = heroDesc.split(":")[0];

  // The old prompt opened with "Subtle, natural 2D animation" and spent most of
  // its words on preservation, so the model returned blinking and lip flaps.
  // Video models follow an explicit, ordered description of the performance.
  const beats =
    plan.motionBeats && plan.motionBeats.length > 0
      ? plan.motionBeats
      : [plan.observableAction];

  const prompt = sanitizePublicVisualPrompt(
    [
      `${currentLook() === "3d" ? "Realistic 3D animated film" : "2D hand-drawn cartoon animation"} with clear, deliberate acting; every movement must read on a phone screen.`,
      `${heroName} performs on camera, in this order: ${beats.join("; ")}.`,
      plan.handsAndProps ? `Staging: ${sentence(plan.handsAndProps)}` : "",
      describePropsInMotion(plan),
      plan.reactionNote ? `Reaction: ${plan.reactionNote}.` : "",
      describeFacialArc(plan, scene.shotSeconds ?? scene.targetSeconds ?? 5),
      plan.toolContact
        ? `Cause and effect: new paint or marks appear only at the point where the tool tip touches the prop, growing stroke by stroke with the tool's movement, never ahead of it or away from it; at the end ${plan.toolContact}.`
        : "",
      mode === "wan_first_last"
        ? `The motion ends exactly on the last frame: ${plan.propEndState}. The last second holds the final pose and expression almost still, so the cut to the next shot is invisible.`
        : `By the end of the shot: ${plan.propEndState}. The last second holds the final pose and expression almost still.`,
      "No sudden jumps: hands, body and props move continuously between positions, never pop from one place to another.",
      describeSpeech(scene),
      params.rejectNote ? `A previous version of this shot was rejected, avoid it: ${sentence(params.rejectNote)}` : "",
      "Hands and the prop stay inside the frame; the prop keeps its shape; the visible result stays on screen after it appears.",
      [plan.cameraMotion?.trim() ? `Camera: ${sentence(plan.cameraMotion)}` : "", plan.envMotion?.trim() ? `Background motion: ${sentence(plan.envMotion)}` : ""]
        .filter(Boolean)
        .join(" "),
      ...referenceRoles,
      currentLook() === "3d"
        ? `Keep ${heroDesc}: same face, hair, outfit pattern, materials and light as in the image.`
        : `Keep ${heroDesc}: same face, hair, outfit pattern, dark ink outlines, two-tone shading and light as in the image.`,
      refs.length ? "No subtitles, no on-screen text, no music." : "",
      `Keep the exact colours, brightness and ${currentLook() === "3d" ? "rendering" : "line style"} of the keyframes for the whole shot: no darkening, no colour grading, no haze.`,
    ]
      .filter(Boolean)
      .join(" ")
  );

  return {
    prompt,
    negativePrompt: negativeMotionPrompt(),
  };
}
