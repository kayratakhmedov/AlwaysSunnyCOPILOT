// Prompt parts for redrawing Blender blockout frames, built from layout.json.
// English only (prompts to models are English, see server/promptLanguage.ts).
//
// Props come from the location file (tools/previs_test/sets/*.json): every
// shot of one scene uses the same file, so the same objects with the same
// description and colour are asked for in every shot.

import { describeMove, expectedMove, type LayoutWithProps } from "./backgroundCheck";

type LayoutBox = { in_frame_share: number; box: number[] };
export type PromptLayout = LayoutWithProps & {
  frames: { props?: Record<string, LayoutBox> }[];
  meta?: { props?: Record<string, string>; camera_moves?: boolean };
};

function place(b: number[]): string {
  // layout boxes: bottom-left origin, may extend past the frame
  const x0 = Math.max(0, b[0]), x1 = Math.min(1, b[2]);
  const top = 1 - Math.min(1, b[3]), bottom = 1 - Math.max(0, b[1]);
  const cx = (x0 + x1) / 2, cy = (top + bottom) / 2;
  const h = cx < 0.33 ? "left" : cx > 0.67 ? "right" : "centre";
  const v = cy < 0.33 ? "upper" : cy > 0.67 ? "lower" : "middle";
  const wide = x1 - x0 > 0.8 ? "across the whole width" : `${v} ${h}`;
  return wide;
}

/** "Objects:" list for one frame: every named prop at least partly visible,
 *  with its description and where it stands. */
export function propsPrompt(layout: PromptLayout, which: "first" | "last"): string {
  const row = which === "first" ? layout.frames[0] : layout.frames[layout.frames.length - 1];
  const looks = layout.meta?.props ?? {};
  const props: Record<string, LayoutBox> = (row?.props as Record<string, LayoutBox> | undefined) ?? {};
  const items = Object.entries(props)
    .filter(([name, p]) => p.in_frame_share > 0.15 && looks[name])
    .map(([name, p]) => `${looks[name]} (${place(p.box)})`);
  if (!items.length) return "";
  return `Objects: each coloured block of the layout becomes exactly this object, in the same place, size and colour family; nothing else is added: ${items.join("; ")}.`;
}

/** Prompt for the LAST frame as an edit of the finished first frame.
 *  Image order: 1 = finished first frame, 2 = grey layout of the last frame,
 *  3..(2+portraits) = portraits, last = style sheet. */
export function lastFrameEditPrompt(opts: {
  layout: PromptLayout;
  portraits: number;
  cast: string;
  fixHint?: string;
}): string {
  const mv = expectedMove(opts.layout);
  const camera = mv ? describeMove(mv) : opts.layout.meta?.camera_moves === false ? "the camera does not move" : "";
  const styleIdx = 3 + opts.portraits;
  return [
    "Image 1 is the finished first frame of a shot. Image 2 is the grey 3D layout of the last frame of the same shot.",
    "Edit image 1 into the last frame: move and pose only the people exactly as in image 2 (positions, sizes, facing directions, arm and head poses).",
    "Everything else stays exactly as in image 1: every object, the ground, the walls, the plants, all colours and the light; the same number of objects in the same places. Do not redraw the background.",
    camera ? `Camera from image 1 to this frame: ${camera}.` : "",
    opts.portraits === 1
      ? "Image 3 is the character portrait: keep the face and clothes."
      : opts.portraits > 1
        ? `Images 3 to ${2 + opts.portraits} are the character portraits: keep their faces and clothes.`
        : "",
    `Keep the drawing style of image 1 and image ${styleIdx}.`,
    opts.cast,
    propsPrompt(opts.layout, "last"),
    "No text, no letters, no captions, no speech bubbles, no frame border.",
    opts.fixHint ?? "",
  ]
    .filter(Boolean)
    .join(" ");
}
