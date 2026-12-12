// Layers of the collage and of the hero puppet: cut-out edges, the camera
// window over a canvas with headroom, and the blurred backdrop made once.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * Contract for any prop or object layer the image model draws to be cut out:
 * one flat, saturated background that the object does not contain, no floor,
 * no cast shadow, nothing touching the edges. Background removal then leaves
 * a clean edge (tools/alpha_edge.py checks and cleans what remains).
 */
export const PROP_CUTOUT_PROMPT_EN =
  "Isolated object only, centred, fully inside the frame with a margin on every side. " +
  "Plain flat solid chroma-green (#00B140) background, one uniform colour, no gradient, no texture, no floor, no horizon, " +
  "no cast shadow, no reflection, no contact shadow. No people, no faces, no text.";

/** Whether an image task for a cut-out layer carries the contract (checked before payment). */
export function propPromptIssues(prompt: string): string[] {
  const out: string[] = [];
  if (!/plain flat solid/i.test(prompt)) out.push("нет однотонного фона под вырезку");
  if (!/no cast shadow/i.test(prompt)) out.push("не запрещена тень — вырезка оставит грязное пятно");
  if (!/no people, no faces/i.test(prompt)) out.push("не запрещены люди и лица");
  return out;
}

export interface EdgeReport { halo_share: number; holes: number; crumbs: number; issues: string[] }

const tool = (root = process.cwd()) => path.resolve(root, "tools/alpha_edge.py");
const bgArg = (bg?: [number, number, number]) => (bg ? ["--bg", bg.join(",")] : []);

/** Edge of a cut-out: light fringe of the old background, holes inside, crumbs around. */
export async function alphaEdgeCheck(png: string, bg?: [number, number, number]): Promise<EdgeReport> {
  const r = await run("python3", ["-I", tool(), "check", png, ...bgArg(bg)]).catch((e: { stdout?: string }) => ({ stdout: e.stdout ?? "" }));
  return JSON.parse(String(r.stdout).trim().split("\n").pop() || "{}") as EdgeReport;
}

/** Clean a cut-out: un-mix the old background from the soft edge, erode 1 px, drop crumbs. Returns the check of the result. */
export async function alphaEdgeClean(png: string, out: string, bg?: [number, number, number]): Promise<EdgeReport> {
  const r = await run("python3", ["-I", tool(), "clean", png, out, ...bgArg(bg)]).catch((e: { stdout?: string }) => ({ stdout: e.stdout ?? "" }));
  return JSON.parse(String(r.stdout).trim().split("\n").pop() || "{}") as EdgeReport;
}

/**
 * The camera window over a canvas: zoom ≥ 1 (never shows more than the
 * canvas), centre wherever asked, then clamped so the window stays inside the
 * canvas whatever the push, drift, parallax or shake. No empty edge can show.
 */
export function cameraWindow(canvas: { w: number; h: number }, frame: { w: number; h: number },
  cam: { zoom: number; cx: number; cy: number; dx?: number; dy?: number }): { x: number; y: number; w: number; h: number } {
  const fit = Math.min(canvas.w / frame.w, canvas.h / frame.h);
  const zoom = Math.max(1, Number.isFinite(cam.zoom) ? cam.zoom : 1);
  const w = (frame.w * fit) / zoom, h = (frame.h * fit) / zoom;
  const cx = cam.cx * canvas.w + (cam.dx ?? 0), cy = cam.cy * canvas.h + (cam.dy ?? 0);
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : (lo + hi) / 2));
  return { x: clamp(cx - w / 2, 0, canvas.w - w), y: clamp(cy - h / 2, 0, canvas.h - h), w, h };
}

/**
 * The blurred backdrop for a hero close-up (depth of field), made once per
 * picture and blur and cached next to it. Blur is never computed per frame:
 * on a 1080×1920 layer that made rendering 5–10× slower.
 */
export async function blurredBackdrop(art: string, sigma = 14, size = { w: 1080, h: 1920 }): Promise<string> {
  const st = await fs.stat(art);
  const key = crypto.createHash("sha1").update(`${path.resolve(art)}|${st.size}|${st.mtimeMs}|${sigma}|${size.w}x${size.h}`).digest("hex").slice(0, 12);
  const out = path.join(path.dirname(art), `${path.basename(art, path.extname(art))}.blur_${key}.png`);
  try { await fs.access(out); return out; } catch { /* not made yet */ }
  const tmp = `${out}.${process.pid}.tmp.png`;
  await run("ffmpeg", ["-y", "-v", "error", "-i", art, "-vf",
    `scale=${size.w}:${size.h}:force_original_aspect_ratio=increase,crop=${size.w}:${size.h},gblur=sigma=${sigma},eq=brightness=-0.04:saturation=0.85`,
    "-frames:v", "1", tmp]);
  await fs.rename(tmp, out);
  return out;
}

/** Soft shadow under a hero layer: seats a cut-out head or figure on the art instead of floating on it. */
export const HERO_SHADOW = { margin: 28, dy: 12, sigma: 10, opacity: 0.42 } as const;

/**
 * FFmpeg chain: an RGBA layer [inLabel] becomes [outLabel], the same layer with
 * a soft shadow below it, padded by HERO_SHADOW.margin on every side. Overlay
 * it HERO_SHADOW.margin px up and left of where the bare layer would go.
 */
export function softShadowChain(inLabel: string, outLabel: string, s = HERO_SHADOW): string {
  const m = s.margin;
  return `[${inLabel}]split[${outLabel}_l][${outLabel}_s];` +
    `[${outLabel}_l]pad=iw+${2 * m}:ih+${2 * m}:${m}:${m}:color=black@0[${outLabel}_lp];` +
    `[${outLabel}_s]pad=iw+${2 * m}:ih+${2 * m}:${m}:${m + s.dy}:color=black@0,` +
    `colorchannelmixer=rr=0:gg=0:bb=0:aa=${s.opacity},gblur=sigma=${s.sigma}[${outLabel}_sh];` +
    `[${outLabel}_sh][${outLabel}_lp]overlay=0:0:format=auto[${outLabel}]`;
}

/** Focus of the camera kept in 0–1: outside it zoompan would show beyond the art. */
export const clampFocus = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);
