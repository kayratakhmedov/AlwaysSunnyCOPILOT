// Does a talking clip's own sound follow our line? (live MAGI-2 probe,
// 2026-12-14: given the Azure line as its audio reference, the model made its
// own sound with bursts after the line had ended, and the mouth moved to that
// sound for all 4 s; laid over with the clean Azure track the lips miss.)
// Free: two loudness envelopes from ffmpeg and their correlation.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Envelope step: 40 ms (25 frames a second). */
export const ENVELOPE_HZ = 25;
/** Below this correlation the clip's sound does not follow the line. */
export const LINE_FOLLOW_MIN_R = 0.35;

export async function loudnessEnvelope(file: string, seconds: number): Promise<number[]> {
  const { stdout } = await run("ffmpeg", ["-v", "error", "-i", file, "-vn", "-t", String(seconds), "-f", "s16le", "-ac", "1", "-ar", "16000", "-"], { encoding: "buffer", maxBuffer: 64 << 20 });
  const buf = stdout as unknown as Buffer;
  const hop = 16000 / ENVELOPE_HZ;
  const n = Math.round(seconds * ENVELOPE_HZ);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    let sum = 0, cnt = 0;
    for (let k = i * hop; k < (i + 1) * hop && (k + 1) * 2 <= buf.length; k++) { const v = buf.readInt16LE(k * 2); sum += v * v; cnt++; }
    out.push(cnt ? Math.sqrt(sum / cnt) : 0);
  }
  return out;
}

export function correlation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 0;
  const ma = a.slice(0, n).reduce((s, v) => s + v, 0) / n, mb = b.slice(0, n).reduce((s, v) => s + v, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/**
 * Best correlation of the clip's sound with the line within ±120 ms; a warning
 * when the clip does not carry our line (its mouth then moves to other sound).
 */
export function lineFollowVerdict(line: number[], clip: number[]): { r: number; warning?: string } {
  let r = -1;
  for (let lag = -3; lag <= 3; lag++) {
    const a = lag >= 0 ? line.slice(0, line.length - lag) : line.slice(-lag);
    const b = lag >= 0 ? clip.slice(lag) : clip.slice(0, clip.length + lag);
    r = Math.max(r, correlation(a, b));
  }
  r = Number(r.toFixed(2));
  return r < LINE_FOLLOW_MIN_R
    ? { r, warning: `звук клипа не следует за репликой (r=${r}): модель озвучила своё, губы не совпадут с голосом Azure` }
    : { r };
}

export async function checkLineFollow(clipPath: string, linePath: string, seconds: number): Promise<{ r: number; warning?: string }> {
  const [line, clip] = await Promise.all([loudnessEnvelope(linePath, seconds), loudnessEnvelope(clipPath, seconds)]);
  return lineFollowVerdict(line, clip);
}
