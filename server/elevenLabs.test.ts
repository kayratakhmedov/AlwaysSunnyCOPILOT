import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DEFAULT_STS_MODEL, DEFAULT_TTS_MODEL, ElevenLabsError, convertMagiVoice, elevenLabsConfig, synthesizeBrollVoice, ttsRequest, voiceSlot } from "./elevenLabs.js";
import { mediaSeconds } from "./media.js";

const run = promisify(execFile);
const READY = { ELEVENLABS_API_KEY: "test-key", ELEVENLABS_VOICE_KEEPER: "vk", ELEVENLABS_VOICE_DAUGHTER: "vd", ELEVENLABS_VOICE_MECHANIC: "vm" };

test("ElevenLabs slots: pending until both the key and the hero's voice_id are set; reasons name variables only", () => {
  assert.deepEqual(voiceSlot("keeper", {}), { ready: false, reason: "нет ELEVENLABS_API_KEY" });
  assert.deepEqual(voiceSlot("daughter", { ELEVENLABS_API_KEY: "k" }), { ready: false, reason: "нет ELEVENLABS_VOICE_DAUGHTER" });
  assert.deepEqual(voiceSlot("mechanic", READY), { ready: true, voiceId: "vm" });
  const c = elevenLabsConfig({});
  assert.equal(c.ttsModel, DEFAULT_TTS_MODEL);
  assert.equal(c.ttsModel, "eleven_v4");
  assert.equal(c.stsModel, DEFAULT_STS_MODEL);
  assert.equal(c.stsOn, true);
  assert.equal(elevenLabsConfig({ ELEVENLABS_STS: "off" }).stsOn, false);
  const r = ttsRequest("Bank toʻyga kelmaydi.", "vk", elevenLabsConfig({ ELEVENLABS_LANGUAGE_CODE: "uz" }));
  assert.match(r.url, /\/v1\/text-to-speech\/vk\?/);
  assert.deepEqual(r.body, { text: "Bank toʻyga kelmaydi.", model_id: "eleven_v4", language_code: "uz" });
});

test("ElevenLabs: TTS and STS against a mock; STS keeps the clip's length; an unset slot or an HTTP error never crashes silently", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-el-"));
  try {
    const tone = path.join(dir, "tone.mp3");
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=300:duration=2.4", tone]);
    const bytes = await fs.readFile(tone);
    const seen: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
    const okFetch = async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string>, body: init.body });
      return new Response(bytes, { status: 200 });
    };
    const vo = await synthesizeBrollVoice({ text: "Bank toʻyga kelmaydi.", speaker: "keeper", outPath: path.join(dir, "vo.mp3"), env: READY, fetchImpl: okFetch });
    assert.ok(Math.abs(vo.durationSec - 2.4) < 0.1);
    assert.equal(seen[0].headers["xi-api-key"], "test-key");
    assert.equal(JSON.parse(String(seen[0].body)).model_id, "eleven_v4");

    const clip = path.join(dir, "clip.mp4");
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=gray:s=64x112:d=4.0", "-f", "lavfi", "-i", "sine=frequency=200:duration=4.0", "-shortest", "-c:v", "libx264", "-c:a", "aac", clip]);
    const sts = await convertMagiVoice({ clipPath: clip, speaker: "daughter", outPath: path.join(dir, "sts.wav"), env: READY, fetchImpl: okFetch });
    assert.match(seen[1].url, /speech-to-speech\/vd/);
    assert.ok(seen[1].body instanceof FormData);
    assert.ok(Math.abs((await mediaSeconds(sts.path)) - (await mediaSeconds(clip))) < 0.08, "the recoloured voice keeps the clip's timeline");

    await assert.rejects(synthesizeBrollVoice({ text: "x", speaker: "keeper", outPath: path.join(dir, "n.mp3"), env: {}, fetchImpl: okFetch }), ElevenLabsError);
    const denied = async () => new Response("invalid key", { status: 401 });
    await assert.rejects(synthesizeBrollVoice({ text: "x", speaker: "keeper", outPath: path.join(dir, "d.mp3"), env: READY, fetchImpl: denied }), (e: unknown) => e instanceof ElevenLabsError && e.status === 401);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
