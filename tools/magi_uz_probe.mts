/**
 * Live test of MAGI-2's own Uzbek voice and lip sync (owner, 2026-12-15):
 * a two-line dialogue (Madina + Rustam), 4 s each, the model speaks the line
 * itself (generate_audio, no Azure, no audio reference). Rustam's start frame
 * is drawn by the studio's hybrid code (style sheet + one portrait); Madina's
 * frame is reused from an earlier probe. Output: both raw clips and
 * uz_magi_test.mp4 (1080×1920) with MAGI's own sound and word-by-word Uzbek
 * captions.
 *
 *   npx tsx tools/magi_uz_probe.mts --data <dir> --usd 0.75 --madina-frame <png>
 *
 * The cap is hard (WAVESPEED_BUDGET_USD on this folder's ledger). Paid steps
 * already done are reused on a rerun. Keys come from the environment or the
 * session proxy; only names are printed.
 */
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { applyProxyKeys, ensureProxyRuntime } from "../server/proxyKeys.ts";

const run = promisify(execFile);
const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const data = flag("data"), usd = flag("usd"), madinaFrame = flag("madina-frame");
if (!data || !usd || !madinaFrame) { console.error("Нужно: --data <папка> --usd <лимит> --madina-frame <png>"); process.exit(2); }
await ensureProxyRuntime();
const stand = applyProxyKeys(process.env, argv);
if (stand.length) console.log(`Ключи через прокси сессии: ${stand.join(", ")}`);
process.env.STUDIO_DATA_DIR = path.resolve(data);
process.env.WAVESPEED_BUDGET_USD = usd;
process.env.WAVESPEED_MAX_QWEN_CALLS ??= "2";
process.env.WAVESPEED_MAX_VIDEO_CALLS ??= "2";
const dir = path.resolve(data);
await fs.mkdir(path.join(dir, "visuals"), { recursive: true });

const { defaultWaveSpeedVisualService: ws, ledgerSummary, DEFAULT_ORDER_IMAGE_MODEL } = await import("../server/waveSpeed.ts");
const { getPeopleFreeStyleReference } = await import("../server/styleReference.ts");
const { hybridFramePrompt, hybridStyleSheet, heroPortraitPath, HYBRID_FRAME_NEGATIVE } = await import("../server/hybridPipeline.ts");
const { toHybridScenes, HYBRID_TALK_MODEL } = await import("../server/hybridScript.ts");
const { brandFontFile } = await import("../server/brand.ts");

const exists = (f: string) => fs.access(f).then(() => true, () => false);
const spent = async () => (await ledgerSummary()).heldUsd;
const dur = async (f: string) => Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f])).stdout.trim());

const LINES = [
  { id: "madina", who: "The woman", uz: "Besh yillik qarzni bir kechadami?",
    acting: "with an ironic smile and a light open hand gesture at chest height" },
  { id: "rustam", who: "The man", uz: "Ikki yuz mehmonsiz to'y bo'lmaydi-ku!",
    acting: "with a serious, stubborn look, leaning slightly forward with a firm hand gesture at chest height" },
];

/** MAGI-2 speaks the line itself: no audio reference, the words are in the task. */
const talkPrompt = (l: typeof LINES[number]) =>
  `Animate @Image1 as the opening frame, keeping its exact 2D ink-line illustration style, flat cel-shaded colors, composition and the character's face. ` +
  `From the very first frame, with no pause at the start, ${l.who.toLowerCase()} speaks to the camera in natural, fluent Uzbek with a native Tashkent accent, saying exactly: "${l.uz}" — ` +
  `${l.acting}, lips clearly forming each Uzbek syllable in sync with the voice, natural brows and head movement; after the line the mouth closes and the face holds the expression. ` +
  `The wedding hall background stays in place with gentle ambient motion.`;

// 1. Rustam's start frame: the studio's hybrid frame (style sheet + one clean portrait).
const [rustamScene] = toHybridScenes({
  titleRu: "uz", hookSummary: "", oneLinePremise: "", locationsList: ["wedding hall"],
  scenes: [{
    shotMode: "talking_closeup", speaker: "Rustam", emotion: "displeased", location: "wedding hall", setting: "uzbekistan",
    visualPromptEn: "the man in a doppi cap at a wedding hall table in a Tashkent banquet hall, chest-up, facing camera, leaning slightly forward, garlands, carved pillars and guests softly out of focus behind",
    motionPromptEn: "A subtle handheld camera holds a medium close shot while warm light shifts softly over the table.",
    speechRu: "Без двухсот гостей свадьбы не бывает!", ambience: "hall",
  }],
});
const rustamFrame = path.join(dir, "visuals", "rustam_start.png");
if (!(await exists(rustamFrame))) {
  console.log("1) Стартовый кадр Рустама");
  const portrait = heroPortraitPath("P08", "displeased");
  const style = (await getPeopleFreeStyleReference(hybridStyleSheet(rustamScene))).path;
  await ws.generateKeyframe({
    kind: "start_frame", destPath: rustamFrame, orderId: "magi_uz_probe", imageModelId: DEFAULT_ORDER_IMAGE_MODEL,
    reservationKey: "magi_uz_probe:rustam_start.png", previewUrl: "/probe/rustam_start.png",
    inputImages: [{ path: style }, { path: portrait }], prompt: hybridFramePrompt(rustamScene), negativePrompt: HYBRID_FRAME_NEGATIVE,
    width: 1080, height: 1920,
  } as never);
}
console.log(`   кадр Рустама: ${rustamFrame} · WaveSpeed ≈ $${(await spent()).toFixed(2)} (лимит $${usd})`);

