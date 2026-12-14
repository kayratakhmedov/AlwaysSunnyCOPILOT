/**
 * Full run of one episode with every paid service simulated: no key, no
 * money, nothing in data/. The studio's own code runs as in production —
 * voicing, line-up, plates, master frames, start/end frames, art-director
 * checks, animation director, takes and the judge, sound, music, the edit,
 * subtitles, the audit — only the network answers are fake:
 *
 *   WaveSpeed   fetch to api.wavespeed.ai: uploads, prices, jobs, results
 *               (pictures, clips and audio made locally with ffmpeg);
 *   Azure TTS   fetch to *.tts.speech.microsoft.com: a WAV as long as the
 *               text would take to say;
 *   Claude      the local mock (server/mockClaudeApi.ts): schema answers;
 *   Gemini      any call is recorded as a finding (it should not be needed).
 *
 *   npx tsx tools/simulate_episode.mts [--out <dir>] [--keep]
 *   npx tsx tools/simulate_episode.mts --hard --out <dir>
 *   npx tsx tools/simulate_episode.mts --illustrated --out <dir>   (explainer: two heroes, six parts)
 *   add --draft: 540×960, fastest encoding, a draft for checking the edit (never published)
 *
 * --hard: the same episode under trouble, in three processes sharing one
 * data folder (as a real server would):
 *   crash   WaveSpeed loses answers of tasks it did create (charged), fails
 *           clips, refuses uploads; Azure answers 429/500; Claude rejects
 *           frames, clips and every take of a shot; the owner double-clicks
 *           «утвердить»; the server dies in the middle of the clips;
 *   resume  a new process starts after the crash, the owner presses
 *           «Продолжить сборку»;
 *   budget  a second order with only $2 left in the WaveSpeed budget.
 * The report counts money paid twice and money spent on work that cannot
 * be finished.
 *
 * Prints what each service was asked, what it cost in the price table, and
 * every inconsistency the run exposed. The finished MP4s stay in --out.
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
process.chdir(ROOT);
const argOut = process.argv.indexOf("--out");
const OUT = argOut > 0 ? path.resolve(process.argv[argOut + 1]) : await fs.mkdtemp(path.join(os.tmpdir(), "sunny-sim-"));
const KEEP = process.argv.includes("--keep") || argOut > 0;
const HARD = process.argv.includes("--hard");
/** Draft render 540×960, fastest encoder settings (STUDIO_DRAFT=1): the edit in minutes, never published. */
if (process.argv.includes("--draft")) process.env.STUDIO_DRAFT = "1";
/** «План Б» explainer: two heroes argue over a stereotype, illustrated edit (productionFormat "illustrated"). */
const ILLUSTRATED = process.argv.includes("--illustrated");
/** Hybrid RU (owner, 2026-12-14): Wan 2.2 b-roll + MAGI-2 talking shots, RU only. */
const HYBRID = process.argv.includes("--hybrid");
/** --duo MADINA,P08: the owner's pinned pair (heroes drawn as sprites); the order carries duoIds. */
const argDuo = process.argv.indexOf("--duo");
const DUO = argDuo > 0 ? (process.argv[argDuo + 1].split(",").map((s) => s.trim().toUpperCase()) as [string, string]) : undefined;
const argPhase = process.argv.indexOf("--phase");
const PHASE: "normal" | "crash" | "resume" | "budget" = argPhase > 0 ? (process.argv[argPhase + 1] as any) : "normal";

if (HARD && PHASE === "normal") {
  // Orchestrator: each phase is its own process, like a server restart.
  const { spawnSync } = await import("node:child_process");
  await fs.mkdir(OUT, { recursive: true });
  await fs.writeFile(path.join(OUT, "sim_jobs.json"), "[]");
  for (const phase of ["crash", "resume", "budget"]) {
    console.log(`\n######## фаза: ${phase}`);
    const r = spawnSync(process.execPath, [...process.execArgv, process.argv[1], "--out", OUT, "--hard", "--phase", phase, ...["--illustrated", "--hybrid", "--draft"].filter((f) => process.argv.includes(f))], { stdio: "inherit", env: process.env });
    console.log(`######## фаза ${phase}: код выхода ${r.status}`);
  }
  const all: Array<[string, any]> = JSON.parse(await fs.readFile(path.join(OUT, "sim_jobs.json"), "utf8").catch(() => "[]"));
  const paid = all.filter(([, j]) => !j.failed);
  const sum = (xs: Array<[string, any]>) => xs.reduce((a, [, j]) => a + j.usd, 0);
  const norm = (j: any) => j.model + JSON.stringify(j.input).replace(/https:\/\/cdn\.sim\/up_\d+_/g, "U:"); // takes differ by seed
  const seen = new Map<string, string>();
  const twice: string[] = [];
  for (const [id, j] of paid) {
    const k = j.key ?? norm(j);
    if (seen.has(k)) twice.push(`${id} = ${seen.get(k)} (${j.model}, ${j.phase}, $${j.usd.toFixed(3)})`);
    else seen.set(k, id);
  }
  console.log("\n======== ИТОГ ЖЁСТКОЙ СИМУЛЯЦИИ");
  for (const ph of ["crash", "resume", "budget"]) {
    const xs = paid.filter(([, j]) => j.phase === ph);
    const by = (k: string) => xs.filter(([, j]) => j.kind === k);
    console.log(`${ph}: оплачено $${sum(xs).toFixed(2)}: картинок ${by("image").length}, клипов ${by("video").length}, звук ${by("audio").length}; потерянных ответов ${xs.filter(([, j]) => j.ghost).length}`);
  }
  console.log(`провалено WaveSpeed (не оплачено): ${all.filter(([, j]) => j.failed).length}`);
  console.log(`всего оплачено: $${sum(paid).toFixed(2)}`);
  console.log(twice.length ? `ОПЛАЧЕНО ДВАЖДЫ с одинаковым заданием (${twice.length}):\n  ${twice.join("\n  ")}` : "одинаковых оплаченных заданий нет");
  process.exit(0);
}

// ---- environment: everything inside OUT, every limit open, keys are placeholders
process.env.STUDIO_DATA_DIR = path.join(OUT, "data");
process.env.WAVESPEED_API_KEY = "sim-key";
process.env.WAVESPEED_BUDGET_USD = "20";
const priorJobs: Array<[string, any]> = HARD ? JSON.parse(await fs.readFile(path.join(OUT, "sim_jobs.json"), "utf8").catch(() => "[]")) : [];
if (PHASE === "budget") {
  const spent = priorJobs.filter(([, j]) => !j.failed).reduce((a, [, j]) => a + j.usd, 0);
  process.env.WAVESPEED_BUDGET_USD = (spent + 1).toFixed(2);
  console.log(`бюджет WaveSpeed: потрачено $${spent.toFixed(2)}, лимит $${process.env.WAVESPEED_BUDGET_USD} (осталось $1 — меньше цены чернового ролика)`);
}
process.env.WAVESPEED_MAX_QWEN_CALLS = "200";
process.env.WAVESPEED_MAX_VIDEO_CALLS = "100";
process.env.WAVESPEED_MAX_AUDIO_CALLS = "200";
process.env.AZURE_SPEECH_KEY = "sim-key";
process.env.AZURE_SPEECH_REGION = "switzerlandwest";
process.env.TTS_PROVIDER = "azure";
delete process.env.GEMINI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
process.env.STUDIO_ANTHROPIC_API_KEY = "sk-ant-sim-0000000000000000";
await fs.mkdir(process.env.STUDIO_DATA_DIR, { recursive: true });
// Kept libraries (sounds, 3D portraits, 3D places) are copied into OUT: the
// run sees what a live order would see, and whatever it "generates" stays here.
process.env.STUDIO_LIBRARY_ROOT = path.join(OUT, "library");
for (const dir of ["sound/library", "cast/references_3d", "style/3d"]) {
  await fs.cp(path.resolve(dir), path.join(process.env.STUDIO_LIBRARY_ROOT, dir), { recursive: true }).catch(() => undefined);
}

