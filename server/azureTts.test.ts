import { test } from "node:test";
import assert from "node:assert/strict";
import { AZURE_VOICES, azureVoiceFor, buildSsml, prosodyFor, synthesizeAzure, ttsProvider, withPauses } from "./azureTts";
import { STUDIO_CAST } from "./cast";

test("every hero has an Azure voice in both languages, and no two heroes share one", () => {
  for (const c of STUDIO_CAST) {
    assert.ok(AZURE_VOICES[c.id]?.ru && AZURE_VOICES[c.id]?.uz, c.id);
  }
  const heroes = Object.entries(AZURE_VOICES).filter(([id]) => id !== "MASHA" && id !== "MADINA");
  const names = heroes.map(([, v]) => v.ru.name);
  assert.equal(new Set(names).size, names.length, "voices repeat");
  assert.equal(AZURE_VOICES.MADINA.uz.name, "uz-UZ-MadinaNeural");
  assert.equal(AZURE_VOICES.MASHA.ru.name, "ru-RU-SvetlanaNeural");
});

test("guests get a free voice of their gender and age, never a hero's", () => {
  const heroes = new Set(Object.values(AZURE_VOICES).flatMap((v) => [v.ru.name, v.uz.name]));
  const girl = azureVoiceFor("X01", "uz", { gender: "female", ageYears: 8 });
  assert.match(girl.name, /Xiaoshuang/);
  const used = new Set<string>();
  const a = azureVoiceFor("X02", "ru", { gender: "male", ageYears: 40 }, used);
  used.add(a.name);
  const b = azureVoiceFor("X03", "ru", { gender: "male", ageYears: 40 }, used);
  assert.notEqual(a.name, b.name);
  assert.ok(!heroes.has(a.name) && !heroes.has(b.name));
});

test("provider: auto picks Azure only when key and region are set; explicit choice wins", () => {
  assert.equal(ttsProvider({}), "gemini");
  assert.equal(ttsProvider({ AZURE_SPEECH_KEY: "k", AZURE_SPEECH_REGION: "switzerlandwest" }), "azure");
  assert.equal(ttsProvider({ AZURE_SPEECH_KEY: "k", AZURE_SPEECH_REGION: "x", TTS_PROVIDER: "gemini" }), "gemini");
});

test("voice director: delivery notes move pace, pitch and loudness the right way", () => {
  const surprised = prosodyFor("surprised, half-laughing");
  assert.ok(surprised.rate > 0 && surprised.pitch > 0);
  const tired = prosodyFor("tired, a little sad");
  assert.ok(tired.rate < 0 && tired.pitch < 0 && tired.volume < 0);
  assert.ok(prosodyFor("whispering a secret").volume <= -20);
  assert.equal(prosodyFor("hesitant").leadBreakMs, 250);
  assert.deepEqual(prosodyFor(""), { rate: 0, pitch: 0, volume: 0, leadBreakMs: 0 });
  const wild = prosodyFor("excited happy laughing fast hurried loud shouting surprised");
  assert.ok(wild.rate <= 20 && wild.pitch <= 12 && wild.volume <= 30);
});

test("SSML: native voice plain, multilingual inside <lang>, HD without prosody, text escaped, pauses", () => {
  const native = buildSsml("Salom!", "uz", AZURE_VOICES.MADINA.uz, "warm");
  assert.match(native, /<voice name="uz-UZ-MadinaNeural"><prosody rate="-5%" pitch="-2%" volume="-4%">Salom!<\/prosody>/);
  assert.doesNotMatch(native, /<lang /);
  const hd = buildSsml("Ой — подожди… <b>", "ru", AZURE_VOICES.P04.ru, "excited");
  assert.match(hd, /<lang xml:lang="ru-RU">/);
  assert.doesNotMatch(hd, /<prosody/);
  assert.match(hd, /Ой <break time="220ms"\/> подожди <break time="350ms"\/> &lt;b&gt;/);
  const boy = buildSsml("Кто первый?", "ru", AZURE_VOICES.P12.ru, "excited");
  assert.match(boy, /rate="\+14%" pitch="\+18%"/);
  assert.equal(withPauses("a & b"), "a &amp; b");
});

test("REST call: right host and headers, WAV back; errors are explained", async () => {
  let seen: { url: string; headers: Record<string, string> } | undefined;
  const wav = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(2000)]);
  const ok = (async (url: string, init: any) => {
    seen = { url, headers: init.headers };
    return new Response(wav, { status: 200 });
  }) as unknown as typeof fetch;
  const out = await synthesizeAzure("<speak/>", { AZURE_SPEECH_KEY: "k", AZURE_SPEECH_REGION: "switzerlandwest" }, ok);
  assert.equal(out.length, wav.length);
  assert.equal(seen!.url, "https://switzerlandwest.tts.speech.microsoft.com/cognitiveservices/v1");
  assert.equal(seen!.headers["X-Microsoft-OutputFormat"], "riff-24khz-16bit-mono-pcm");
  let tries = 0;
  const bad = (async () => (tries++, new Response("quota", { status: 429, headers: { "Retry-After": "0" } }))) as unknown as typeof fetch;
  await assert.rejects(synthesizeAzure("<speak/>", { AZURE_SPEECH_KEY: "k", AZURE_SPEECH_REGION: "r" }, bad), /HTTP 429/);
  assert.equal(tries, 3, "a busy service is asked three times before giving up");
  // One refused line (hard simulation): asked again, the line is voiced.
  let n = 0;
  const flaky = (async () => (++n === 1 ? new Response("busy", { status: 503, headers: { "Retry-After": "0" } }) : new Response(wav, { status: 200 }))) as unknown as typeof fetch;
  assert.equal((await synthesizeAzure("<speak/>", { AZURE_SPEECH_KEY: "k", AZURE_SPEECH_REGION: "r" }, flaky)).length, wav.length);
  let denied = 0;
  const wrongKey = (async () => (denied++, new Response("bad key", { status: 401 }))) as unknown as typeof fetch;
  await assert.rejects(synthesizeAzure("<speak/>", { AZURE_SPEECH_KEY: "k", AZURE_SPEECH_REGION: "r" }, wrongKey), /HTTP 401/);
  assert.equal(denied, 1, "a wrong key is not asked again");
  await assert.rejects(synthesizeAzure("<speak/>", {}, ok), /не настроен/);
});
