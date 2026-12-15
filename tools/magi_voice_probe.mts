/**
 * Live test (owner, 2026-12-15): does MAGI-2 keep Rustam's voice from one clip
 * to the next when the earlier clip's line is given as @Audio1? Steps:
 *  1) cut the speech of the old Rustam clip (loudness span, ≥ 2.2 s) → voice ref;
 *  2) one new start frame of Rustam in a new place (studio hybrid frame code);
 *  3) MAGI-2 4 s with @Image1 = frame, @Audio1 = voice ref, its own sound;
 *  4) a comparison cut, old + new, both trimmed to their lines (server/speechTrim.ts).
 *
 *   npx tsx tools/magi_voice_probe.mts --data <dir> --usd 0.40 --old-rustam <mp4> [--dry]
 *
 * The cap is hard (WAVESPEED_BUDGET_USD on this folder's ledger); paid steps
 * already done are reused. --dry stops before the first paid call.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { applyProxyKeys, ensureProxyRuntime } from "../server/proxyKeys.ts";

const run = promisify(execFile);
const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const data = flag("data"), usd = flag("usd"), oldRustam = flag("old-rustam"), dry = argv.includes("--dry");
if (!data || !usd || !oldRustam) { console.error("Нужно: --data <папка> --usd <лимит> --old-rustam <mp4>"); process.exit(2); }
if (!dry) await ensureProxyRuntime();
const stand = dry ? [] : applyProxyKeys(process.env, argv);
if (stand.length) console.log(`Ключи через прокси сессии: ${stand.join(", ")}`);
const dir = path.resolve(data);
process.env.STUDIO_DATA_DIR = dir;
process.env.WAVESPEED_BUDGET_USD = usd;
process.env.WAVESPEED_MAX_QWEN_CALLS ??= "1";
process.env.WAVESPEED_MAX_VIDEO_CALLS ??= "1";
await fs.mkdir(path.join(dir, "visuals"), { recursive: true });

const { defaultWaveSpeedVisualService: ws, ledgerSummary, DEFAULT_ORDER_IMAGE_MODEL } = await import("../server/waveSpeed.ts");
const { getPeopleFreeStyleReference } = await import("../server/styleReference.ts");
const { hybridFramePrompt, hybridStyleSheet, heroPortraitPath, HYBRID_FRAME_NEGATIVE } = await import("../server/hybridPipeline.ts");
const { toHybridScenes, HYBRID_TALK_MODEL } = await import("../server/hybridScript.ts");
const { speechSpanOf, renderOwnVoiceCut, mediaDuration } = await import("../server/speechTrim.ts");
const { brandFontFile } = await import("../server/brand.ts");

const exists = (f: string) => fs.access(f).then(() => true, () => false);
const spent = async () => (await ledgerSummary()).heldUsd;
const OLD_LINE = "Ikki yuz mehmonsiz to'y bo'lmaydi-ku!";
const NEW_LINE = "Pul topiladi, lekin obro' qaytmaydi!";
const PROMPT = `2D animated short scene. The middle-aged Uzbek man in @Image1 speaks in Uzbek in the exact voice, tone, and timbre of @Audio1, squinting stubbornly and shaking his head slightly: "${NEW_LINE}"`;
const EST = { frame: 0.04, clip: 0.32 };

// Pre-flight: the estimate must fit what is left under the cap.
const before = await spent();
console.log(`Журнал этой папки: $${before.toFixed(2)} · смета ≤ $${(EST.frame + EST.clip).toFixed(2)} · лимит $${usd}`);
if (before + EST.frame + EST.clip > Number(usd) + 1e-9) { console.error("Смета не помещается в лимит — стоп."); process.exit(3); }

// 1. Voice reference: the old clip's line, at least 2.2 s (MAGI accepts 2–30 s).
const span = await speechSpanOf(path.resolve(oldRustam));
const a = Math.max(0, span.start - 0.05);
let b = Math.min(span.duration, span.end + 0.05);
if (b - a < 2.2) b = Math.min(span.duration, a + 2.5);
if (b - a < 2.0) { console.error(`Речь в старом клипе ${(b - a).toFixed(2)} с — меньше 2 с, MAGI не примет.`); process.exit(4); }
const ref = path.join(dir, "rustam_voice_ref.mp3");
await run("ffmpeg", ["-y", "-v", "error", "-ss", a.toFixed(3), "-to", b.toFixed(3), "-i", path.resolve(oldRustam), "-vn",
  "-af", "afade=t=in:d=0.03,areverse,afade=t=in:d=0.03,areverse", "-ar", "44100", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "192k", ref]);
console.log(`1) голос-образец: ${ref} · ${a.toFixed(2)}–${b.toFixed(2)} с (${(await mediaDuration(ref)).toFixed(2)} с)`);

// 2. New start frame: chaikhana courtyard, same style sheet + Rustam's sheet portrait.
const [scene] = toHybridScenes({
  titleRu: "voice", hookSummary: "", oneLinePremise: "", locationsList: ["chaikhana courtyard"],
  scenes: [{
    shotMode: "talking_closeup", speaker: "Rustam", emotion: "skeptical", location: "chaikhana courtyard", setting: "uzbekistan",
    visualPromptEn: "the man in a doppi cap sitting on a tapchan in a Tashkent chaikhana courtyard, chest-up, facing camera, squinting stubbornly, a teapot and piyala bowls on the low table, vine trellis and soft daylight behind",
    motionPromptEn: "A static medium close shot; leaves of the vine move gently in the breeze.",
    speechRu: "Деньги найдутся, а уважение не вернёшь!", ambience: "courtyard",
  }],
} as never);
const frame = path.join(dir, "visuals", "rustam_chaikhana.png");
if (!(await exists(frame))) {
  if (dry) { console.log(`--dry: промпт кадра:\n${hybridFramePrompt(scene)}\n--dry: кадр и клип не заказаны.`); process.exit(0); }
  console.log("2) новый стартовый кадр Рустама (чайхана)");
  await ws.generateKeyframe({
    kind: "start_frame", destPath: frame, orderId: "magi_voice_probe", imageModelId: DEFAULT_ORDER_IMAGE_MODEL,
    reservationKey: "magi_voice_probe:rustam_chaikhana.png", previewUrl: "/probe/rustam_chaikhana.png",
    inputImages: [{ path: (await getPeopleFreeStyleReference(hybridStyleSheet(scene))).path }, { path: heroPortraitPath("P08", "skeptical") }],
    prompt: hybridFramePrompt(scene), negativePrompt: HYBRID_FRAME_NEGATIVE, width: 1080, height: 1920,
  } as never);
}
console.log(`   кадр: ${frame} · WaveSpeed ≈ $${(await spent()).toFixed(2)}`);

// 3. MAGI-2 with @Audio1.
const clip = path.join(dir, "visuals", "rustam_magi_voice_4s.mp4");
if (!(await exists(clip))) {
  if (dry) { console.log("--dry: клип не заказан."); process.exit(0); }
  console.log(`3) MAGI-2 с @Audio1: «${NEW_LINE}»`);
  await ws.generateMotionClip({
    mode: "wan_fast", orderId: "magi_voice_probe", reservationKey: "magi_voice_probe:rustam", videoModelId: HYBRID_TALK_MODEL,
    startFramePath: frame, referenceImagePaths: [], voiceAudioPath: ref, destPath: clip, previewUrl: "/probe/rustam_voice.mp4",
    durationSeconds: 4, prompt: PROMPT, negativePrompt: "", withAudio: true,
  } as never);
}
console.log(`   клип: ${clip} · WaveSpeed ≈ $${(await spent()).toFixed(2)}`);

// 4. Comparison cut: old + new, trimmed to the lines, edge fades, word captions.
const out = path.join(dir, "rustam_voice_compare.mp4");
const font = brandFontFile();
const pieces = await renderOwnVoiceCut([{ path: path.resolve(oldRustam), text: OLD_LINE }, { path: clip, text: NEW_LINE }], out,
  { assPath: path.join(dir, "compare_words.ass"), fontsDir: font ? path.dirname(font) : undefined, writeFile: (p, s) => fs.writeFile(p, s) });
console.log(`\n4) сравнение: ${out} (${(await mediaDuration(out)).toFixed(2)} с)`);
pieces.forEach((p, k) => console.log(`   ${k ? "новый" : "старый"}: речь ${p.span.start.toFixed(2)}–${p.span.end.toFixed(2)} из ${p.span.duration.toFixed(2)} с → взято ${p.from.toFixed(2)}–${p.to.toFixed(2)}, в монтаже с ${p.at.toFixed(2)}`));
console.log(`Расход WaveSpeed: $${(await spent()).toFixed(2)} (лимит $${usd})`);
