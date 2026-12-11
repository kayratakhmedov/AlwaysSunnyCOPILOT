// Free framing check before paying for a clip.
//
// A look frame (Nano Banana redraw of a Blender blockout frame) must keep the
// blockout's staging: who is where and how big. The video model follows the
// first and last frames more than the blockout motion, so a look frame with a
// figure in the wrong place ruins a $0.20 clip. This module compares figure
// boxes found in the look frame (Gemini vision, free tier) with the boxes
// Blender measured (layout.json) and returns issues plus an English fix hint
// for the redraw prompt.
//
// All boxes here are normalised 0..1 with the origin at the TOP-left:
// [x0, y0, x1, y1]. layout.json uses a bottom-left origin and is converted.

export type Box = [number, number, number, number];

export type ExpectedFigure = {
  name: string;
  box: Box; // clipped to the frame, top-left origin
  inFrameShare: number;
};

export type DetectedFigure = { name: string; box: Box | null };

export type Detection = { figures: DetectedFigure[]; extraPeople: number };

export type FramingTolerance = {
  centerX: number; // hard: max shift of a box centre, share of frame width
  gapRatio: [number, number]; // hard: detected/expected horizontal gap between two figures
  minGap: number; // gaps narrower than this in the blockout are not checked
  heightHard: [number, number]; // hard: detected/expected visible height
  heightSoft: [number, number]; // warning only (image models zoom in a little)
  top: number; // warning only: shift of the head line, share of frame height
};

// Measured on the 2026-12-11 test: Nano Banana zooms full-body shots in by
// about 1.8x and the clip is still fine, while a figure in the wrong place or
// at the wrong distance from a partner ruins the clip. So placement is hard,
// scale is soft.
export const DEFAULT_TOLERANCE: FramingTolerance = {
  centerX: 0.15,
  gapRatio: [0.65, 1.5],
  minGap: 0.15,
  heightHard: [0.5, 2.2],
  heightSoft: [0.7, 1.4],
  top: 0.1,
};

export type FramingVerdict = {
  ok: boolean;
  issues: string[]; // Russian, block the clip
  warnings: string[]; // Russian, logged only
  fixHint: string; // English, appended to the redraw prompt
};

type LayoutActor = { in_frame_share: number; box: number[]; height_share: number };
export type BlockoutLayout = { frames: { frame: number; actors: Record<string, LayoutActor> }[] };

const clip01 = (v: number) => Math.min(1, Math.max(0, v));