const findings: string[] = [];
const finding = (s: string) => {
  findings.push(s);
  console.log(`  ⚠ ${s}`);
};

// ---- fake media
const MEDIA = path.join(OUT, "fake_media");
await fs.mkdir(MEDIA, { recursive: true });
let mediaN = 0;
async function fakePng(w = 768, h = 1344): Promise<Buffer> {
  const f = path.join(MEDIA, `img_${++mediaN}.png`);
  const hue = (mediaN * 47) % 360;
  await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=0x${hsl(hue)}:s=${w}x${h}:d=0.1`, "-frames:v", "1", f]);
  return fs.readFile(f);
}
function hsl(h: number): string {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = 0.55 - 0.35 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, "0");
  };
  return f(0) + f(8) + f(4);
}
async function fakeMp4(seconds: number, w = 720, h = 1280): Promise<Buffer> {
  const f = path.join(MEDIA, `clip_${++mediaN}.mp4`);
  await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=s=${w}x${h}:d=${seconds}:r=24`, "-pix_fmt", "yuv420p", f]);
  return fs.readFile(f);
}
async function fakeWav(seconds: number, freq = 220): Promise<Buffer> {
  const f = path.join(MEDIA, `audio_${++mediaN}.wav`);
  await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${freq}:duration=${Math.max(0.3, seconds)}`, "-ar", "24000", "-ac", "1", f]);
  return fs.readFile(f);
}

// Studio modules are imported only now, after the environment points at OUT.
const { estimateClipPriceUsd, resolveWaveSpeedVideoModel, ledgerPathNow } = await import("../server/waveSpeed.ts");
if (!ledgerPathNow().startsWith(OUT)) throw new Error(`симуляция пишет журнал WaveSpeed вне своей папки: ${ledgerPathNow()}`);

// ---- price table (USD), close to the live prices of December 2026
// Video prices come from the studio's own model table (per second + per
// input image), so the simulated bill matches the live one. Audio per second,
// from the December 2026 price list.
const PRICE = { image: 0.04, videoPerSecFallback: 0.05, audioJob: 0.02 };
const AUDIO_PER_SEC: Array<[RegExp, number]> = [
  [/video-to-sfx/, 0.009],
  [/audio-separate/, 0.006],
  [/ace-step/, 0.0003],
];
function priceOf(model: string, kind: Job["kind"], input: Record<string, any>): number {
  // Nano Banana on sale, wavespeed.ai 2026-12-12: by output tier + per reference image.
  if (kind === "image") return /nano-banana/.test(model)
    ? ({ "1k": 0.036, "2k": 0.054, "4k": 0.1215 } as Record<string, number>)[String(input.resolution ?? "1k")] + 0.0018 * (Array.isArray(input.images) ? input.images.length : 0)
    : PRICE.image;
  const seconds = Number(input.duration ?? 5);
  if (kind === "audio") {
    const rate = AUDIO_PER_SEC.find(([re]) => re.test(model))?.[1];
    return rate === undefined ? (/sound-effects/.test(model) ? 0.04 : PRICE.audioJob) : rate * seconds;
  }
  const spec = resolveWaveSpeedVideoModel(model);
  if (spec.id !== model || spec.pricePerSecondUsd === undefined) return PRICE.videoPerSecFallback * seconds;
  const refs = (input.image ? 1 : 0) + (input.last_image ? 1 : 0) + (Array.isArray(input.reference_images) ? input.reference_images.length : 0) + (input.audio ? 1 : 0);
  return estimateClipPriceUsd(spec, seconds, refs);
}
type Job = { model: string; input: Record<string, any>; kind: "image" | "video" | "audio"; usd: number; out: string[]; key?: string; phase?: string; created?: string; failed?: boolean; ghost?: boolean; polls?: number };
const jobs = new Map<string, Job>(priorJobs.map(([jid, j]) => [jid, j as Job]));
const thisPhase = (j: Job) => !HARD || j.phase === PHASE;
async function saveJobs(): Promise<void> {
  if (HARD) await fs.writeFile(path.join(OUT, "sim_jobs.json"), JSON.stringify([...jobs.entries()]));
}
// Chaos counters (deterministic, so a fix can be checked by the same run)
const chaos = { videoPosts: 0, uploads: 0, azure: 0 };
const uploads: string[] = [];
const cdn = new Map<string, Buffer>();
const geminiCalls: string[] = [];
const azureCalls: Array<{ voice: string; chars: number; ssml: string }> = [];

function kindOf(model: string, input: Record<string, any>): Job["kind"] {
  if (/tts|music|audio|sfx|sound|speech|separate|ace-step|sonilo|mmaudio|foley/i.test(model)) return "audio";
  if (input.images && !input.duration && !input.image) return "image";
  if (/image-to-video|video|i2v|seedance|wan|kling|pruna|hailuo|vidu|3d-to-video/i.test(model)) return "video";
  return "image";
}

async function outputsFor(job: Job): Promise<unknown[]> {
  if (job.kind === "image") {
    const url = `https://cdn.sim/${++mediaN}.png`;
    // An end frame is an edit of the start frame (image 1): the same picture,
    // so the free background check sees what a real edit gives.
    const first = Array.isArray(job.input.images) ? cdn.get(String(job.input.images[0])) : undefined;
    cdn.set(url, first && /Show the LAST moment of the shot/.test(String(job.input.prompt ?? "")) ? first : await fakePng());
    return [url];
  }
  if (job.kind === "video") {
    const secs = Number(job.input.duration ?? 5);
    const url = `https://cdn.sim/${++mediaN}.mp4`;
    cdn.set(url, await fakeMp4(secs));
    return [url];
  }
  const secs = Number(job.input.duration ?? 20);
  if (/separate/i.test(job.model)) {
    const a = `https://cdn.sim/${++mediaN}.wav`;
    const b = `https://cdn.sim/${++mediaN}.wav`;
    cdn.set(a, await fakeWav(secs, 300));
    cdn.set(b, await fakeWav(secs, 90));
    return [{ name: "voices", url: a }, { name: "effects", url: b }];
  }
  const url = `https://cdn.sim/${++mediaN}.wav`;
  cdn.set(url, await fakeWav(secs, 140));
  return [url];
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname === "api.wavespeed.ai") {
    const p = url.pathname.replace(/^\/api\/v3\//, "");
    if (p === "media/upload/binary") {
      if (HARD && PHASE !== "budget" && ++chaos.uploads % 15 === 7) return json({ code: 503, message: "sim: upload service busy" }, 503);
      const form = init?.body as FormData;
      const file = form?.get("file") as File | null;
      const name = file?.name ?? "upload.bin";
      uploads.push(name);
      const u = `https://cdn.sim/up_${uploads.length}_${name}`;
      if (file) cdn.set(u, Buffer.from(await file.arrayBuffer()));
      return json({ code: 200, data: { download_url: u } });
    }
    if (p === "model/price") {
      const body = JSON.parse(String(init?.body));
      const kind = kindOf(body.model_id, body.input ?? {});
      const usd = priceOf(String(body.model_id ?? ""), kind, body.input ?? {});
      return json({ code: 200, data: { currency: "USD", unit_price: usd, discounted_price: usd } });
    }
    if (p === "balance") return json({ code: 200, data: { balance: 100 } });
    if (p === "predictions") {
      const q = JSON.parse(String(init?.body ?? "{}"));
      const items = [...jobs.entries()]
        .filter(([, j]) => j.model === q.model && (!q.created_after || (j.created ?? "") >= q.created_after))
        .map(([jid, j]) => ({ id: jid, model: j.model, created_at: j.created, status: j.failed ? "failed" : "completed" }));
      return json({ code: 200, data: { items } });
    }
    const res = p.match(/^predictions\/([^/]+)\/result$/);
    if (res) {
      const job = jobs.get(res[1]);
      if (!job) return json({ code: 404, message: "no such task" }, 404);
      if (HARD && (job.polls = (job.polls ?? 0) + 1) === 1) return json({ code: 200, data: { id: res[1], status: "processing", outputs: [] } });
      if (job.failed) return json({ code: 200, data: { id: res[1], status: "failed", error: "sim: generation failed", outputs: [] } });
      // a task created before a crash: its files are made again on demand
      for (const u of job.out ?? []) {
        const link = typeof u === "string" ? u : (u as any).url;
        if (link && !cdn.has(link)) cdn.set(link, job.kind === "video" ? await fakeMp4(Number(job.input.duration ?? 5)) : job.kind === "image" ? await fakePng() : await fakeWav(Number(job.input.duration ?? 20)));
      }
      return json({ code: 200, data: { id: res[1], status: "completed", outputs: job.out } });
    }
    if (init?.method === "POST") {
      const input = JSON.parse(String(init.body ?? "{}"));
      const kind = kindOf(p, input);
      const usd = priceOf(p, kind, input);
      // Unique across runs: a reused --out folder keeps an old ledger, and a
      // repeated sim_29 there was taken for "already known" and the lost
      // answer of the new sim_29 was never matched.
      const id = `sim_${Date.now().toString(36)}_${jobs.size + 1}`;
      const { createHash } = await import("node:crypto");
      const key = p + JSON.stringify(input).replace(/https:\/\/cdn\.sim\/up_[^"]+/g, (u) => createHash("sha1").update(cdn.get(u) ?? u).digest("hex").slice(0, 12));
      const job: Job = { model: p, input, kind, usd, out: [], key, phase: PHASE, created: new Date().toISOString() };
      job.out = (await outputsFor(job)) as string[];
      jobs.set(id, job);
      let ghost = false;
      if (HARD && kind === "video" && PHASE !== "budget") {
        const n = ++chaos.videoPosts;
        // every 5th clip fails at WaveSpeed (not charged); every 7th is created but its answer is lost
        if (n % 5 === 4) { job.failed = true; job.usd = 0; }
        if (n % 7 === 3) ghost = job.ghost = true;
        if (PHASE === "crash" && n === 9) {
          console.log("  💥 сервер падает посреди клипов (9-й клип отправлен)");
          await saveJobs();
          setTimeout(() => process.exit(137), 30);
        }
      }
      await saveJobs();
      if (ghost) return json({ code: 502, message: "sim: bad gateway" }, 502);
      return json({ code: 200, data: { id, status: "created" } });
    }
    return json({ code: 404, message: `sim: unknown ${p}` }, 404);
  }
  if (url.hostname === "cdn.sim") {
    const b = cdn.get(url.href);
    return b ? new Response(new Uint8Array(b)) : new Response("missing", { status: 404 });
  }
  if (url.hostname.endsWith("tts.speech.microsoft.com")) {
    const ssml = String(init?.body ?? "");
    const voice = ssml.match(/<voice name="([^"]+)"/)?.[1] ?? "?";
    const text = ssml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const breaks = [...ssml.matchAll(/<break time="(\d+)ms"/g)].reduce((s, m) => s + Number(m[1]), 0) / 1000;
    if (HARD && PHASE !== "budget") {
      const n = ++chaos.azure;
      if (n % 6 === 5) return new Response("Too many requests", { status: 429, headers: { "Retry-After": "1" } });
      if (n === 11) return new Response("sim: internal error", { status: 500 });
    }
    azureCalls.push({ voice, chars: text.length, ssml });
    // ~14 characters a second, as in the voice director's tempo
    return new Response(new Uint8Array(await fakeWav(text.length / 14 + breaks, 180)), { headers: { "Content-Type": "audio/wav" } });
  }
  if (url.hostname.includes("generativelanguage.googleapis.com")) {
    geminiCalls.push(url.pathname);
    return json({ error: { code: 403, message: "simulation: Gemini is not available" } }, 403);
  }
  return realFetch(input as RequestInfo, init);
}) as typeof fetch;

