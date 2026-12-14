// Hybrid RU order (owner's TZ, 2026-12-14): one writer pass → checkpoint 1 →
// Azure RU per scene → one start frame per scene → checkpoint 2 → one clip
// per scene (Wan 2.2 ultra-fast for b-roll, MAGI-2 for talking close-ups),
// no end frames, one take, no paid automatic retries → RU.mp4 in one pass.
//
// The order store gives this module its callbacks (state, voice, services),
// so the whole run is tested and simulated without the network.
import path from "node:path";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import crypto from "node:crypto";
import type { SceneItem, VideoOrder, VisualAssetRecord } from "./types.js";
import type { ThinkingUsage } from "./llm.js";
import type { WordTime } from "./wordTiming.js";
import type { WaveSpeedVisualService } from "./waveSpeed.js";
import {
  HYBRID_TALK_MODEL, MAGI_MIN_AUDIO_SEC, heroRefPaths, hybridVoicedLengthIssue, hybridMetaOf, hybridEstimate, hybridIssues, hybridRoute, speakerName,
  toHybridScenes, writeHybridBoard,
} from "./hybridScript.js";
import { renderHybridEpisode, sfxFor, type HybridRenderScene } from "./hybridRender.js";

export interface HybridCtx {
  get(): VideoOrder;
  update(patch: Partial<VideoOrder>): void;
  log(message: string): void;
  orderDir: string;
  visualsDir: string;
  visual: Pick<WaveSpeedVisualService, "generateKeyframe" | "generateMotionClip">;
  writeBoard?: typeof writeHybridBoard;
  addThinking(usage: ThinkingUsage | undefined, model: string): void;
  /** Writes the RU line to outPath (Azure; Gemini only as the studio's fallback). */
  voice(scene: SceneItem, outPath: string): Promise<{ words?: WordTime[]; chars: number; engines: string[] }>;
  durationOf(file: string): Promise<number>;
  /** Pads a recording with silence up to `seconds` (MAGI takes 2–30 s of audio). */
  padAudio(inPath: string, outPath: string, seconds: number): Promise<void>;
  /** People-free style picture of the studio (2D look of «Свадьба в долг»). */
  styleRef(): Promise<string>;
  /** Free ffmpeg screening of a clip: defects as text (frozen, black, cut inside). */
  screenClip?(file: string): Promise<string[]>;
  music?(sceneSeconds: number[]): Promise<string | undefined>;
  /** Puts the episode's room tones and object sounds into sound/library (each made once, ~$0.04); returns those still missing. */
  ensureSounds?(ambience: string[], sfx: string[]): Promise<string[]>;
  /** Job cap before the first paid picture: all frames fit, or none is bought (throws). */
  checkImageRoom?(needed: number): Promise<void>;
  syncCost(): Promise<void>;
  render?: typeof renderHybridEpisode;
  /** Facts of the finished file for the result screen. */
  probe(file: string): Promise<{ durationSec: number; width: number; height: number; sizeBytes: number; sha256?: string }>;
  libraryDir?: string;
  root?: string;
}

/** Sounds of the board that sound/library does not hold yet (each is made once at render, ~$0.04). */
export function missingHybridSounds(scenes: SceneItem[], libraryDir: string): string[] {
  const tags = [
    ...new Set(scenes.map((s) => s.hybrid?.ambience && `ambience_${s.hybrid.ambience}`).filter(Boolean) as string[]),
    ...new Set(scenes.flatMap((s) => s.hybrid?.sfx ?? [])),
  ];
  return tags.filter((t) => ![".wav", ".mp3", ".ogg", ".flac"].some((e) => fsSync.existsSync(path.join(libraryDir, `${t}${e}`))));
}

export type HybridStop = "script_ready" | "storyboard_ready" | "completed";

/** Issues that would buy known waste (blocked before approval); the rest are shown as advice. */
export function hybridBlockingIssues(issues: string[]): string[] {
  return issues.filter((t) => /только по-английски|наклеек|b-roll люди|пустая реплика|пустой |говорят только|разделите её|слов — не больше|нейрослопа|учебниковый|чужая среда|говорящий план MAGI-2/.test(t));
}

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 12);

