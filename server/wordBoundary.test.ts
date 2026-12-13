import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { parseBinaryFrame, parseTextFrame, pcmToWav, synthesizeAzureWithWords, wordBoundaries, type SpeechSocket } from "./azureTts.js";
import {
  boundariesToWords, captionChunks, readWordsSidecar, remapWordTimes, tightenSpeechPauses, voiceIslands,
  wordKey, wordsOffVoice, wordsSidecarPath, type WordTime,
} from "./wordTiming.js";

const run = promisify(execFile);

// Owner (Dec 2026): captions, stamps, figures and sprite switches on the exact Azure WordBoundary times,
// not the pause estimate (0.1–0.2 s off); exact after the pause cut; Uzbek words with oʻ / gʻ / ' stay whole.

test("Azure boundaries become the text's words: an Uzbek word reported in two pieces is one word", () => {
  const b = [
    { text: "Oʻzbekiston", t0: 0.10, t1: 0.20 }, // whole
    { text: "o", t0: 0.30, t1: 0.34 }, { text: "zbek", t0: 0.34, t1: 0.60 }, // oʻzbek split by the service
    { text: "tilida", t0: 0.65, t1: 0.95 },
    { text: "gʻ", t0: 1.00, t1: 1.05 }, { text: "isht", t0: 1.05, t1: 1.30 },
  ];
  const w = boundariesToWords(b, "Oʻzbekiston oʻzbek tilida, gʻisht.")!;
  assert.deepEqual(w.map((x) => x.w), ["Oʻzbekiston", "oʻzbek", "tilida,", "gʻisht."]);
  assert.deepEqual(w.map((x) => [x.t0, x.t1]), [[0.1, 0.2], [0.3, 0.6], [0.65, 0.95], [1, 1.3]]);
  // ASCII apostrophe and the typographic one are the same word.
  assert.equal(wordKey("o'zbek"), wordKey("oʻzbek"));
  assert.equal(wordKey("o’zbek"), wordKey("oʻzbek"));
  // The caption's spelling (e.g. the new alphabet) takes the voice's times by position.
  const re = boundariesToWords([{ text: "salom", t0: 0, t1: 0.3 }, { text: "dunyo", t0: 0.4, t1: 0.7 }], "salom dunyo", "Салом дунё")!;
  assert.deepEqual(re.map((x) => x.w), ["Салом", "дунё"]);
  // Boundaries that do not spell the text are not used (the recording is measured instead).
  assert.equal(boundariesToWords([{ text: "salom", t0: 0, t1: 0.3 }], "salom dunyo"), undefined);
  assert.equal(boundariesToWords([{ text: "xayr", t0: 0, t1: 0.3 }], "salom"), undefined);
});

test("captions of 1–3 words never split an Uzbek word at its apostrophe", () => {
  const words: WordTime[] = "Bu oʻzbek gʻisht emas, toʻy uchun qarz".split(" ").map((w, i) => ({ w, t0: i * 0.4, t1: i * 0.4 + 0.3 }));
  const pieces = captionChunks(words, 22, 3);
  const said = pieces.flatMap((p) => p.text.split(" "));
  assert.deepEqual(said, words.map((w) => w.w));
  for (const p of pieces) assert.ok(!/(^|\s)[ʻ'’]/u.test(p.text) && !/[ʻ'’]($|\s)/u.test(p.text), p.text);
});

test("word times after the pause cut move by exactly the silence removed before them: no drift to the end", () => {
  // 40 words, each followed by a 0.5 s pause that the cut shrinks to 0.14 s.
  const words: WordTime[] = [];
  const pieces: Array<{ t0: number; t1: number }> = [];
  let t = 0.6;
  for (let i = 0; i < 40; i++) {
    words.push({ w: `w${i}`, t0: t, t1: t + 0.3 });
    pieces.push({ t0: i === 0 ? t - 0.03 : t - 0.07, t1: t + 0.3 + 0.07 });
    t += 0.8;
  }
  const out = remapWordTimes(words, pieces);
  // Expected: the first word starts at 0.03, every next one 0.44 s later (0.3 word + 0.14 kept pause).
  out.forEach((w, i) => assert.ok(Math.abs(w.t0 - (0.03 + i * 0.44)) < 0.002, `${w.w}: ${w.t0}`));
  // A time inside a removed gap goes to the join, never backwards.
  const gap = remapWordTimes([{ w: "x", t0: 1.2, t1: 1.25 }], pieces)[0];
  assert.ok(gap.t0 >= out[0].t1 - 0.001 && gap.t0 <= out[1].t0 + 0.001);
});

async function burstWav(file: string, spans: Array<[number, number]>, total: number) {
  // Tone bursts where the "words" are, silence elsewhere (24 kHz mono).
  const expr = spans.map(([a, b]) => `between(t,${a},${b})`).join("+");
  await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `aevalsrc='0.3*sin(2*PI*220*t)*(${expr})':s=24000:d=${total}`, "-ac", "1", file]);
}

