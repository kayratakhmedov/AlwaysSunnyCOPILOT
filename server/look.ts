// The look of the series: present-day Uzbekistan painted in the manner of
// Fortiche's «Arcane» — 3D-sculpted forms under hand-painted textures. Every
// picture and clip prompt takes its style words from here, so the start
// frames (Nano Banana 2.1), the b-roll (Wan 2.2) and the talking close-ups
// (MAGI-2) speak one visual language. The cast pictures in assets/cast/ are
// the reference: the words describe what those pictures already are.
//
// What defines the Fortiche look (studied for this file):
// - technique: 3D models and sets textured by hand — visible brush strokes and
//   painted fabric, skin and plaster, flat-ish painted shading on sculpted
//   volumes (strong cheekbones, heavy brows, expressive eyes); 2D-painted
//   effects (light shafts, dust, smoke, sparks) on top of the 3D;
// - light: cinematic chiaroscuro with strong rim light; warm amber, honey and
//   sunset light on faces and accents against deep cool teal, turquoise,
//   emerald and blue shadows; atmospheric haze and volumetric light giving
//   painted depth to backgrounds;
// - never: flat vector, glossy plastic «kids' 3D», black comic-book ink
//   outlines or hatching, cel shading, photorealism.

/** The painted-3D style every start frame is drawn in. */
export const ARCANE_STYLE_EN =
  "Hand-painted painterly 3D animation still in the Fortiche Arcane aesthetic: sculpted 3D forms with visible soft brush strokes on skin, clothing and architecture, " +
  "sculpted cheekbones and brows and expressive eyes, living texture of wood, fabric, plaster and metal. " +
  "Cinematic chiaroscuro with dramatic rim lighting: warm amber, honey and sunset light on faces and accents against deep cool teal, turquoise, emerald and blue shadows, " +
  "soft atmospheric perspective and volumetric light.";

/** What the series never looks like (Nano Banana takes it as the prompt's last sentence; Wan as negative). */
export const ARCANE_NEGATIVE_EN =
  "flat 2D vector art, cel shading, heavy black ink outlines, comic-book hatching, glossy plastic children's 3D, toy-like CGI, photorealistic photo, live action, " +
  "text, letters, captions, watermark, logo, stickers, picture-in-picture, deformed hands, extra fingers";

/**
 * Present-day Uzbekistan in the painted look: real places of today, national
 * details only where the story puts them (no museum folklore, no steaming
 * plov in every shot). The list of places lives in the writer's brief; the
 * picture prompt only anchors the era, so a chaikhana close-up does not pick
 * up cars and bank counters from a list.
 */
export const UZ_TODAY_EN =
  "Present-day Uzbekistan as it is today, only what this scene has (no extra cars, shops or crowds from other places); " +
  "national details such as ikat, carved wood, a piala or a doppi only where the scene names them, never as museum folklore. " +
  "Signs, papers and screens show no readable words.";

/** Wan 2.2 ultra-fast keeps the source picture; a short anchor works better than a long style essay. */
export const WAN_STYLE_ANCHOR_EN = "Keep the hand-painted Arcane-style brushwork, rim lighting and colours of the source image.";

/** Wan's negative list (the adapter adds the authors' Chinese list). */
export const WAN_NEGATIVE_EN = "flat cel shading, black outlines, fine hatching, moire, shimmering texture, flickering outlines, photorealistic, talking, lip movement, text, frozen still frame, morphing faces, blurry, distorted hands";

/** MAGI-2 keeps the frame's look while the hero speaks. */
export const MAGI_STYLE_EN = "Keep the exact hand-painted Arcane-style look of @Image1: painterly brushwork on skin and clothes, rim lighting, warm and teal colours, the face and composition.";
