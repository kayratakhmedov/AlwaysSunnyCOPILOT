// Live check of the paid WaveSpeed steps on one real shot of an earlier order.
//
//   npx tsx tools/wavespeed_live_check.mts quote <orderId> <sceneIndex> [lineAtSec]   free: uploads and price quotes only
//   npx tsx tools/wavespeed_live_check.mts run   <orderId> <sceneIndex> [lineAtSec]   paid (≈ $0.4): see the steps below
//
// Steps of "run" (the studio's own service code, the global ledger in data/):
//   A. Pruna P-Video-2 Pro clip with the shot's recorded line as its soundtrack (PRUNA_VOICE_REF)
//   B. the same clip, same seed, without the recording (lips from the described time window)
//   C. Sonilo video-to-sfx on clip A's picture, then Seed Audio separate (voice guard)
//   D. ACE-Step 1.5 instrumental, 20 s
//   E. Gemini listens to the effects and the music (free)
// The WaveSpeed key comes from the environment (or the session proxy); it is never printed.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const [mode = "quote", orderId = "sun_mx4ybfuc_cb1f50", sceneArg = "7", leadArg = "3"] = process.argv.slice(2);
const i = Number(sceneArg);
const lead = Number(leadArg);
const root = process.cwd();
const orderDir = path.join(root, "data", "renders", orderId);
const outDir = path.join(root, "data", "live_check", `${orderId}_scene${i}`);
await fs.mkdir(outDir, { recursive: true });

const { getCharacterImageDiskPath } = await import("../server/cast.ts");
const { buildWanMotionPrompt, midSentence } = await import("../server/visualStyle.ts");
const ws = await import("../server/waveSpeed.ts");

const ordersRaw = JSON.parse(await fs.readFile(path.join(root, "data", "orders.json"), "utf8"));
const orders: any[] = Array.isArray(ordersRaw) ? ordersRaw : Array.isArray(ordersRaw.orders) ? ordersRaw.orders : Object.values(ordersRaw.orders ?? ordersRaw);
const order = orders.find((o) => o.id === orderId);
if (!order) throw new Error(`order ${orderId} not found`);
const base = order.scenes[i];