export const HYBRID_FRAME_NEGATIVE = "stickers, round avatar, circular inset portrait, picture-in-picture, watermark, logo, photorealistic photo, 3D render, deformed hands, extra fingers, US dollar bills, English signage, English text on forms, American bank marble hall with teller bars";
/** Where every present-day scene happens unless the line names another country (owner, 2026-12-14). */
export const UZ_SETTING_EN = "Setting: present-day Uzbekistan, modern Tashkent — local architecture and interiors, Uzbek som or plain papers, forms and signs in Uzbek or with no readable words, passers-by in modern clothes with tasteful national details.";
export const HYBRID_BROLL_NEGATIVE = "talking to camera, lip movement, face close-up, morphing, warped text, flicker, extra limbs, stickers, watermark";

/** The start frame's drawing task. */
export function hybridFramePrompt(scene: SceneItem): string {
  const h = scene.hybrid!;
  const look = "Juicy flat 2D editorial illustration, clean bold outlines, warm saturated Uzbek palette, soft daylight, vertical 9:16 composition, rich but readable background.";
  const place = /сша|америк|доллар|нью-йорк|европ|за\s+границ|в\s+китае|в\s+корее|в\s+турции/i.test(scene.ruNarration) ? "" : ` ${UZ_SETTING_EN}`;
  if (h.shotMode === "talking_closeup") {
    const who = speakerName(h.speakerId) === "Rustam" ? "the man" : "the woman";
    return `${look} ${h.visualPromptEn}${place} Medium close shot of ${who} from the reference sheet (same face, hair, age and clothes as the sheet), framed from the chest or waist up, facing the camera or in three-quarter view, emotion: ${h.emotion.replace(/_/g, " ")}. The character is drawn inside the scene with the background around them. Keep the lower fifth of the frame calm for captions.${h.redrawNote ? ` Owner's correction: ${h.redrawNote}` : ""}`;
  }
  return `${look} ${h.visualPromptEn}${place} Any people stay small in a wide shot or are seen from behind. Keep the lower fifth of the frame calm for captions.${h.redrawNote ? ` Owner's correction: ${h.redrawNote}` : ""}`;
}

/** MAGI-2's task: the start frame is @Image1, the hero's sheet @Image2+, the line is the audio reference. */
export function hybridTalkPrompt(scene: SceneItem, refs: number): string {
  const h = scene.hybrid!;
  const who = speakerName(h.speakerId) === "Rustam" ? "The man" : "The woman";
  const sheet = refs > 1 ? ` Keep the character's face, hair and clothes exactly as on ${Array.from({ length: refs - 1 }, (_, k) => `@Image${k + 2}`).join(" and ")}.` : "";
  return `Animate @Image1 as the opening frame in the same 2D illustrated style.${sheet} ${who} speaks the Russian line from the audio reference to the camera with natural facial expressions, mouth movement synced to the speech, small head nods, blinks and expressive hand gestures matching the emotion (${h.emotion.replace(/_/g, " ")}). The background stays in place with gentle ambient motion. ${h.motionPromptEn}`;
}

/** Content key of a start frame: a changed prompt, emotion, speaker or redraw note buys a new one. */
export function hybridFrameKey(scene: SceneItem, imageModel?: string): string {
  const h = scene.hybrid!;
  return sha(JSON.stringify([hybridFramePrompt(scene), h.shotMode, h.speakerId, h.emotion, imageModel ?? "", h.redraws ?? 0]));
}

async function exists(p?: string): Promise<boolean> {
  return Boolean(p) && (await fs.stat(p!).then(() => true).catch(() => false));
}

const libraryDirOf = (ctx: Pick<HybridCtx, "libraryDir" | "root">) => ctx.libraryDir ?? path.resolve(ctx.root ?? process.cwd(), "sound/library");

export const hybridVoicePath = (dir: string, i: number) => path.join(dir, `scene_${i}_ru.wav`);

