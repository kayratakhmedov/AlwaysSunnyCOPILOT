// Facts of media files (ffprobe) and the opaque, size-limited copies of
// pictures that go to the models. Shared by the WaveSpeed adapter, the
// pipeline and the render.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export const FRAME_W = 1080;
export const FRAME_H = 1920;
export const EXPORT_FPS = 30;

export interface ProbeInfo { durationSec: number; width: number; height: number; sizeBytes: number; sha256: string }

export const sha256Hex = (buf: Buffer | string): string => crypto.createHash("sha256").update(buf).digest("hex");

/** Duration, frame size, bytes and hash of a picture, a clip or a recording. */
export async function probeMedia(file: string): Promise<ProbeInfo> {
  const [{ stdout }, bytes] = await Promise.all([
    run("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=width,height", "-of", "json", file]),
    fs.readFile(file),
  ]);
  const j = JSON.parse(stdout) as { format?: { duration?: string }; streams?: Array<{ width?: number; height?: number }> };
  const v = j.streams?.find((s) => s.width && s.height);
  return { durationSec: Number.parseFloat(j.format?.duration ?? "0") || 0, width: v?.width ?? 0, height: v?.height ?? 0, sizeBytes: bytes.length, sha256: sha256Hex(bytes) };
}

export async function mediaSeconds(file: string): Promise<number> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  return Number(stdout.trim()) || 0;
}

/** Pixel format of the first video stream ("rgba", "rgb24", "yuv420p"…). */
export async function pixelFormat(file: string): Promise<string> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=pix_fmt", "-of", "csv=p=0", file]);
  return stdout.trim();
}

/** A picture with an alpha channel (straight alpha PNG of the cast, a frame with transparency). */
export const hasAlpha = (pixFmt: string): boolean => /^(rgba|bgra|argb|abgr|ya|yuva|gbrap|pal8)/.test(pixFmt) || /^rgba64|^ya16/.test(pixFmt);

/** Longest side the image and video models accept for a reference picture. */
export const MODEL_LONG_SIDE = 1536;
/** Neutral warm-grey backdrop under transparent cast pictures: no black or white halo on hair and edges. */
export const BACKDROP_HEX = "0x6E665E";

/** Size of a picture fitted to the long side, even numbers (pure, tested). */
export function fitSize(width: number, height: number, longSide = MODEL_LONG_SIDE): { w: number; h: number } {
  const k = Math.min(1, longSide / Math.max(width, height));
  const even = (v: number) => Math.max(2, Math.round((v * k) / 2) * 2);
  return { w: even(width), h: even(height) };
}

/**
 * ffmpeg arguments that lay a straight-alpha picture on the neutral backdrop
 * and fit it to the long side (pure, tested). The cast PNGs keep black RGB
 * under their transparent pixels: a backdrop drawn from the picture itself
 * (drawbox) came out black, so the backdrop is a plain colour source.
 */
export function flattenArgs(input: string, output: string, width: number, height: number, longSide = MODEL_LONG_SIDE, backdrop = BACKDROP_HEX): string[] {
  const { w, h } = fitSize(width, height, longSide);
  return ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${backdrop}:s=${w}x${h}`, "-i", input,
    "-filter_complex", `[1:v]format=rgba,scale=${w}:${h}:flags=lanczos[fg];[0:v][fg]overlay=format=auto:alpha=straight,format=rgb24[out]`,
    "-map", "[out]", "-frames:v", "1", output];
}

/**
 * The copy of a picture a model gets: opaque (alpha laid over the neutral
 * backdrop, straight alpha, so the soft edges keep their colour) and at most
 * 1536 px on the long side. Cached by content in `cacheDir`; an opaque picture
 * that already fits is returned as it is.
 */
export async function modelReadyImage(file: string, cacheDir: string, longSide = MODEL_LONG_SIDE): Promise<string> {
  const [info, fmt] = await Promise.all([probeMedia(file), pixelFormat(file)]);
  if (!hasAlpha(fmt) && Math.max(info.width, info.height) <= longSide) return file;
  const out = path.join(cacheDir, `${path.basename(file, path.extname(file))}_${info.sha256.slice(0, 12)}_${longSide}.png`);
  if (await fs.stat(out).then(() => true, () => false)) return out;
  await fs.mkdir(cacheDir, { recursive: true });
  const tmp = `${out}.${process.pid}.tmp.png`;
  await run("ffmpeg", flattenArgs(file, tmp, info.width, info.height, longSide));
  await fs.rename(tmp, out);
  return out;
}