/** Expected figures for the first or last frame of a blockout layout. */
export function expectedFromLayout(layout: BlockoutLayout, which: "first" | "last"): ExpectedFigure[] {
  const row = which === "first" ? layout.frames[0] : layout.frames[layout.frames.length - 1];
  if (!row) return [];
  return Object.entries(row.actors)
    .filter(([, a]) => a.in_frame_share > 0)
    .map(([name, a]) => {
      const [x0, y0, x1, y1] = a.box;
      // bottom-left → top-left, clipped to what the camera sees
      const box: Box = [clip01(x0), clip01(1 - y1), clip01(x1), clip01(1 - y0)];
      return { name, box, inFrameShare: a.in_frame_share };
    });
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const human = (name: string) => name.charAt(0) + name.slice(1).toLowerCase();

function where(box: Box): string {
  const cx = (box[0] + box[2]) / 2;
  const side = cx < 0.33 ? "left" : cx > 0.67 ? "right" : "centre";
  return `${side} of the frame (box centre at ${pct(cx)} of the width, head at ${pct(box[1])} from the top, visible height ${pct(box[3] - box[1])} of the frame)`;
}

/** Compare detected figures with the blockout. Pure, no network. */
export function compareFraming(
  expected: ExpectedFigure[],
  detection: Detection,
  tol: FramingTolerance = DEFAULT_TOLERANCE,
): FramingVerdict {
  const issues: string[] = [];
  const warnings: string[] = [];
  const fix = new Set<string>();
  const cx = (b: Box) => (b[0] + b[2]) / 2;
  const found: { e: ExpectedFigure; d: Box }[] = [];
  for (const e of expected) {
    const d = detection.figures.find((f) => f.name.toUpperCase() === e.name.toUpperCase());
    if (!d?.box) {
      // a figure barely in the blockout frame may legitimately be missing
      if (e.inFrameShare >= 0.5) {
        issues.push(`${e.name}: нет в кадре, а в болванке есть`);
        fix.add(e.name);
      }
      continue;
    }
    found.push({ e, d: d.box });
    const full = e.inFrameShare >= 0.95; // a box cut by the edge has a shifted centre
    if (full && Math.abs(cx(d.box) - cx(e.box)) > tol.centerX) {
      issues.push(`${e.name}: по горизонтали ${pct(cx(d.box))} вместо ${pct(cx(e.box))}`);
      fix.add(e.name);
    }
    const eh = e.box[3] - e.box[1];
    const ratio = eh > 0 ? (d.box[3] - d.box[1]) / eh : 1;
    const hmsg = `${e.name}: рост ${pct(d.box[3] - d.box[1])} кадра вместо ${pct(eh)}`;
    if (ratio < tol.heightHard[0] || ratio > tol.heightHard[1]) {
      issues.push(hmsg);
      fix.add(e.name);
    } else if (ratio < tol.heightSoft[0] || ratio > tol.heightSoft[1]) warnings.push(hmsg);
    if (full && Math.abs(d.box[1] - e.box[1]) > tol.top) warnings.push(`${e.name}: голова на ${pct(d.box[1])} сверху вместо ${pct(e.box[1])}`);
  }
  for (let i = 0; i < found.length; i++)
    for (let j = i + 1; j < found.length; j++) {
      const a = found[i], b = found[j];
      const eg = cx(b.e.box) - cx(a.e.box);
      const dg = cx(b.d) - cx(a.d);
      // a figure cut by the frame edge has a shifted centre: its gaps are not comparable
      if (Math.abs(eg) < tol.minGap || a.e.inFrameShare < 0.95 || b.e.inFrameShare < 0.95) continue;
      const pair = `${a.e.name} и ${b.e.name}`;
      if (Math.sign(eg) !== Math.sign(dg)) {
        issues.push(`${pair}: поменялись местами слева направо`);
      } else {
        const r = Math.abs(dg) / Math.abs(eg);
        if (r < tol.gapRatio[0] || r > tol.gapRatio[1])
          issues.push(`${pair}: расстояние ${pct(Math.abs(dg))} ширины вместо ${pct(Math.abs(eg))}`);
        else continue;
      }
      fix.add(a.e.name);
      fix.add(b.e.name);
    }
  if (detection.extraPeople > 0) issues.push(`лишние люди на переднем плане: ${detection.extraPeople}`);
  const hints = expected.filter((e) => fix.has(e.name)).map((e) => `${human(e.name)} must be at the ${where(e.box)}.`);
  if (detection.extraPeople > 0) hints.push(`No other people in the foreground besides ${expected.map((e) => human(e.name)).join(", ")}.`);
  const fixHint = hints.length
    ? `The previous attempt broke the layout of image 1. Fix it exactly: ${hints.join(" ")} Keep the left-to-right order and the distances between the people from image 1.`
    : "";
  return { ok: issues.length === 0, issues, warnings, fixHint };
}

export type CastLook = { name: string; look: string };

/** Detection prompt for a vision model. English, names only as labels. */
export function detectionPrompt(cast: CastLook[]): string {
  return [
    "Find these people in the image and return their bounding boxes.",
    ...cast.map((c) => `- ${c.name}: ${c.look}`),
    "Each box covers the whole visible body including hair and feet, only the part inside the image.",
    'Answer only JSON: {"figures":[{"name":"<label>","box_2d":[ymin,xmin,ymax,xmax]}],"extra_people":<number>}.',
    "extra_people counts other people not in the list whose height is at least a quarter of the image height; ignore small background passers-by.",
    "Coordinates are integers 0..1000 with the origin at the top-left. Use \"box_2d\": null for a listed person who is not in the image.",
  ].join("\n");
}

/** Parse a vision answer. Tolerates code fences and a bare array. */
export function parseDetection(text: string, cast: CastLook[]): Detection {
  const raw = text.replace(/```(?:json)?/g, "").trim();
  const start = raw.search(/[[{]/);
  if (start < 0) throw new Error("В ответе зрения нет JSON.");
  const json = JSON.parse(raw.slice(start, Math.max(raw.lastIndexOf("}"), raw.lastIndexOf("]")) + 1));
  const list: any[] = Array.isArray(json) ? json : Array.isArray(json?.figures) ? json.figures : [];
  const names = new Set(cast.map((c) => c.name.toUpperCase()));
  const figures: DetectedFigure[] = [];
  for (const c of cast) {
    const hit = list.find((f) => String(f?.name ?? f?.label ?? "").toUpperCase() === c.name.toUpperCase());
    const b = hit?.box_2d;
    const box: Box | null =
      Array.isArray(b) && b.length === 4 && b.every((v: unknown) => typeof v === "number")
        ? [clip01(b[1] / 1000), clip01(b[0] / 1000), clip01(b[3] / 1000), clip01(b[2] / 1000)]
        : null;
    figures.push({ name: c.name, box });
  }
  // unlisted entries count only when they are big (foreground)
  const unknown = list.filter((f) => {
    if (names.has(String(f?.name ?? f?.label ?? "").toUpperCase())) return false;
    const b = f?.box_2d;
    return Array.isArray(b) && b.length === 4 && (b[2] - b[0]) / 1000 >= 0.25;
  }).length;
  const extra = Number(Array.isArray(json) ? 0 : json?.extra_people ?? 0);
  return { figures, extraPeople: Math.max(0, Number.isFinite(extra) ? extra : 0) + unknown };
}

export type Detector = (imagePng: Buffer, cast: CastLook[]) => Promise<Detection>;

/** Gemini vision detector (free tier). Key comes from the environment only. */
export function geminiDetector(model = process.env.FRAMING_CHECK_MODEL || "gemini-3.5-flash"): Detector {
  return async (imagePng, cast) => {
    const { GoogleGenAI } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const res = await ai.models.generateContent({
      model,
      contents: [
        {
          role: "user",
          parts: [{ inlineData: { mimeType: "image/png", data: imagePng.toString("base64") } }, { text: detectionPrompt(cast) }],
        },
      ],
      config: { temperature: 0, responseMimeType: "application/json" },
    });
    return parseDetection(res.text ?? "", cast);
  };
}

/** Run the check on one look frame. A vision answer that misses a figure the
 *  blockout clearly shows is asked once more before it counts as a defect. */
export async function checkFraming(
  imagePng: Buffer,
  expected: ExpectedFigure[],
  cast: CastLook[],
  detect: Detector,
  tol: FramingTolerance = DEFAULT_TOLERANCE,
): Promise<FramingVerdict & { detection: Detection }> {
  const listed = cast.filter((c) => expected.some((e) => e.name.toUpperCase() === c.name.toUpperCase()));
  const missing = (d: Detection) =>
    expected.some((e) => e.inFrameShare >= 0.5 && !d.figures.find((f) => f.name.toUpperCase() === e.name.toUpperCase())?.box);
  let detection = await detect(imagePng, listed);
  if (missing(detection)) detection = await detect(imagePng, listed);
  return { ...compareFraming(expected, detection, tol), detection };
}