const voicePath = path.join(orderDir, `voice_ru_${i}.wav`);
const dur = async (p: string) => Number((await exec("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p])).stdout.trim());
const lineSec = await dur(voicePath);
const seconds = 5;
const scene = {
  ...base,
  speechType: "on_screen",
  lineAtSec: lead,
  actualRuSeconds: lead + lineSec,
  actualUzSeconds: lead + lineSec,
  shotSeconds: seconds,
};

// The recording as the shot hears it: the lead, the line, silence to the clip's end.
const voiceRef = path.join(outDir, "voice_ref.wav");
await exec("ffmpeg", ["-v", "error", "-y", "-i", voicePath, "-af", `aresample=24000,aformat=channel_layouts=mono,adelay=${Math.round(lead * 1000)}:all=1,apad=whole_dur=${seconds},atrim=0:${seconds}`, voiceRef]);

const visuals = path.join(orderDir, "visuals");
const start = path.join(visuals, `scene_${i}_start.png`);
const end = path.join(visuals, `scene_${i}_end.png`);
const cast: string[] = Array.from(new Set([base.characterId, ...(base.visibleIds ?? [])]));
const refs = cast.map((c) => getCharacterImageDiskPath(c));
const { prompt, negativePrompt } = buildWanMotionPrompt({ scene, mode: "wan_first_last", references: cast });
// Exactly the text Pruna receives: it has no negative field, so the list becomes the closing "Avoid:" sentence.
const sent = ws.withAvoidList({ prompt }, negativePrompt).prompt as string;
await fs.writeFile(path.join(outDir, "prompt.txt"), `${sent}\n`);
console.log(`shot ${i + 1}: «${base.ruNarration}» at ${lead} s (${lineSec.toFixed(2)} s), cast ${cast.join(", ")}, clip ${seconds} s`);

if (mode === "quote") {
  // Free: media upload and POST /model/price, the same inputs as the paid run.
  const key = process.env.WAVESPEED_API_KEY ?? "";
  const api = "https://api.wavespeed.ai/api/v3";
  const upload = async (p: string) => {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(await fs.readFile(p))]), path.basename(p));
    const r = await fetch(`${api}/media/upload/binary`, { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form });
    const j: any = await r.json();
    if (!j?.data?.download_url) throw new Error(`upload failed (HTTP ${r.status})`);
    return j.data.download_url as string;
  };
  const price = async (model_id: string, input: Record<string, unknown>) => {
    const r = await fetch(`${api}/model/price`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ model_id, input }) });
    const j: any = await r.json();
    if (j?.code !== 200) throw new Error(`price ${model_id}: ${String(j?.message ?? r.status).slice(0, 160)}`);
    return Number(j.data.discounted_price);
  };
  const pruna = ws.WAVESPEED_VIDEO_MODELS["pruna-ai/p-video-2-pro/reference-to-video"];
  const [image, lastImage, voiceAudio, ...referenceImages] = await Promise.all([upload(start), upload(end), upload(voiceRef), ...refs.map(upload)]);
  const input = { prompt, image, lastImage, referenceImages, durationSec: seconds, seed: 1 };
  const a = await price(pruna.id, pruna.buildInput({ ...input, voiceAudio }));
  const b = await price(pruna.id, pruna.buildInput(input));
  const oldClip = (await fs.readdir(visuals)).find((f) => f.startsWith(`scene_${i}_`) && f.endsWith(".mp4") && !f.includes("rejected") && !f.includes("full_"));
  const video = await upload(path.join(visuals, oldClip!));
  const c = await price(ws.WAVESPEED_VIDEO_SFX_MODEL, { video, prompt: "test", audio_format: "wav" });
  const sep = await price(ws.WAVESPEED_SEPARATE_MODEL, { audio: voiceAudio, prompt: "test", output_format: "wav", sample_rate: 24000 });
  const d = await price(ws.WAVESPEED_MUSIC_MODEL, { tags: "instrumental", lyrics: "[instrumental]", duration: 20, seed: 1 });
  const total = a + b + c + sep + d;
  console.log(JSON.stringify({ prunaWithVoice: a, prunaWithoutVoice: b, soniloSfx: c, voiceGuard: sep, aceStep20s: d, total: Number(total.toFixed(4)) }, null, 1));
  process.exit(0);
}

if (mode !== "run") throw new Error(`unknown mode ${mode}`);
const service = ws.defaultWaveSpeedVisualService;
const runId = `live_${new Date().toISOString().slice(0, 10)}`;
const log = (m: string) => console.log(`  ${m}`);
const report: Record<string, unknown> = { orderId, scene: i + 1, line: base.ruNarration, lead, prompt };

const clipWith = await service.generateMotionClip({
  mode: "wan_first_last",
  orderId: runId,
  reservationKey: `${runId}:${orderId}:scene_${i}:pruna_voice`,
  destPath: path.join(outDir, "A_pruna_with_voice.mp4"),
  startFramePath: start,
  endFramePath: end,
  prompt,
  negativePrompt,
  durationSeconds: seconds,
  referenceImagePaths: refs,
  voiceAudioPath: voiceRef,
  videoModelId: "pruna-ai/p-video-2-pro/reference-to-video",
  withAudio: false,
  onLog: log,
} as any);
report.A = { path: clipWith.localPath, usd: (clipWith.priceMicros ?? 0) / 1e6, sec: clipWith.durationSec, size: `${clipWith.width}x${clipWith.height}` };

