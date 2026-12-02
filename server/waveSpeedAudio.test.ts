/**
 * Paid audio jobs against a fetch mock of the WaveSpeed API: effects from the
 * picture, the voice guard that keeps only the effects track, and music with
 * the Sonilo fallback when ACE-Step fails. No key, no money.
 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  WAVESPEED_MUSIC_FALLBACK_MODEL,
  WAVESPEED_MUSIC_MODEL,
  WAVESPEED_SEPARATE_MODEL,
  WAVESPEED_VIDEO_SFX_MODEL,
  WaveSpeedVisualService,
  outputUrlOf,
  pickEffectsTrack,
} from "./waveSpeed";

const execFileAsync = promisify(execFile);
let root: string;
const files: Record<string, Buffer> = {};

async function tone(name: string, seconds: number, freq: number): Promise<void> {
  const p = path.join(root, name);
  await execFileAsync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${freq}:duration=${seconds}`, "-ar", "24000", p]);
  files[name] = await fs.readFile(p);
}

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-audio-test-"));
  await tone("raw_sfx.wav", 4, 900);
  await tone("voices.wav", 1, 220);
  await tone("effects.wav", 3, 1200);
  await tone("music.wav", 6, 330);
  await execFileAsync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:s=64x112:d=4:r=12", "-pix_fmt", "yuv420p", path.join(root, "picture.mp4")]);
  process.env.WAVESPEED_API_KEY = "fake-server-key";
});

after(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

function installMock(opts: { aceFails?: boolean }) {
  const original = globalThis.fetch;
  const submitted: Array<{ model: string; input: Record<string, unknown> }> = [];
  const taskFor: Record<string, string> = {
    [WAVESPEED_VIDEO_SFX_MODEL]: "pred_sfx",
    [WAVESPEED_SEPARATE_MODEL]: "pred_sep",
    [WAVESPEED_MUSIC_MODEL]: "pred_ace",
    [WAVESPEED_MUSIC_FALLBACK_MODEL]: "pred_sonilo",
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.pathname.endsWith("/media/upload/binary")) return json({ code: 200, data: { download_url: "https://cdn.example.test/in.bin" } });
    if (url.pathname.endsWith("/model/price")) return json({ code: 200, data: { currency: "USD", discounted_price: 0.02 } });
    if (url.pathname.endsWith("/balance")) return json({ code: 200, data: { balance: 5 } });
    if (url.pathname.endsWith("/predictions")) return json({ code: 200, data: { items: [] } });
    const result = url.pathname.match(/\/predictions\/(pred_[a-z]+)\/result$/);
    if (result) {
      const id = result[1];
      if (id === "pred_ace" && opts.aceFails) return json({ code: 200, data: { status: "failed", error: "mock failure" } });
      const outputs =
        id === "pred_sfx"
          ? ["https://cdn.example.test/raw_sfx.wav"]
          : id === "pred_sep"
            ? [
                { name: "voices", description: "speech", url: "https://cdn.example.test/voices.wav" },
                { name: "effects", description: "sound effects and ambience", url: "https://cdn.example.test/effects.wav" },
              ]
            : ["https://cdn.example.test/music.wav"];
      return json({ code: 200, data: { status: "completed", outputs } });
    }
    if (url.hostname === "cdn.example.test") {
      const f = files[path.basename(url.pathname)];
      return f ? new Response(new Uint8Array(f), { status: 200 }) : new Response(null, { status: 404 });
    }
    const model = url.pathname.replace(/^\/api\/v3\//, "");
    if (init?.method === "POST" && taskFor[model]) {
      submitted.push({ model, input: JSON.parse(String(init.body)) });
      return json({ code: 200, data: { id: taskFor[model], status: "created" } });
    }
    throw new Error(`Unexpected mock request: ${init?.method ?? "GET"} ${url}`);
  }) as typeof fetch;
  return { submitted, restore: () => (globalThis.fetch = original) };
}

async function seconds(file: string): Promise<number> {
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  return Number(stdout.trim());
}

test("effects from the picture, then the voice guard keeps only the effects track", async () => {
  const mock = installMock({});
  try {
    const service = new WaveSpeedVisualService({ pollIntervalMs: 0, ledgerPath: path.join(root, "ledger_sfx.json") });
    const raw = await service.generateVideoSfx({
      orderId: "o1",
      reservationKey: "o1:sfx_picture_x",
      videoPath: path.join(root, "picture.mp4"),
      destPath: path.join(root, "out_raw.wav"),
      prompt: "cups on a table",
    });
    assert.equal(mock.submitted[0].model, WAVESPEED_VIDEO_SFX_MODEL);
    assert.equal(mock.submitted[0].input.video, "https://cdn.example.test/in.bin");
    assert.ok(Math.abs((await seconds(raw.path)) - 4) < 0.1);
    const clean = await service.removeVoices({
      orderId: "o1",
      reservationKey: "o1:sfx_voice_guard_x",
      audioPath: raw.path,
      destPath: path.join(root, "out_clean.wav"),
    });
    assert.equal(mock.submitted[1].model, WAVESPEED_SEPARATE_MODEL);
    assert.match(String(mock.submitted[1].input.prompt), /voices.*effects/s);
    assert.ok(Math.abs((await seconds(clean.path)) - 3) < 0.1, "the 3-second effects track, not the voices");
  } finally {
    mock.restore();
  }
});

test("music: ACE-Step first; when it fails, Sonilo plays the same brief into its own file", async () => {
  const mock = installMock({ aceFails: true });
  try {
    const service = new WaveSpeedVisualService({ pollIntervalMs: 0, ledgerPath: path.join(root, "ledger_music.json") });
    const res = await service.generateMusic({
      orderId: "o2",
      reservationKey: "o2:music_k",
      destPath: path.join(root, "music_k.wav"),
      durationSec: 51.2,
      tags: "instrumental, dutar",
      prompt: "Gentle dutar underscore",
    });
    assert.equal(res.model, WAVESPEED_MUSIC_FALLBACK_MODEL);
    assert.match(res.path, /music_k_sonilo\.wav$/);
    const ace = mock.submitted.find((s) => s.model === WAVESPEED_MUSIC_MODEL)!;
    assert.equal(ace.input.lyrics, "[instrumental]");
    assert.equal(ace.input.duration, 52);
    const sonilo = mock.submitted.find((s) => s.model === WAVESPEED_MUSIC_FALLBACK_MODEL)!;
    assert.equal(sonilo.input.prompt, "Gentle dutar underscore");
    // A second call reuses the fallback file: nothing is bought again.
    const before = mock.submitted.length;
    const again = await service.generateMusic({
      orderId: "o2",
      reservationKey: "o2:music_k",
      destPath: path.join(root, "music_k.wav"),
      durationSec: 51.2,
      tags: "instrumental, dutar",
      prompt: "Gentle dutar underscore",
    });
    assert.equal(again.model, WAVESPEED_MUSIC_FALLBACK_MODEL);
    assert.equal(mock.submitted.length, before);
  } finally {
    mock.restore();
  }
});

test("output helpers: the effects track is found by name, else the second; any https link counts", () => {
  assert.deepEqual(
    pickEffectsTrack([{ name: "Voices", url: "https://a/1" }, { name: "Sound effects", url: "https://a/2" }]),
    { name: "Sound effects", url: "https://a/2" }
  );
  assert.deepEqual(pickEffectsTrack([{ track: "effects", url: "https://a/2" }, { track: "voices", url: "https://a/1" }]), {
    track: "effects",
    url: "https://a/2",
  });
  assert.equal(pickEffectsTrack(["https://a/1", "https://a/2"]), "https://a/2");
  // One unnamed output is not a separation: the voices may still be in it.
  assert.equal(pickEffectsTrack(["https://a/only"]), undefined);
  assert.equal(outputUrlOf({ audio_url: "https://x/y.wav" }), "https://x/y.wav");
  assert.equal(outputUrlOf({ meta: "z", link: "https://x/z.wav" }), "https://x/z.wav");
  assert.equal(outputUrlOf({ url: "http://insecure" }), "");
});