/**
 * Runs a hybrid order from where it stands. Returns where it stopped; paid
 * steps start only after the owner's two approvals.
 */
export async function runHybridOrder(ctx: HybridCtx): Promise<HybridStop> {
  let order = ctx.get();
  const set = (scenes: SceneItem[], patch: Partial<VideoOrder> = {}) => { ctx.update({ scenes: [...scenes], ...patch }); order = ctx.get(); };

  // 1. Writer: one Claude Sonnet pass.
  if (order.scenes.length === 0) {
    ctx.update({ status: "scripting", stageMessage: "Сценарист пишет историю для холодного зрителя (один проход)", progressPercent: 30 });
    const res = await (ctx.writeBoard ?? writeHybridBoard)(order);
    ctx.addThinking(res.usage, res.model);
    const scenes = toHybridScenes(res.board);
    const meta = hybridMetaOf(res.board, order.narrativeMode);
    set(scenes, { hybridMeta: meta, titleRu: res.board.titleRu, hookRu: scenes[0]?.ruNarration ?? "", scriptModel: res.model });
  }

  // Checkpoint 1: the owner reads, edits lines and frame prompts, approves.
  if (!order.scriptApproved) {
    const issues = hybridIssues(order.scenes, order.hybridMeta);
    const est = hybridEstimate(order.scenes, order.imageModel, missingHybridSounds(order.scenes, libraryDirOf(ctx)).length);
    ctx.update({
      status: "script_ready", progressPercent: 40,
      stageMessage: "Сценарий готов. Проверьте реплики и описания кадров; до утверждения деньги не тратятся.",
      errorMessage: hybridBlockingIssues(issues).join(" ") || undefined,
      costEstimate: { baseUsd: est.totalUsd, withReserveUsd: Number((est.totalUsd * 1.15).toFixed(2)), provider: "wavespeed", imageModel: order.imageModel, videoModel: `${HYBRID_TALK_MODEL} + wan-2.2 ultra-fast`, shots: order.scenes.length, note: [est.note, ...issues.filter((t) => !hybridBlockingIssues([t]).length).map((t) => `Совет: ${t}`)].join(" ") },
    });
    return "script_ready";
  }

  // 2. Voice: Azure RU per scene; the exact length decides the clip.
  let scenes = [...order.scenes];
  ctx.update({ status: "voicing", stageMessage: "Озвучиваем реплики (Azure, RU)", progressPercent: 50 });
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const out = hybridVoicePath(ctx.orderDir, i);
    if (s.hybrid?.audioDurationSec && s.hybrid.voicedText === s.ruNarration && (await exists(out))) continue;
    const res = await ctx.voice(s, out);
    const sec = Number((await ctx.durationOf(out)).toFixed(3));
    scenes[i] = { ...s, actualRuSeconds: sec, ruWords: res.words, hybrid: { ...s.hybrid!, audioDurationSec: sec, voicedText: s.ruNarration } };
    set(scenes);
  }

  // 3. Start frames: one 9:16 frame per scene, heroes from their sheets on talking shots.
  await fs.mkdir(ctx.visualsDir, { recursive: true });
  const style = await ctx.styleRef();
  const keyed = await Promise.all(scenes.map(async (s) => s.visualAssets?.startFrame?.contentKey === hybridFrameKey(s, order.imageModel) && (await exists(s.visualAssets.startFrame.localPath))));
  const needed = keyed.filter((k) => !k).length;
  if (needed) await ctx.checkImageRoom?.(needed);
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const key = hybridFrameKey(s, order.imageModel);
    if (s.visualAssets?.startFrame?.contentKey === key && (await exists(s.visualAssets.startFrame.localPath))) continue;
    const talking = s.hybrid!.shotMode === "talking_closeup";
    const refs = talking ? (await Promise.all(heroRefPaths(s.hybrid!.speakerId, s.hybrid!.emotion, ctx.root).map(async (p) => ((await exists(p)) ? p : undefined)))).filter(Boolean) as string[] : [];
    if (talking && !refs.length) throw Error(`Сцена ${i + 1}: нет листа героя ${s.hybrid!.speakerId} в cast/packs — кадр не заказан.`);
    const name = `hybrid_${i}_${key}.png`;
    ctx.update({ status: "visual_generating", stageMessage: `Стартовый кадр ${i + 1} из ${scenes.length}`, progressPercent: 55 + Math.round((i / scenes.length) * 15) });
    const frame = await ctx.visual.generateKeyframe({
      kind: "start_frame", destPath: path.join(ctx.visualsDir, name), orderId: order.id, imageModelId: order.imageModel,
      reservationKey: `${order.id}:${name}`, previewUrl: `/api/orders/${order.id}/visuals/${name}`,
      inputImages: [...refs.map((p) => ({ path: p })), { path: style }],
      prompt: hybridFramePrompt(s),
      negativePrompt: talking ? HYBRID_FRAME_NEGATIVE : `${HYBRID_FRAME_NEGATIVE}, face close-up, portrait`,
      width: 1080, height: 1920,
    });
    scenes[i] = { ...s, visualAssets: { ...s.visualAssets, startFrame: { ...frame, contentKey: key }, clip: undefined } };
    set(scenes);
    await ctx.syncCost();
  }

  // Checkpoint 2: the owner looks at every frame and may redraw any.
  if (!order.storyboardApproved) {
    const est = hybridEstimate(scenes, order.imageModel, missingHybridSounds(scenes, libraryDirOf(ctx)).length);
    ctx.update({
      status: "storyboard_ready", progressPercent: 72,
      stageMessage: "Раскадровка готова. Перерисуйте неудачные кадры или утвердите — после этого оплачиваются клипы.",
      errorMessage: hybridVoicedLengthIssue(scenes),
      costEstimate: { ...order.costEstimate!, baseUsd: est.totalUsd, withReserveUsd: Number((est.totalUsd * 1.15).toFixed(2)), note: `По реальной длине голоса: ${est.note}` },
    });
    return "storyboard_ready";
  }

  // 4. Clips: one take each, routed by mode and the line's real length.
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const h = s.hybrid!;
    const route = hybridRoute(h.shotMode, h.audioDurationSec ?? 5);
    const frame = s.visualAssets!.startFrame!;
    const name = `hybrid_clip_${i}_${frame.sha256.slice(0, 12)}_${route.modelId.split("/")[0]}_${route.seconds}s_r${h.reshoots ?? 0}.mp4`;
    const dest = path.join(ctx.visualsDir, name);
    if (s.visualAssets?.clip?.localPath === dest && (await exists(dest))) continue;
    ctx.update({ status: "visual_generating", stageMessage: `Клип ${i + 1} из ${scenes.length}: ${h.shotMode === "talking_closeup" ? "MAGI-2, говорящий план" : "Wan 2.2, b-roll"} ${route.seconds} с`, progressPercent: 74 + Math.round((i / scenes.length) * 16) });
    let clip: VisualAssetRecord;
    if (h.shotMode === "talking_closeup") {
      const refs = (await Promise.all(heroRefPaths(h.speakerId, h.emotion, ctx.root).map(async (p) => ((await exists(p)) ? p : undefined)))).filter(Boolean) as string[];
      const padded = path.join(ctx.orderDir, `scene_${i}_ru_magi.wav`);
      await ctx.padAudio(hybridVoicePath(ctx.orderDir, i), padded, Math.max(MAGI_MIN_AUDIO_SEC, route.seconds));
      clip = await ctx.visual.generateMotionClip({
        mode: "wan_fast", orderId: order.id, reservationKey: `${order.id}:${name}`, videoModelId: route.modelId,
        startFramePath: frame.localPath, referenceImagePaths: refs, voiceAudioPath: padded,
        destPath: dest, previewUrl: `/api/orders/${order.id}/visuals/${name}`, durationSeconds: route.seconds,
        prompt: hybridTalkPrompt(s, 1 + refs.length), negativePrompt: "", withAudio: true,
      });
    } else {
      clip = await ctx.visual.generateMotionClip({
        mode: "wan_fast", orderId: order.id, reservationKey: `${order.id}:${name}`, videoModelId: route.modelId,
        startFramePath: frame.localPath, destPath: dest, previewUrl: `/api/orders/${order.id}/visuals/${name}`,
        durationSeconds: route.seconds, prompt: h.motionPromptEn, negativePrompt: HYBRID_BROLL_NEGATIVE, withAudio: false,
      });
    }
    // Free screening only: a defect is reported, never paid for again automatically.
    const defects = (await ctx.screenClip?.(dest).catch(() => [])) ?? [];
    if (defects.length) ctx.log(`Сцена ${i + 1}: замер клипа — ${defects.join("; ")}. Клип сохранён; переснять можно кнопкой «Переснять сцену №${i + 1}».`);
    scenes[i] = { ...s, hybrid: { ...h, clipWarnings: defects.length ? defects : undefined }, visualAssets: { ...s.visualAssets, clip } };
    set(scenes);
    await ctx.syncCost();
  }

  // 5. RU.mp4 in one pass.
  ctx.update({ status: "rendering", stageMessage: "Собираем RU.mp4: голос, плашки, субтитры, звук, музыка", progressPercent: 92 });
  const music = await ctx.music?.(scenes.map((s) => (s.hybrid!.audioDurationSec ?? 4) + 0.25)).catch(() => undefined);
  const libraryDir = libraryDirOf(ctx);
  const ambTags = [...new Set(scenes.map((s) => s.hybrid!.ambience).filter(Boolean) as string[])];
  const sfxTags = [...new Set(scenes.flatMap((s) => s.hybrid!.sfx ?? []))];
  const missing = (await ctx.ensureSounds?.(ambTags, sfxTags).catch(() => [...ambTags, ...sfxTags])) ?? [];
  if (missing.length) ctx.log(`Нет в sound/library: ${missing.join(", ")} — ролик собран без них.`);
  const ambienceFile = async (tag?: string) => {
    for (const ext of [".wav", ".mp3", ".ogg", ".flac"]) {
      const f = tag && path.join(libraryDir, `ambience_${tag}${ext}`);
      if (f && (await exists(f))) return f;
    }
    return undefined;
  };
  const parts: HybridRenderScene[] = [];
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const clipPath = s.visualAssets!.clip!.localPath;
    parts.push({
      mode: s.hybrid!.shotMode, ambiencePath: await ambienceFile(s.hybrid!.ambience),
      clipPath, clipSec: await ctx.durationOf(clipPath), voicePath: hybridVoicePath(ctx.orderDir, i), audioSec: s.hybrid!.audioDurationSec!,
      text: s.ruNarration, words: s.ruWords, badgeText: s.hybrid!.badgeText, location: s.hybrid!.location, sfx: sfxFor(s.hybrid!.sfx, libraryDir),
    });
  }
  const out = await (ctx.render ?? renderHybridEpisode)({ orderDir: ctx.orderDir, scenes: parts, musicPath: music, libraryDir });
  await ctx.syncCost();
  const facts = await ctx.probe(out.path);
  const v = Date.now().toString(36);
  const warned = scenes.filter((s) => s.hybrid?.clipWarnings?.length).map((s) => s.index + 1);
  ctx.update({
    status: "completed", progressPercent: 100, errorMessage: undefined,
    stageMessage: `Готово: RU ${facts.durationSec.toFixed(1)} с.${warned.length ? ` Замер нашёл замечания в сценах ${warned.join(", ")} — их можно переснять.` : ""}`,
    outputs: {
      ru: { language: "ru", ready: true, downloadUrl: `/api/orders/${order.id}/download/ru?v=${v}`, subtitleUrl: `/api/orders/${order.id}/subtitles/ru?v=${v}`,
        durationSec: Number(facts.durationSec.toFixed(1)), width: facts.width, height: facts.height, sizeBytes: facts.sizeBytes, sha256: facts.sha256,
        visualModeLabel: "Гибрид RU: Wan 2.2 + MAGI-2" },
    },
  });
  return "completed";
}