test("end to end: Azure times saved with the voice follow tightenSpeechPauses and land on the sound, the last word too", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wb-"));
  try {
    const wav = path.join(dir, "voice.wav");
    const spans: Array<[number, number]> = [];
    let t = 0.5;
    for (let i = 0; i < 24; i++) { spans.push([t, t + 0.25 + (i % 3) * 0.05]); t += 0.25 + (i % 3) * 0.05 + (i % 4 === 3 ? 0.6 : 0.09); }
    await burstWav(wav, spans, t + 0.4);
    const words = spans.map(([a, b], i) => ({ w: `w${i}`, t0: a, t1: b }));
    await fs.writeFile(wordsSidecarPath(wav), JSON.stringify(words));
    await tightenSpeechPauses(wav);
    const moved = (await readWordsSidecar(wav))!;
    assert.equal(moved.length, words.length);
    const isl = await voiceIslands(wav);
    assert.deepEqual(wordsOffVoice(moved, isl), []);
    // Every word onset within 25 ms of its burst after the cut; the last as exact as the first.
    // The first word keeps 30 ms of lead silence, shorter than the detector sees: it is checked by value.
    assert.ok(Math.abs(moved[0].t0 - 0.03) < 0.002, `first word ${moved[0].t0}`);
    const err = moved.slice(1).map((w) => Math.min(...isl.map((s) => Math.abs(s.t0 - w.t0))));
    assert.ok(Math.max(...err) < 0.025, `worst ${Math.max(...err).toFixed(3)} s`);
    assert.ok(err[err.length - 1] < 0.025, `last word ${err[err.length - 1].toFixed(3)} s`);
    // Times that were not moved after a cut are caught: they fall into silence.
    assert.ok(wordsOffVoice(words, isl).length > 0);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

/** A fake Azure WebSocket: answers the ssml frame with metadata, audio frames and turn.end. */
function fakeAzure(opts: { fail?: boolean; seen?: { url?: string; headers?: Record<string, string>; frames: string[] } } = {}) {
  return (url: string, headers: Record<string, string>): SpeechSocket => {
    const seen = opts.seen;
    if (seen) { seen.url = url; seen.headers = headers; }
    const ws: SpeechSocket = {
      binaryType: "", onopen: null, onmessage: null, onerror: null, onclose: null,
      send(frame: string) {
        seen?.frames.push(frame);
        if (!frame.startsWith("Path: ssml")) return;
        setTimeout(() => {
          if (opts.fail) { ws.onclose?.({ code: 1007, reason: "bad ssml" }); return; }
          const md = { Metadata: [
            { Type: "WordBoundary", Data: { Offset: 1_000_000, Duration: 2_000_000, text: { Text: "Salom", Length: 5 } } },
            { Type: "SentenceBoundary", Data: { Offset: 0, Duration: 9_000_000, text: { Text: "Salom dunyo", Length: 11 } } },
            { Type: "WordBoundary", Data: { Offset: 4_000_000, Duration: 3_000_000, text: { Text: "dunyo", Length: 5 } } },
          ] };
          ws.onmessage?.({ data: `Path: audio.metadata\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(md)}` });
          const head = Buffer.from("Path: audio\r\n");
          const len = Buffer.alloc(2); len.writeUInt16BE(head.length, 0);
          ws.onmessage?.({ data: Buffer.concat([len, head, Buffer.alloc(24000 * 2)]) });
          ws.onmessage?.({ data: "Path: turn.end\r\n\r\n{}" });
          ws.onclose?.({ code: 1000 });
        }, 1);
      },
      close() {},
    };
    setTimeout(() => ws.onopen?.({}), 1);
    return ws;
  };
}

test("Azure WebSocket: key in a header (never the URL), word boundaries enabled, WAV and word times back", async () => {
  const env = { AZURE_SPEECH_REGION: "switzerlandwest", AZURE_SPEECH_KEY: "test-key-not-real" } as NodeJS.ProcessEnv;
  const seen = { frames: [] as string[] } as { url?: string; headers?: Record<string, string>; frames: string[] };
  const r = await synthesizeAzureWithWords("<speak>Salom dunyo</speak>", env, fakeAzure({ seen }));
  assert.match(seen.url!, /^wss:\/\/switzerlandwest\.tts\.speech\.microsoft\.com\/cognitiveservices\/websocket\/v1\?X-ConnectionId=[0-9a-f]{32}$/);
  assert.ok(!seen.url!.includes("test-key"), "the key never goes into the URL");
  assert.equal(seen.headers!["Ocp-Apim-Subscription-Key"], "test-key-not-real");
  const ctx = seen.frames.find((f) => f.startsWith("Path: synthesis.context"))!;
  assert.match(ctx, /"wordBoundaryEnabled":true/);
  assert.match(ctx, /"outputFormat":"raw-24khz-16bit-mono-pcm"/);
  assert.equal(r.audio.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(r.audio.readUInt32LE(24), 24000);
  assert.deepEqual(r.boundaries, [{ text: "Salom", t0: 0.1, t1: 0.3 }, { text: "dunyo", t0: 0.4, t1: 0.7 }]);
  // A refused line is an error with the service's reason (the caller falls back to REST).
  await assert.rejects(synthesizeAzureWithWords("<speak>x</speak>", env, fakeAzure({ fail: true })), /1007: bad ssml/);
  await assert.rejects(synthesizeAzureWithWords("<speak>x</speak>", {} as NodeJS.ProcessEnv, fakeAzure()), /не настроен/);
});

test("Azure frames: text and binary headers parsed; only word boundaries kept; WAV header right", () => {
  assert.deepEqual(parseTextFrame("Path: turn.end\r\nX-RequestId: 1\r\n\r\n{}"), { path: "turn.end", body: "{}" });
  const head = Buffer.from("X-RequestId: 1\r\nPath: audio\r\n");
  const len = Buffer.alloc(2); len.writeUInt16BE(head.length, 0);
  const f = parseBinaryFrame(Buffer.concat([len, head, Buffer.from([1, 2, 3, 4])]));
  assert.equal(f.path, "audio");
  assert.deepEqual([...f.audio], [1, 2, 3, 4]);
  assert.deepEqual(wordBoundaries("not json"), []);
  const wav = pcmToWav(Buffer.alloc(480));
  assert.equal(wav.length, 44 + 480);
  assert.equal(wav.readUInt32LE(40), 480);
});
