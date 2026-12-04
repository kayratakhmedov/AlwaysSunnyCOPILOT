# server/look.ts

Стиль 3D: профиль, 3D-двойники портретов и мест, перерисовка 2D-кадра в 3D.

Полный текст файла `server/look.ts` из репозитория `kayratakhmedov/AlwaysSunnyCOPILOT`, ветка `feature/wavespeed-provider`, коммит `baf896e`, 2026-12-04. 159 строк. Обзор студии — в `sonnet-studio-overview.md`.

```typescript
import { AsyncLocalStorage } from "node:async_hooks";
import fsSync from "node:fs";
import path from "node:path";

/**
 * The studio's two looks. "2d" is the approved hand-drawn look of the sheets
 * in style/*.png and the portraits in cast/references. "3d" is a realistic 3D
 * render of the same people and places, made from those sheets: portraits in
 * cast/references_3d, place samples in style/3d (drawn once, then reused).
 *
 * The look belongs to the order. Every prompt builder reads it from the
 * running order (AsyncLocalStorage), so no builder needs a new parameter and
 * two orders in different looks can run at the same time.
 */
export type StudioLook = "2d" | "3d";

const lookStore = new AsyncLocalStorage<StudioLook>();

export function parseLook(value: unknown): StudioLook | undefined {
  return value === "2d" || value === "3d" ? value : undefined;
}

/** Look of the running order; outside an order, STUDIO_LOOK (default 2d). */
export function currentLook(): StudioLook {
  return lookStore.getStore() ?? parseLook(process.env.STUDIO_LOOK?.trim()) ?? "2d";
}

/** Runs fn with the given look; undefined keeps the current one. */
export function withLook<T>(look: StudioLook | undefined, fn: () => T): T {
  return lookStore.run(look ?? currentLook(), fn);
}

export const LOOK_LABEL_RU: Record<StudioLook, string> = {
  "2d": "2D, рисованный",
  "3d": "3D, реалистичный",
};

/** One line of the medium, for prompts ("a vertical 9:16 … frame"). */
export function frameMedium(look = currentLook()): string {
  return look === "3d" ? "realistic 3D-rendered" : "2D hand-drawn";
}

/** How sound prompts name the picture. */
export function soundMedium(look = currentLook()): string {
  return look === "3d" ? "a realistic 3D animated film" : "a hand-drawn cartoon";
}

/** The same in Russian, for Claude's listening checks. */
export function soundMediumRu(look = currentLook()): string {
  return look === "3d" ? "реалистичного 3D-мультфильма" : "рисованного мультфильма";
}

/**
 * The 3D look, written to keep what the owner likes in the sheets (bright,
 * colourful, warm, Uzbek textiles) and to add what 3D gives: real materials,
 * light and depth. No studio or film is named: the look is described.
 */
export const STYLE_3D_PROFILE =
  "Ultra-realistic 3D animated feature film still: physically based rendering, true-to-life skin with fine natural texture, real cotton, silk ikat, velvet and wool with visible weave, worn wood, painted plaster and packed earth, soft global illumination, warm natural sunlight with soft shadows and contact shadows, gentle cinematic depth of field, natural human proportions, expressive natural faces with clear bright eyes. Bright, clean and colourful Uzbek palette (teal, pomegranate red, saffron orange, sky blue, leaf green), well-lit faces, characters clearly separated from the background. Never dim, murky, hazy or desaturated.";

export const PLACE_3D_PROFILE =
  "Ultra-realistic 3D animated feature film environment: physically based rendering, real materials with visible texture (painted plaster, carved wood, ceramic tiles, ikat textiles, packed earth, grape leaves), soft global illumination, warm natural sunlight with soft shadows, gentle depth of field. Bright, clean and colourful Uzbek palette (teal, pomegranate red, saffron orange, sky blue, leaf green). Never dim, murky, hazy or desaturated.";

export const NEGATIVE_KEYFRAME_3D =
  "frames, borders, split panels, polaroid border, collage, duplicate people, extra limbs, extra fingers, deformed hands, text, subtitles, watermark, signature, logo, 2D drawing, flat colours, cel shading, ink outlines, line art, sketch, painting, paper texture, anime, chibi, plastic skin, waxy skin, doll face, dead eyes, cross-eyed, dim, dark underexposed, murky, desaturated, washed out, haze";

export const NEGATIVE_MOTION_3D =
  "dull colours, grey gloomy picture, overexposed, blurry details, subtitles, watermark, signature, border, picture frame, extra fingers, badly formed hands, deformed face, distorted eyes, plastic skin, cluttered background, characters changing shape, 2D drawing, cel shading, ink outlines, static image, frozen pose, only lips moving, only blinking, talking head, slow motion, morphing prop, extra people, camera zoom only";

/** Where the 3D portrait of a studio character lives (made once from the 2D one). */
export function portrait3dPath(characterId: string, root = process.cwd()): string {
  return path.resolve(root, "cast/references_3d", `${characterId.toUpperCase()}.png`);
}

/** Where the 3D sample of a kind of place lives (made once from the 2D sheet's people-free crop). */
export function placeSample3dPath(sheet: "courtyard" | "bazaar", root = process.cwd()): string {
  return path.resolve(root, "style/3d", `${sheet}.png`);
}

export function fileReady(p: string): boolean {
  try {
    return fsSync.statSync(p).size > 1024;
  } catch {
    return false;
  }
}

/**
 * Prompt that turns a studio portrait into its 3D twin: same person, same
 * clothes. The character card's own words (appearance) name what must stay;
 * fixEn is the likeness check's note after a twin that did not look like him.
 */
export function buildPortrait3dPrompt(
  name: string,
  opts: { appearance?: string; fixEn?: string } = {}
): { prompt: string; negativePrompt: string } {
  return {
    prompt: [
      `Image 1 is the approved portrait of ${name}, a character of our studio.`,
      opts.appearance ? `Who this is: ${opts.appearance}.` : "",
      `Re-create exactly this person as a character of an ultra-realistic 3D animated feature film: the same age, face shape, eyes, eyebrows, nose, smile, skin tone and hairstyle; the same clothes with the same colours and patterns; the same shoes and the same object in the hands; the same pose and the same full-body framing.`,
      "Anyone who knows the drawn character recognises him at once: keep the proportions of the face and the signature details (moustache, headwear, hair, garment pattern) exactly, only the rendering changes.",
      opts.fixEn ? `Correction after the previous attempt: ${opts.fixEn}` : "",
      "Plain warm light-beige studio background, soft even daylight, the whole figure visible from head to shoes, the face sharp and well lit.",
      STYLE_3D_PROFILE,
      "Exactly one person. No text, no frame, no border.",
    ]
      .filter(Boolean)
      .join(" "),
    negativePrompt: `${NEGATIVE_KEYFRAME_3D}, second person, crowd, background scenery`,
  };
}

/** Prompt that turns the people-free crop of a 2D place sheet into its 3D twin. */
export function buildPlaceSample3dPrompt(): { prompt: string; negativePrompt: string } {
  return {
    prompt: [
      "Image 1 is a crop of our studio's approved 2D place sheet.",
      "Re-create exactly this place, with the same layout, objects, colours and patterns, as a frame of an ultra-realistic 3D animated feature film.",
      PLACE_3D_PROFILE,
      "No people. No text, no frame, no border.",
    ].join(" "),
    negativePrompt: `${NEGATIVE_KEYFRAME_3D}, people, person, human, crowd`,
  };
}

/**
 * Prompt that re-renders a finished 2D storyboard frame in 3D, keeping the
 * composition one to one. Used by the 2D/3D comparison so both looks animate
 * the same frames: the same people at the same places, the same camera.
 */
export function buildRestyleFramePrompt(params: {
  /** Portrait images after the frame (image 2, 3, …), in order. */
  people: Array<{ imageIndex: number; name: string }>;
  hasPlaceSample: boolean;
  placeSampleIndex?: number;
}): { prompt: string; negativePrompt: string } {
  const who = params.people.length
    ? `Images ${params.people.map((p) => p.imageIndex).join(", ")} are the 3D portraits of ${params.people
        .map((p) => `${p.name} (image ${p.imageIndex})`)
        .join(", ")}: give each person exactly that face, hair, age and clothes. Objects come only from image 1: whatever a person holds in a portrait (a newspaper, a toy, a bag) stays out unless image 1 shows it.`
    : "";
  return {
    prompt: [
      "Image 1 is a finished frame of our hand-drawn storyboard.",
      "Re-render exactly this frame as a frame of an ultra-realistic 3D animated feature film: the same camera position, framing and lens, the same people in the same places, sizes, poses, gestures, gaze directions and facial expressions, the same objects in the same places and states, the same room and the same light direction.",
      who,
      params.hasPlaceSample && params.placeSampleIndex
        ? `Image ${params.placeSampleIndex} shows how this kind of place looks in 3D: use its materials, light and colours.`
        : "",
      STYLE_3D_PROFILE,
      "Vertical 9:16. Nobody added, nobody removed. No text, no frame, no border.",
    ]
      .filter(Boolean)
      .join(" "),
    negativePrompt: NEGATIVE_KEYFRAME_3D,
  };
}
```