// ---- Azure WebSocket (WordBoundary): speech-like bursts, one per word, with
// pauses after punctuation and at <break>, and the exact time of every word.
// An Uzbek word with an apostrophe is reported in two pieces, as Azure may do.
const wordBoundaryStats = { lines: 0, words: 0 };
function speechPcm(ssml: string): { pcm: Buffer; meta: Array<{ text: string; t0: number; t1: number }> } {
  const rate = 24000;
  const samples: number[] = [];
  const meta: Array<{ text: string; t0: number; t1: number }> = [];
  const pad = (sec: number) => { for (let i = 0; i < Math.round(sec * rate); i++) samples.push(0); };
  const tone = (sec: number) => {
    const n = Math.round(sec * rate);
    for (let i = 0; i < n; i++) {
      const env = Math.min(1, i / 120, (n - i) / 120);
      samples.push(Math.round(9000 * env * Math.sin((2 * Math.PI * 220 * i) / rate)));
    }
  };
  pad(0.12);
  const body = ssml.replace(/<break time="(\d+)ms"\/>/g, " \u0000$1 ").replace(/<[^>]+>/g, " ");
  for (const tok of body.split(/\s+/).filter(Boolean)) {
    if (tok.startsWith("\u0000")) { pad(Number(tok.slice(1)) / 1000); continue; }
    const letters = tok.replace(/[^\p{L}\p{N}]/gu, "");
    if (!letters) continue;
    const t0 = samples.length / rate;
    const d = Math.max(0.14, letters.length * 0.062);
    tone(d);
    const t1 = samples.length / rate;
    const split = tok.match(/^([^ʻʼ'’‘`]+)[ʻʼ'’‘`](.+)$/u);
    if (split) {
      const mid = t0 + (d * split[1].length) / letters.length;
      meta.push({ text: split[1], t0, t1: mid }, { text: split[2].replace(/[^\p{L}\p{N}]/gu, ""), t0: mid, t1 });
    } else meta.push({ text: letters, t0, t1 });
    pad(/[,.!?…:;—]$/u.test(tok) ? 0.32 : 0.08);
  }
  pad(0.25);
  const pcm = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => pcm.writeInt16LE(v, i * 2));
  return { pcm, meta };
}
class FakeAzureSocket {
  binaryType = "arraybuffer";
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code?: number }) => void) | null = null;
  constructor(url: string) {
    if (!new URL(url).hostname.endsWith("tts.speech.microsoft.com")) throw new Error(`sim: WebSocket to ${url}`);
    setTimeout(() => this.onopen?.({}), 1);
  }
  send(frame: string) {
    if (!/^Path: ssml/m.test(frame)) return;
    if (HARD && PHASE !== "budget" && ++chaos.azure % 7 === 3) { setTimeout(() => this.onerror?.({}), 1); return; }
    const ssml = frame.slice(frame.indexOf("\r\n\r\n") + 4);
    const voice = ssml.match(/<voice name="([^"]+)"/)?.[1] ?? "?";
    azureCalls.push({ voice, chars: ssml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length, ssml });
    const { pcm, meta } = speechPcm(ssml);
    wordBoundaryStats.lines++;
    wordBoundaryStats.words += meta.length;
    setTimeout(() => {
      const md = { Metadata: meta.map((m) => ({ Type: "WordBoundary", Data: { Offset: Math.round(m.t0 * 1e7), Duration: Math.round((m.t1 - m.t0) * 1e7), text: { Text: m.text, Length: m.text.length, BoundaryType: "WordBoundary" } } })) };
      this.onmessage?.({ data: `Path: audio.metadata\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(md)}` });
      const head = Buffer.from("Path: audio\r\nContent-Type: audio/x-wav\r\n");
      for (let at = 0; at < pcm.length; at += 9600) {
        const len = Buffer.alloc(2); len.writeUInt16BE(head.length, 0);
        this.onmessage?.({ data: Buffer.concat([len, head, pcm.subarray(at, at + 9600)]) });
      }
      this.onmessage?.({ data: "Path: turn.end\r\n\r\n{}" });
      this.onclose?.({ code: 1000 });
    }, 2);
  }
  close() {}
}
(globalThis as any).WebSocket = FakeAzureSocket;
const warnsSeen: string[] = [];
const realWarn = console.warn;
console.warn = (...a: unknown[]) => { warnsSeen.push(a.map(String).join(" ")); realWarn(...a); };

// ---- Claude mock
const { startMockClaude } = await import("../server/mockClaudeApi.ts");
const mock = await startMockClaude();
process.env.CLAUDE_API_BASE_URL = mock.url;
if (HYBRID) {
  // The hybrid writer answers with the studio's reference beat sheet (it passes every check).
  const { HYBRID_BOARD } = await import("../server/fixtures/hybridBoard.ts");
  mock.responders.push((b) => (Object.keys(b.output_config?.format?.schema?.properties ?? {}).includes("hookSummary") ? (HYBRID_BOARD as never) : undefined));
}
if (HARD && PHASE !== "budget") {
  const props = (b: any) => Object.keys(b.output_config?.format?.schema?.properties ?? {});
  const count = { frame: 0, clip: 0, judge: 0, board: 0 };
  mock.responders.push((b) => {
    const k = props(b);
    if (k.includes("scaleOk") && k.includes("causalityOk")) {
      const n = ++count.frame;
      if (n === 2 || n === 5 || n === 6) return { passed: false, extraPeople: n === 5, identityOk: n !== 2, actionReadable: true, expressionOk: true, causalityOk: true, persistenceOk: true, scaleOk: true, propsOk: true, notes: "sim: rejected", fixEn: "Keep exactly the listed people; match the portrait's face." };
    }
    if (k.includes("noTeleport")) {
      if (++count.clip === 3) return { passed: false, expressionSmooth: true, noTeleport: false, causalityOk: true, extraPeople: false, notes: "sim: the boy jumps across the frame", fixEn: "He stays on the topchan." };
    }
    if (k.includes("bestTake")) {
      // Like the real judge: verdicts for the take numbers it was shown («дубль N»).
      const shown = [...new Set([...JSON.stringify(b.messages ?? []).matchAll(/дубль (\d+)/g)].map((m) => Number(m[1])))];
      const numbers = shown.length ? shown : [1];
      const bad = ++count.judge === 2;
      const takes = numbers.map((t) => ({ take: t, usable: !bad, score: bad ? 2 : 8, bodyOk: !bad, handsOk: !bad, facesOk: true, speakerOk: true, identityOk: true, styleOk: true, smoothOk: true, defects: bad ? "sim: melted hands" : "" }));
      return { takes, bestTake: numbers[0], segmentStartSec: 0, notes: bad ? "sim: no usable take" : "sim: ok", fixEn: bad ? "Keep both hands visible and whole." : "" };
    }
    if (k.includes("junctions")) {
      if (++count.board === 1) return { storyReadable: true, storyNotes: "", junctions: [], shots: [{ shot: 3, ok: false, blocking: true, problem: "sim: Anvar is on the wrong side of the topchan" }], notes: "" };
    }
    return undefined;
  });
}

// ---- the episode: «Мастер волчков», two places, four heroes, narration, a reply, turned heroes
import type { SceneItem, SceneMap, ShotPlan } from "../server/types.ts";
const yard = "old Tashkent courtyard with a vine trellis, a wooden topchan and a blue gate";
function plan(p: Partial<ShotPlan> & Pick<ShotPlan, "participants" | "observableAction">, place: "yard" | "bazaar"): ShotPlan {
  return {
    locationId: place === "yard" ? "courtyard_home" : "bazaar_toys",
    locationDescription: place === "yard" ? yard : "evening bazaar row with a wooden toy stall under a striped awning",
    timeOfDay: place === "yard" ? "morning" : "evening",
    lightingDirection: place === "yard" ? "low sun from the right" : "warm lamps above the stall",
    patternScaleNote: "",
    isNewLocation: false,
    shotSize: "medium",
    propStartState: "",
    propEndState: "",
    cameraMotion: "locked",
    envMotion: place === "yard" ? "vine leaves sway" : "lamps sway slightly",
    recommendedWanMode: "wan_first_last",
    ...p,
  };
}
const NAMES: Record<string, [string, string]> = { P12: ["Азиз", "Aziz"], P10: ["Анвар", "Anvar"], P07: ["Муборак", "Muborak"], P11: ["Малика", "Malika"], MASHA: ["Маша", "Masha"] };
function shot(i: number, s: Partial<SceneItem> & { characterId: string; visibleIds: string[]; shotPlan: ShotPlan; settingSheet: SceneItem["settingSheet"] }): SceneItem {
  return {
    index: i,
    characterNameRu: NAMES[s.characterId][0],
    characterNameUz: NAMES[s.characterId][1],
    speakerRuId: s.characterId,
    speakerUzId: s.characterId,
    speechType: "on_screen",
    sceneTitleRu: "",
    sceneTitleUz: "",
    visualDirection: "",
    action: s.shotPlan.observableAction,
    emotionBefore: "",
    emotionAfter: "",
    soundEvent: "",
    ruNarration: "",
    uzNarration: "",
    ruSubtitle: "",
    uzSubtitle: "",
    targetSeconds: 5,
    ...s,
  } as SceneItem;
}
const scenes: SceneItem[] = [
  shot(0, {
    characterId: "P12", visibleIds: ["P12"], settingSheet: "courtyard", cutReason: "opening",
    speechType: "narration", speakerRuId: "MASHA", speakerUzId: "MADINA",
    ruNarration: "В каждом ташкентском дворе есть свой мастер. В этом — ему десять лет.",
    uzNarration: "Har bir Toshkent hovlisida o‘z ustasi bor. Bu hovlida — u o‘n yoshda.",
    stagingRu: "Азиз сидит на топчане в профиль и строгает ножиком деревянный волчок.",
    shotPlan: plan({ participants: ["P12"], shotSize: "wide", observableAction: "Aziz sits on the topchan in profile, carving a small wooden top with a pocket knife", motionBeats: ["0-3s: he turns the top and shaves a thin curl of wood", "3-5s: he holds still and looks at it"], handsAndProps: "top in his left hand, small knife in his right, wood shavings on the topchan", propStartState: "rough wooden top", propEndState: "rough wooden top with one smooth side", expressionStart: "calm: eyes on the wood, lips pressed", expressionEnd: "calm: eyes on the wood, lips pressed", propsInFrame: ["wooden top", "pocket knife"] }, "yard"),
  }),
  shot(1, {
    characterId: "P12", visibleIds: ["P12"], settingSheet: "courtyard", cutReason: "continue_action",
    ruNarration: "Ну давай… крутись!", uzNarration: "Qani… aylan!", ruSubtitle: "Ну давай… крутись!", uzSubtitle: "Qani… aylan!",
    deliveryEn: "hopeful, under his breath", lineAtSec: 1,
    shotPlan: plan({ participants: ["P12"], shotSize: "medium_closeup", observableAction: "Aziz spins the top on the topchan; it wobbles and falls over", motionBeats: ["0-1s: he holds the top between thumb and finger", "1-3s: he twists it, it wobbles", "3-5s: it falls on its side, he stares"], handsAndProps: "the top spins on the topchan board, his right hand hovers above it", propStartState: "top held upright", propEndState: "top lying on its side", expressionStart: "calm: focused", expressionEnd: "sad: brows raised in the middle, mouth turned down", propsInFrame: ["wooden top"] }, "yard"),
  }),
  shot(2, {
    characterId: "P10", visibleIds: ["P10", "P12"], settingSheet: "courtyard", cutReason: "reaction",
    ruNarration: "Мастер, а мастер… Волчок любит центр.", uzNarration: "Usta, ey usta… Pirildoq markazni yaxshi ko‘radi.",
    ruSubtitle: "Мастер, а мастер… Волчок любит центр.", uzSubtitle: "Usta, ey usta… Pirildoq markazni yaxshi ko‘radi.",
    deliveryEn: "warm, teasing, slow", replyCharacterId: "P12", replyRu: "Какой ещё центр?", replyUz: "Qanaqa markaz?", replyDeliveryEn: "surprised, a bit offended",
    stagingRu: "Дед Анвар подходит от ворот, становится слева от топчана, Азиз поворачивается к нему в три четверти.",
    shotPlan: plan({ participants: ["P10", "P12"], shotSize: "medium", observableAction: "Grandfather Anvar walks up from the gate and stops left of the topchan; Aziz turns to him in three-quarter view", motionBeats: ["0-2s: Anvar walks in from the left", "2-4s: he points at the fallen top", "4-5s: Aziz looks up at him"], handsAndProps: "Anvar's right index finger points at the top on the board", propStartState: "top lying on its side", propEndState: "top lying on its side", expressionStart: "joy: a sly smile under the moustache", expressionEnd: "joy: a sly smile under the moustache", reactionNote: "Aziz looks up, surprised", propsInFrame: ["wooden top"] }, "yard"),
  }),
  shot(3, {
    characterId: "P10", visibleIds: ["P10"], settingSheet: "courtyard", cutReason: "reveal",
    speechType: "off_screen", speakerRuId: "P10", speakerUzId: "P10",
    ruNarration: "Ось кривая. Пойдём к Муборак — у неё глаз как циркуль.", uzNarration: "O‘qi qiyshiq. Muborakning oldiga boramiz — ko‘zi pargardek.",
    ruSubtitle: "Ось кривая. Пойдём к Муборак — у неё глаз как циркуль.", uzSubtitle: "O‘qi qiyshiq. Muborakning oldiga boramiz — ko‘zi pargardek.",
    deliveryEn: "calm, knowing",
    shotPlan: plan({ participants: ["P10"], shotSize: "closeup", observableAction: "close-up of Anvar's hands turning the top against the sun, eye narrowed", motionBeats: ["0-3s: he turns the top slowly", "3-5s: he holds it up to the light"], handsAndProps: "the top between Anvar's thumb and two fingers", propStartState: "top in his fingers", propEndState: "top held up to the sun", expressionStart: "calm: one eye narrowed", expressionEnd: "calm: one eye narrowed", propsInFrame: ["wooden top"] }, "yard"),
  }),
  shot(4, {
    characterId: "P07", visibleIds: ["P07", "P10", "P12"], settingSheet: "bazaar", cutReason: "scene_change",
    ruNarration: "Анвар-ака, опять волчок? Дайте-ка сюда.", uzNarration: "Anvar aka, yana pirildoqmi? Qani, bering-chi.",
    ruSubtitle: "Анвар-ака, опять волчок? Дайте-ка сюда.", uzSubtitle: "Anvar aka, yana pirildoqmi? Qani, bering-chi.",
    deliveryEn: "laughing, quick",
    stagingRu: "Вечерний базар. Муборак за прилавком с игрушками, дед и Азиз подходят справа, Азиз спиной к камере.",
    shotPlan: plan({ participants: ["P07", "P10", "P12"], shotSize: "wide", observableAction: "At the toy stall Muborak leans over the counter; Anvar and Aziz come up from the right, Aziz from behind", motionBeats: ["0-2s: they walk up to the stall", "2-5s: Muborak reaches out her hand"], handsAndProps: "Muborak's right hand open over the counter; the top in Anvar's hand", propStartState: "top in Anvar's hand", propEndState: "top in Anvar's hand", expressionStart: "talking: open smile", expressionEnd: "joy: warm smile", propsInFrame: ["wooden top", "row of painted tops on the counter"], isNewLocation: true }, "bazaar"),
  }),
  shot(5, {
    characterId: "P07", visibleIds: ["P07", "P12"], settingSheet: "bazaar", cutReason: "continue_action",
    ruNarration: "Смотри: тонкий гвоздик, точно посередине. Теперь ты.", uzNarration: "Qara: ingichka mixcha, rosa o‘rtasiga. Endi sen.",
    ruSubtitle: "Смотри: тонкий гвоздик, точно посередине. Теперь ты.", uzSubtitle: "Qara: ingichka mixcha, rosa o‘rtasiga. Endi sen.",
    deliveryEn: "patient, explaining", lineAtSec: 0.5,
    shotPlan: plan({ participants: ["P07", "P12"], shotSize: "medium_closeup", observableAction: "Muborak taps a thin nail into the centre of the top and hands it to Aziz", motionBeats: ["0-3s: she taps the nail with a small hammer", "3-5s: she holds the top out to Aziz"], handsAndProps: "small hammer in her right hand, the top in her left; Aziz's open palm below", propStartState: "top without a nail", propEndState: "top with a thin nail in the centre", expressionStart: "calm: focused on the nail", expressionEnd: "joy: encouraging smile", toolContact: "the hammer head on the nail head", propsInFrame: ["wooden top", "small hammer"] }, "bazaar"),
  }),
  shot(6, {
    characterId: "P12", visibleIds: ["P12", "P07", "P10"], settingSheet: "bazaar", cutReason: "continue_action",
    ruNarration: "Крутится! Деда, крутится!", uzNarration: "Aylanyapti! Bobo, aylanyapti!", ruSubtitle: "Крутится! Деда, крутится!", uzSubtitle: "Aylanyapti! Bobo, aylanyapti!",
    deliveryEn: "excited, shouting with joy", lineAtSec: 2,
    shotPlan: plan({ participants: ["P12", "P07", "P10"], shotSize: "medium", observableAction: "Aziz sets the top spinning on the counter; it spins steadily; he looks up at grandfather", motionBeats: ["0-2s: the top already spins on the counter", "2-4s: Aziz laughs and looks up", "4-5s: holds"], handsAndProps: "both of Aziz's hands open above the spinning top", propStartState: "top spinning", propEndState: "top spinning steadily", expressionStart: "surprised: brows up, eyes wide", expressionEnd: "talking: open smile", propsInFrame: ["wooden top"] }, "bazaar"),
  }),
  shot(7, {
    characterId: "P12", visibleIds: ["P12"], settingSheet: "courtyard", cutReason: "time_jump",
    speechType: "narration", speakerRuId: "MASHA", speakerUzId: "MADINA",
    ruNarration: "Теперь у двора два мастера. И очередь из соседских детей.", uzNarration: "Endi hovlida ikki usta bor. Va qo‘shni bolalar navbati.",
    shotPlan: plan({ participants: ["P12"], shotSize: "wide", observableAction: "Next morning Aziz on the topchan carves a new top in three-quarter view, three finished tops spin beside him", motionBeats: ["0-3s: he carves", "3-5s: he smiles at the spinning tops"], handsAndProps: "knife and a new top in his hands; three tops spin on the board", propStartState: "three tops spinning", propEndState: "three tops spinning", expressionStart: "calm: focused", expressionEnd: "joy: proud smile", propsInFrame: ["wooden top", "pocket knife"] }, "yard"),
  }),
];
const sceneMaps: SceneMap[] = [
  { locationId: "courtyard_home", roomLayout: `${yard}; camera faces the topchan, the gate on the left`, placements: [{ characterId: "P12", position: "sits on the topchan, centre right", anchor: "seat_main" }, { characterId: "P10", position: "comes from the gate on the left" }], keyProps: ["wooden top", "pocket knife", "topchan with a red quilt"], entrances: [{ characterId: "P10", shot: 2, how: "through the blue gate on the left" }], ambience: "courtyard_morning" },
  { locationId: "bazaar_toys", roomLayout: "toy stall in the centre under a striped awning, the aisle on the right; camera in the aisle", placements: [{ characterId: "P07", position: "behind the counter, centre", anchor: "behind_counter" }, { characterId: "P10", position: "at the right end of the counter" }, { characterId: "P12", position: "in front of the counter, right of centre" }], keyProps: ["wooden top", "row of painted tops on the counter", "small hammer"], ambience: "bazaar_evening" },
];

if (ILLUSTRATED) {
  // The writer answers with the fixture board; the mock fact desk's one ФАКТ line has no figure.
  const { planBBoard, PLAN_B_ROWS } = await import("../server/fixtures/planBBoard.ts");
  const rows = PLAN_B_ROWS.map((r) => (r[6] && "figure" in (r[6] as object) ? [...r.slice(0, 6), { ...(r[6] as object), figure: "" }] : r)) as typeof PLAN_B_ROWS;
  mock.responders.push((b) => (Object.keys(b.output_config?.format?.schema?.properties ?? {}).includes("stereotypeId") ? planBBoard(rows, DUO ? [DUO[1], DUO[0]] : undefined) : undefined));
}

// ---- Blender blockout: real Blender when installed, a fake eye for the framing check
const previs = await import("../server/previs.ts");
const PREVIS = previs.previsEnabled();
const eye = { calls: 0, swapped: 0 };
previs.setPrevisDetector(async (_png, _cast, expected) => {
  eye.calls++;
  const figures = expected.map((e) => ({ name: e.name, box: e.box }));
  // hard: the second checked frame has two people swapped left to right
  const people = figures.filter((f) => expected.find((e) => e.name === f.name)?.kind !== "prop");
  if (HARD && PHASE !== "budget" && eye.calls === 2 && people.length >= 2) {
    const [a, b] = people;
    [a.box, b.box] = [b.box, a.box];
    eye.swapped++;
  }
  return { figures, extraPeople: 0 };
});
console.log(PREVIS ? "Болванка Blender: включена" : "Болванка Blender: Blender не найден, заказ идёт без неё");

// ---- run
const store = await import("../server/orderStore.ts");
const t0 = Date.now();
console.log(`Симуляция: ${OUT}`);
await store.initOrderStore();
const resumed = PHASE === "resume" ? store.listOrders()[0] : undefined;
if (PHASE === "resume") console.log(`после перезапуска: ${resumed?.status} · ${resumed?.stageMessage}`);
const order = resumed ?? (HYBRID ? await store.createOrder({
  topic: "Свадьба в долг: стулья на пять лет",
  theses: "",
  coreMessage: "Обычай — встретить людей, а не взять кредит на пять лет.",
  durationMode: "standard",
  audience: "adults",
  editorialMode: "auto",
  visualProvider: "wavespeed",
  productionFormat: "hybrid",
} as never) : ILLUSTRATED ? await store.createOrder({
  topic: "Свадьба в долг: позор или расчёт",
  theses: "",
  coreMessage: "Обычай — встретить людей, а не взять кредит на пять лет.",
  durationMode: "standard",
  audience: "adults",
  editorialMode: "auto",
  visualProvider: "wavespeed",
  productionFormat: "illustrated",
  ...(DUO ? { duoIds: DUO } : {}),
} as never) : await store.createScriptedOrder({
  topic: "Ремесло во дворе: как дети учатся у мастеров",
  coreMessage: "Мастерство передаётся из рук в руки — и это видно в каждом дворе.",
  titleRu: "Мастер волчков",
  titleUz: "Pirildoq ustasi",
  hookRu: "Ему десять, и он уже мастер.",
  hookUz: "U o‘n yoshda, lekin allaqachon usta.",
  scenes,
  sceneMaps,
  ambience: "courtyard_morning",
  start: false,
}));
const id = order.id;
const status = () => store.getOrder(id)!;
const step = async (label: string) => {
  await store.runOrderFromCheckpoint(id);
  const o = status();
  console.log(`[${label}] ${o.status} · ${o.stageMessage}${o.errorMessage ? ` · ОШИБКА: ${o.errorMessage}` : ""}`);
  return o;
};
let o: ReturnType<typeof status>;
if (resumed) {
  console.log("  владелец нажимает «Продолжить сборку»");
  await store.resumeOrder(id).catch((e: Error) => finding(`resume: ${e.message}`));
  o = status();
} else if (ILLUSTRATED || HYBRID) {
  o = await (async () => { for (let k = 0; k < 400 && !["script_ready", "failed"].includes(status().status); k++) await new Promise((r) => setTimeout(r, 250)); return status(); })();
  console.log(`[1] ${o.status} · ${o.stageMessage}${o.errorMessage ? ` · ОШИБКА: ${o.errorMessage}` : ""}`);
} else {
  o = await step("1");
}
const STOPS = new Set(["storyboard_ready", "completed", "failed", "waiting_visual_review", "script_ready", "concepts_ready"]);
const waitStop = async (label: string) => {
  // approve/resume start the run in the background
  for (let k = 0; k < 2400; k++) {
    await new Promise((r) => setTimeout(r, 250));
    const cur = status();
    if (STOPS.has(cur.status) && k > 2) break;
  }
  const cur = status();
  console.log(`[${label}] ${cur.status} · ${cur.stageMessage}${cur.errorMessage ? ` · ОШИБКА: ${cur.errorMessage}` : ""}`);
  return cur;
};
if (resumed) o = await waitStop("после перезапуска");
for (let guard = 0; guard < 6 && o.status !== "completed" && o.status !== "failed"; guard++) {
  if (o.status === "storyboard_ready") {
    console.log("  владелец утверждает раскадровку");
    if (HARD && PHASE === "crash") {
      console.log("  …и нажимает кнопку дважды");
      const r = await Promise.allSettled([store.approveStoryboard(id), store.approveStoryboard(id)]);
      if (r.every((x) => x.status === "fulfilled")) finding("двойное нажатие «утвердить» принято дважды");
    } else {
      await store.approveStoryboard(id);
    }
  } else if (o.status === "waiting_visual_review") {
    console.log("  владелец нажимает «Продолжить»");
    await store.resumeOrder(id).catch((e: Error) => finding(`resume: ${e.message}`));
  } else if (o.status === "script_ready") {
    await store.approveScript(id);
  } else {
    finding(`неожиданная остановка: ${o.status} · ${o.stageMessage}`);
    break;
  }
  o = await waitStop(String(guard + 2));
}

// ---- report
const { selfCheckOrder } = await import("../server/orderSelfCheck.ts");
const mine = [...jobs.values()].filter(thisPhase);
const usd = mine.reduce((s, j) => s + j.usd, 0);
const byKind = (k: Job["kind"]) => mine.filter((j) => j.kind === k);
console.log("\n== Что заказано");
for (const k of ["image", "video", "audio"] as const) console.log(`  ${k}: $${byKind(k).reduce((a, j) => a + j.usd, 0).toFixed(2)}`);
console.log(`WaveSpeed: картинок ${byKind("image").length}, клипов ${byKind("video").length} (${byKind("video").reduce((s, j) => s + Number(j.input.duration ?? 5), 0)} с), звук ${byKind("audio").length}; по прайсу ≈ $${usd.toFixed(2)}`);
console.log(`Загрузок файлов: ${uploads.length}`);
console.log(`Azure: ${azureCalls.length} реплик, ${azureCalls.reduce((s, c) => s + c.chars, 0)} знаков; голоса: ${[...new Set(azureCalls.map((c) => c.voice))].join(", ")}`);
console.log(`Claude (заглушка): ${mock.requests.length} запросов`);
if (ILLUSTRATED) {
  // The studio's own checks on the finished explainer.
  for (const f of selfCheckOrder(o, { previsOn: false, final: o.status === "completed" })) finding(`самопроверка студии: ${f.text}`);
  const dir = path.join(process.env.STUDIO_DATA_DIR!, "renders", id);
  for (const lang of ["ru", "uz"]) {
    const ass = await fs.readFile(path.join(dir, `subtitles-${lang}.ass`), "utf8").catch(() => "");
    const lines = ass.split("\n").filter((l) => l.startsWith("Dialogue:")).map((l) => l.split(",").slice(9).join(",").replace(/\{[^}]*\}/g, "").replace(/\\N/g, " "));
    const long = lines.filter((t) => t.split(/\s+/).filter((w) => /\p{L}|\d/u.test(w)).length > 3);
    console.log(`Субтитры ${lang}: ${lines.length} кусков; стиль: ${ass.split("\n").find((l) => l.startsWith("Style: Caption"))}`);
    if (!lines.length) finding(`нет субтитров ${lang}`);
    if (long.length) finding(`субтитры ${lang} длиннее 3 слов: ${long.slice(0, 3).join(" | ")}`);
  }
  // Word times against the sound of the final (pause-tightened) voice files:
  // every word onset must sit on its burst, the last word as exactly as the first.
  const { voiceIslands, wordKey, lineWords } = await import("../server/wordTiming.ts");
  const files = await fs.readdir(dir).catch(() => [] as string[]);
  let worst = 0, worstLast = 0, checked = 0, exact = 0;
  for (const lang of ["ru", "uz"] as const) {
    for (const [i, sc] of o.scenes.entries()) {
      const words = lang === "ru" ? sc.ruWords : sc.uzWords;
      const file = files.find((f) => f.startsWith(`voice_${lang}_${i}_`) && f.endsWith(".wav"));
      if (!words?.length || !file) { if ((lang === "ru" ? sc.ruNarration : sc.uzNarration).trim()) finding(`план ${i + 1} ${lang}: нет таймингов слов`); continue; }
      if (files.includes(`${file}.words.json`)) exact++;
      const isl = await voiceIslands(path.join(dir, file));
      words.forEach((w, k) => {
        // A lead shorter than the detector's 50 ms is not an island edge: such a word is not measured.
        if (w.t0 < 0.06) return;
        const err = Math.min(...isl.map((s) => Math.abs(s.t0 - w.t0)));
        worst = Math.max(worst, err);
        if (k === words.length - 1) worstLast = Math.max(worstLast, err);
      });
      checked++;
    }
  }
  console.log(`Тайминги слов: WordBoundary в ${exact}/${checked} записях (${wordBoundaryStats.words} границ); худшее расхождение с началом слова ${(worst * 1000).toFixed(0)} мс, на последнем слове ${(worstLast * 1000).toFixed(0)} мс`);
  if (!HARD && exact < checked) finding(`тайминги Azure есть не во всех записях: ${exact}/${checked}`);
  if (worst > 0.03) finding(`слова расходятся со звуком до ${(worst * 1000).toFixed(0)} мс`);
  for (const w of warnsSeen) if (/не легли на звук/.test(w)) finding(`студия: ${w}`);
  // Uzbek captions: a word with oʻ / gʻ / ' is one caption word, never two pieces.
  const uzKeys = new Set(o.scenes.flatMap((sc) => lineWords(`${sc.uzNarration} ${sc.replyUz ?? ""}`).map(wordKey)));
  const uzAss = await fs.readFile(path.join(dir, "subtitles-uz.ass"), "utf8").catch(() => "");
  const broken = uzAss.split("\n").filter((l) => l.startsWith("Dialogue:"))
    .flatMap((l) => lineWords(l.split(",").slice(9).join(",").replace(/\{[^}]*\}/g, "").replace(/\\N/g, " ")))
    .filter((w) => wordKey(w) && !uzKeys.has(wordKey(w)));
  const aposWords = o.scenes.flatMap((sc) => lineWords(`${sc.uzNarration} ${sc.replyUz ?? ""}`)).filter((w) => /\p{L}[ʻʼ'’‘`]\p{L}/u.test(w));
  console.log(`Узбекские титры: слов с апострофом ${aposWords.length} (Azure отдал их кусками), разорванных слов ${broken.length}`);
  if (!aposWords.length) finding("в узбекском тексте нет слов с апострофом — проверка разрыва не сработала");
  // The finale: the aphorism's last word opens to the two-shot, in both languages' timelines.
  const { pictureTimeline } = await import("../server/editorialRender.ts");
  for (const lang of ["ru", "uz"] as const) {
    const tl = pictureTimeline(o.scenes, o.scenes.map((s) => s.shotSeconds ?? s.targetSeconds), lang);
    console.log(`Финал ${lang}: ${tl.finale ? `общий план обоих героев с ${tl.finale.at.toFixed(2)} с плана ${tl.finale.index + 1}` : "нет"}`);
    if (!tl.finale) finding(`финальный общий план не поставлен (${lang})`);
  }
  if (broken.length) finding(`узбекские титры рвут слова: ${broken.slice(0, 4).join(", ")}`);
  const shots = o.scenes.map((s) => s.shotSeconds ?? 0);
  const pauseAt = o.scenes.findIndex((s) => s.editorialPanel?.pauseBefore);
  console.log(`Планы: ${shots.length}, длина ${shots.reduce((a, b) => a + b, 0).toFixed(1)} с; самый длинный ${Math.max(...shots).toFixed(2)} с; драматическая пауза перед планом ${pauseAt + 1}`);
  console.log(`Говорят: ${[...new Set(o.scenes.map((s) => s.speakerRuId))].join(", ")}; голоса Azure: ${[...new Set(azureCalls.map((c) => c.voice))].join(", ")}`);
  const total = shots.reduce((a, b) => a + b, 0);
  if (o.status === "completed" && (total < 45 || total > 116)) finding(`длина ${total.toFixed(1)} с вне 45–115`);
  // The studio's own meters of the finished files (pauses, cuts, silence, loudness).
  for (const w of o.audit?.warnings ?? []) if (/^(Паузы|Замер|Звук)/.test(w)) finding(`аудит студии: ${w}`);
  console.log(`Длина файлов: RU ${o.outputs?.ru?.durationSec ?? "—"} с, UZ ${o.outputs?.uz?.durationSec ?? "—"} с`);
}
if (PREVIS && PHASE !== "budget" && !ILLUSTRATED) {
  // Content: every shot has its blockout, every drawn frame saw it, the director read it.
  // The studio's own check (server/orderSelfCheck.ts), the same one a live order runs.
  const scenesNow = o.scenes ?? [];
  const self = selfCheckOrder(o, { previsOn: true, final: o.status === "completed" });
  for (const f of self) finding(`самопроверка студии: ${f.text}`);
  const noPrevis = scenesNow.filter((sc) => sc.visualAssets?.startFrame && !sc.visualAssets?.previs).map((sc) => sc.index + 1);
  const bibleNow = o.episodeVisualBible;
  const places = [bibleNow, ...Object.values(bibleNow?.locations ?? {})].filter(Boolean);
  const noMaster = places.filter((pl) => !pl!.previsMaster).map((pl) => pl!.locationId);
  const imgs = mine.filter((j) => j.kind === "image");
  const withSketch = imgs.filter((j) => /layout sketch/.test(String(j.input.prompt ?? ""))).length;
  const directed = mock.requests.filter((r) => /болванке Blender/.test(JSON.stringify(r.body))).length;
  console.log(`Болванка: планов ${scenesNow.length - noPrevis.length}/${scenesNow.length}, мест ${places.length - noMaster.length}/${places.length}; кадров с болванкой ${withSketch}/${imgs.length}; заданий режиссёра с расстановкой ${directed}; проверок расстановки ${eye.calls} (подменено ${eye.swapped})`);
  if (imgs.length && !withSketch) finding("ни один кадр не рисовался по болванке");
  if (!directed && scenesNow.some((sc) => sc.visualAssets?.motionPrompt)) finding("режиссёр анимации не получил расстановку болванки");
}
if (geminiCalls.length) finding(`Gemini вызван ${geminiCalls.length} раз: ${[...new Set(geminiCalls)].join(", ")}`);
const est = o.costEstimate;
if (est) console.log(`Смета заказа: $${JSON.stringify(est).slice(0, 300)}`);
// The bill must not exceed what the owner approved: WaveSpeed billed vs the estimate.
// The whole order's bill is the studio's ledger (a resumed order paid part of it before the crash).
const ledgerUsd = await fs.readFile(path.join(OUT, "data", "wavespeed-ledger.json"), "utf8")
  .then((t) => (JSON.parse(t).reservations as Array<{ orderId: string; status: string; amountMicros: number }>)
    .filter((r) => r.orderId === o.id && r.status === "completed").reduce((n, r) => n + r.amountMicros, 0) / 1e6)
  .catch(() => undefined);
const billed = Math.max(usd, ledgerUsd ?? 0);
// Reworks (a rejected take, a failed job) are paid from the approved 30% reserve; beyond it the estimate was wrong.
const cap = Math.max(est?.withReserveUsd ?? 0, (est?.baseUsd ?? 0) * 1.02 + 0.01);
if (est && billed > cap) finding(`WaveSpeed по прайсу $${billed.toFixed(2)} больше сметы с запасом $${cap.toFixed(2)}: смета занижена`);
else if (est && billed > est.baseUsd * 1.02 + 0.01) console.log(`Переделки из запаса: счёт $${billed.toFixed(2)} при смете $${est.baseUsd.toFixed(2)} (с запасом $${est.withReserveUsd?.toFixed(2)})`);
if (est && billed > 0 && o.status === "completed" && billed < est.baseUsd * 0.5) finding(`смета $${est.baseUsd.toFixed(2)} вдвое выше счёта WaveSpeed $${billed.toFixed(2)}: смета пугает зря`);
console.log(`Статус: ${o.status}; выходы: ${o.outputs?.ru?.ready ? `RU ${o.outputs.ru.durationSec} с` : "нет"}, ${o.outputs?.uz?.ready ? `UZ ${o.outputs.uz.durationSec} с` : "нет"}`);
console.log(`Время: ${Math.round((Date.now() - t0) / 1000)} с`);
await fs.writeFile(path.join(OUT, "sim_report.json"), JSON.stringify({ order: o, jobs: [...jobs.entries()], azureCalls, claude: mock.requests.map((r) => ({ path: r.path, system: String(r.body.system?.[0]?.text ?? r.body.system ?? "").slice(0, 200), roleHint: JSON.stringify(r.body).slice(0, 400) })), findings }, null, 1));
console.log(`\nНаходок: ${findings.length}. Отчёт: ${path.join(OUT, "sim_report.json")}`);
await mock.close();
await new Promise((r) => setTimeout(r, 500));
if (!KEEP) await fs.rm(OUT, { recursive: true, force: true });
process.exit(0);