const clipWithout = await service.generateMotionClip({
  mode: "wan_first_last",
  orderId: runId,
  reservationKey: `${runId}:${orderId}:scene_${i}:pruna_plain`,
  destPath: path.join(outDir, "B_pruna_without_voice.mp4"),
  startFramePath: start,
  endFramePath: end,
  prompt,
  negativePrompt,
  durationSeconds: seconds,
  referenceImagePaths: refs,
  videoModelId: "pruna-ai/p-video-2-pro/reference-to-video",
  withAudio: false,
  onLog: log,
} as any);
report.B = { path: clipWithout.localPath, usd: (clipWithout.priceMicros ?? 0) / 1e6, sec: clipWithout.durationSec, size: `${clipWithout.width}x${clipWithout.height}` };

// C. Effects from clip A's picture (silent copy, as in the studio's edit).
const silentA = path.join(outDir, "A_silent.mp4");
await exec("ffmpeg", ["-v", "error", "-y", "-i", clipWith.localPath, "-an", "-c:v", "copy", silentA]);
// Built as the studio builds it (orderStore: English action and cue tags). The
// Russian soundEvent went here before and stopped at the English gate.
const cueTags: string[] = (base.sfxCues?.map((c: { tag: string }) => c.tag) ?? base.sfxTags ?? []).map((t: string) => t.replace(/_/g, " "));
const sfxPrompt = [
  `Natural, close foley for a hand-drawn cartoon in ${midSentence(base.shotPlan?.locationDescription) || "a family home"}.`,
  base.shotPlan?.observableAction ? `On screen: ${base.shotPlan.observableAction}` : "",
  cueTags.length ? `Key sounds: ${cueTags.join(", ")}.` : "",
  "Each sound exactly when it happens on screen; soft room tone between them. No speech, no voices, no music.",
]
  .filter(Boolean)
  .join(" ");
const sfx = await service.generateVideoSfx({ orderId: runId, reservationKey: `${runId}:${orderId}:scene_${i}:sfx`, videoPath: silentA, destPath: path.join(outDir, "C_sonilo_sfx.wav"), prompt: sfxPrompt });
const guarded = await service.removeVoices({ orderId: runId, reservationKey: `${runId}:${orderId}:scene_${i}:guard`, audioPath: sfx.path, destPath: path.join(outDir, "C_sfx_no_voices.wav") });
report.C = { sonilo: { path: sfx.path, usd: sfx.priceMicros / 1e6 }, guard: { path: guarded.path, usd: guarded.priceMicros / 1e6 }, prompt: sfxPrompt };

// D. Music.
const music = await service.generateMusic({
  orderId: runId,
  reservationKey: `${runId}:${orderId}:music`,
  destPath: path.join(outDir, "D_music.wav"),
  durationSec: 20,
  tags: "instrumental, no vocals, background underscore, soft dynamics, sparse arrangement, warm family evening, dutar, soft doira, central asian folk colour, 70 bpm",
  prompt: "soft instrumental underscore for a warm family evening, dutar and soft doira, no vocals",
  onLog: log,
});
report.D = { path: music.path, usd: music.priceMicros / 1e6, model: music.model };

// E. Listening (free).
if (process.env.GEMINI_API_KEY) {
  const { listenToTrack } = await import("../server/geminiPipeline.ts");
  report.E = {
    effects: await listenToTrack({ audioPath: guarded.path, kind: "effects", expected: [{ atSec: 1.5, what: "шорох одежды, мужчина встаёт с подушки" }] }).catch((e) => String(e).slice(0, 200)),
    music: await listenToTrack({ audioPath: music.path, kind: "music", moodRu: "тёплый семейный вечер" }).catch((e) => String(e).slice(0, 200)),
  };
}
const usd = ["A", "B"].reduce((s, k) => s + ((report[k] as any)?.usd ?? 0), 0) + (sfx.priceMicros + guarded.priceMicros + music.priceMicros) / 1e6;
report.totalUsd = Number(usd.toFixed(4));
await fs.writeFile(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