// 2. Two MAGI-2 clips, 4 s, the model's own Uzbek voice.
const frames = [path.resolve(madinaFrame), rustamFrame];
const clips: string[] = [];
for (let k = 0; k < LINES.length; k++) {
  const l = LINES[k];
  const dest = path.join(dir, "visuals", `${l.id}_magi_uz_4s.mp4`);
  clips.push(dest);
  if (await exists(dest)) continue;
  console.log(`2.${k + 1}) MAGI-2, ${l.id}: «${l.uz}»`);
  await ws.generateMotionClip({
    mode: "wan_fast", orderId: "magi_uz_probe", reservationKey: `magi_uz_probe:${l.id}`, videoModelId: HYBRID_TALK_MODEL,
    startFramePath: frames[k], referenceImagePaths: [], destPath: dest, previewUrl: `/probe/${l.id}.mp4`,
    durationSeconds: 4, prompt: talkPrompt(l), negativePrompt: "", withAudio: true,
  } as never);
  console.log(`   готово · WaveSpeed ≈ $${(await spent()).toFixed(2)} (лимит $${usd})`);
}

// 3. Word timing from the clip's own voice: the speech span by silencedetect, words by syllables.
async function speechSpan(clip: string): Promise<[number, number]> {
  // Loudness every 0.1 s; speech is what stands within 15 dB of the loudest step
  // (the room tone of the hall sits at about -37 dB, the voice at -15…-20 dB).
  const total = await dur(clip);
  const { stderr } = await run("ffmpeg", ["-v", "info", "-i", clip, "-vn", "-af", "aresample=48000,asetnsamples=4800,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level", "-f", "null", "-"]);
  const db = [...stderr.matchAll(/RMS_level=(-?[\d.]+|-inf)/g)].map((m) => (m[1] === "-inf" ? -120 : Number(m[1])));
  const peak = Math.max(...db);
  const loud = db.map((v, i) => (v >= peak - 15 ? i : -1)).filter((i) => i >= 0);
  if (!loud.length) return [0, total];
  return [loud[0] * 0.1, Math.min(total, (loud[loud.length - 1] + 1) * 0.1)];
}
const syl = (w: string) => Math.max(1, (w.toLowerCase().match(/[aeiouoʻ‘']|o['‘ʻ]/g) ?? []).filter((c) => /[aeiou]/.test(c)).length);
const assTime = (t: number) => { const cs = Math.round(t * 100); return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, "0")}:${String(Math.floor(cs / 100) % 60).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`; };
const font = brandFontFile();
const fontName = "DejaVu Sans";
const events: string[] = [];
let offset = 0;
const spans: Array<[number, number]> = [];
for (let k = 0; k < clips.length; k++) {
  const [a, b] = await speechSpan(clips[k]);
  spans.push([a, b]);
  const words = LINES[k].uz.split(/\s+/);
  const weight = words.reduce((s, w) => s + syl(w), 0);
  let t = a;
  for (const w of words) {
    const d = ((b - a) * syl(w)) / weight;
    events.push(`Dialogue: 0,${assTime(offset + t)},${assTime(offset + t + d)},W,,0,0,0,,${w.toUpperCase()}`);
    t += d;
  }
  offset += await dur(clips[k]);
}
const ass = path.join(dir, "uz_words.ass");
await fs.writeFile(ass, `[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: W,${fontName},88,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,1,0,0,0,100,100,0,0,1,6,2,2,60,60,520,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${events.join("\n")}\n`);

// 4. One 8 s test cut, 1080×1920, MAGI's own sound, word captions.
const out = path.join(dir, "uz_magi_test.mp4");
const fontsdir = font ? `:fontsdir='${path.dirname(font).replace(/'/g, "\\'")}'` : "";
await run("ffmpeg", ["-y", "-v", "error", "-i", clips[0], "-i", clips[1], "-filter_complex",
  `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1[v0];[1:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1[v1];` +
  `[0:a]aresample=48000,aformat=channel_layouts=stereo[a0];[1:a]aresample=48000,aformat=channel_layouts=stereo[a1];` +
  `[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a];[v]subtitles='${ass}'${fontsdir}[vs]`,
  "-map", "[vs]", "-map", "[a]", "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out]);
console.log(`\nГотово: ${out} (${(await dur(out)).toFixed(2)} с)`);
clips.forEach((c, k) => console.log(`   сырой клип ${LINES[k].id}: ${c} · речь ≈ ${spans[k][0].toFixed(2)}–${spans[k][1].toFixed(2)} с`));
console.log(`Расход WaveSpeed ≈ $${(await spent()).toFixed(2)} (лимит $${usd}) · sha ${crypto.createHash("sha256").update(await fs.readFile(out)).digest("hex").slice(0, 12)}`);
