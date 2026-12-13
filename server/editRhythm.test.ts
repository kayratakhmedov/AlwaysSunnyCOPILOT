import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  cameraKeys, ease, editRhythmIssues, FPS, isBeatChange, J_CUT_SEC, jCutPictureSeconds, longestStillSec, MAX_STILL_SEC,
  punchHeadRect, punchlineIndex, SPEAKER_HEAD_PX, speakerHeadRect, zoomExpr,
} from "./editRhythm.js";
import { toEditorialScenes } from "./editorialCut.js";
import { pictureTimeline, renderEditorialPanel } from "./editorialRender.js";
import { planBBoard, PLAN_B_ROWS } from "./fixtures/planBBoard.js";
import { safeArea, safeZoneIssues } from "./safeZone.js";
import type { WordTime } from "./wordTiming.js";

const run = promisify(execFile);
const scenes = () => toEditorialScenes(planBBoard() as never);

/** Evaluate a zoompan zoom expression frame by frame (same functions FFmpeg uses). */
function zoomCurve(expr: string, frames: number): number[] {
  const f = new Function("on", "clip", "pow", "cos", "PI", `return ${expr};`);
  const clip = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
  return Array.from({ length: frames }, (_, on) => f(on, clip, Math.pow, Math.cos, Math.PI) as number);
}

test("camera: no framing holds longer than 3 s at any length, and every move eases (fast start, soft stop), never linear", () => {
  for (const cut of ["hold", "wide_detail", "detail_wide", "reaction"] as const)
    for (let sec = 1; sec <= 14; sec += 0.5) {
      const frames = Math.round(sec * FPS), keys = cameraKeys(cut, frames, Math.round(frames / 2));
      assert.ok(longestStillSec(keys, frames) <= MAX_STILL_SEC + 1e-9, `${cut} ${sec} с`);
    }
  const frames = 150, keys = cameraKeys("wide_detail", frames, 75);
  const z = zoomCurve(zoomExpr(keys, frames), frames);
  const v = z.slice(1).map((x, i) => x - z[i]);
  // The step to the detail: the first frame of the move is the fastest, it slows down to almost nothing in 200 ms.
  assert.ok(v[75] > v[77] && v[77] > v[79] && v[79] < v[75] * 0.1, JSON.stringify(v.slice(74, 82)));
  // Between moves the frame still drifts (breathes), slower than any move and not at a constant speed.
  assert.ok(v[30] > 0 && v[30] < v[75] / 10);
  assert.ok(Math.abs(v[2] - v[40]) > 1e-5, "drift is eased, not linear");
  assert.ok(Math.min(...z) >= 1, "zoom never shows beyond the art");
  assert.equal(ease(0), 0); assert.equal(ease(1), 1); assert.ok(ease(0.25) > 0.6, "fast start like cubic-bezier(0.22,1,0.36,1)");
});

test("shot–reverse-shot: each speaker's head on their own side; it moves up, not across, when the detail is there", () => {
  const a = safeArea();
  for (const sp of [1, 2] as const) {
    const r = speakerHeadRect(sp, 0.5, 0.3)!;
    assert.equal(r.x, sp === 1 ? a.left : a.right - SPEAKER_HEAD_PX);
    assert.deepEqual(safeZoneIssues([r]), []);
    const low = r.y;
    const moved = speakerHeadRect(sp, (r.x + r.w / 2) / 1080, (r.y + r.h / 2) / 1920, "200")!;
    assert.equal(moved.x, r.x, "same side");
    assert.ok(moved.y < low, "goes up");
    assert.deepEqual(safeZoneIssues([moved]), []);
  }
  const p = punchHeadRect(384);
  assert.ok(p.w >= 600 && p.w <= 756, `tight close-up ${p.w}px`);
  assert.equal(punchHeadRect(2000).w, 756, "70% of the width once the sprite is large enough");
  assert.deepEqual(safeZoneIssues([p]), []);
});

test("rhythm of the reference edit holds on the fixture; a missing punchline, a hidden detail and a slow start are caught", () => {
  const s = scenes();
  assert.deepEqual(editRhythmIssues(s, s.map((x) => x.targetSeconds)), []);
  assert.equal(punchlineIndex(s), PLAN_B_ROWS.findIndex((r) => (r[6] as { pauseBefore?: boolean } | undefined)?.pauseBefore));
  assert.ok(isBeatChange(s, 2) && !isBeatChange(s, 1));
  const flat = s.map((x) => ({ ...x, editorialPanel: { ...x.editorialPanel!, pauseBefore: false, beat: x.editorialPanel!.beat === "conclusion" ? "math" as const : x.editorialPanel!.beat } }));
  assert.ok(editRhythmIssues(flat, flat.map((x) => x.targetSeconds)).some((i) => /панчлайн/.test(i)));
  const late = [{ ...s[0], editorialPanel: { ...s[0].editorialPanel!, cut: "motion" as const } }, ...s.slice(1)];
  assert.ok(editRhythmIssues(late, [5, ...s.slice(1).map((x) => x.targetSeconds)]).some((i) => /4-й секунды/.test(i)));
});

test("J-cut: the next speaker is heard 0.12 s before the cut; plain cut at a new part and after the pause; total length kept", () => {
  const W = (t0: number): WordTime[] => [{ w: "x", t0, t1: t0 + 0.4 }];
  const s = scenes().map((x) => ({ ...x, ruWords: W(0.05), uzWords: W(0.08) }));
  const slots = s.map((x) => x.targetSeconds);
  const { seconds, delay } = jCutPictureSeconds(s, slots, "ru");
  assert.ok(Math.abs(seconds.reduce((a, b) => a + b, 0) - slots.reduce((a, b) => a + b, 0)) < 1e-6);
  s.forEach((x, i) => {
    const prev = s[i - 1]?.editorialPanel, p = x.editorialPanel!;
    const dialogue = i > 0 && prev!.speaker !== p.speaker && !p.pauseBefore && !isBeatChange(s, i);
    assert.equal(Number(delay[i].toFixed(3)), dialogue ? Number((0.05 + J_CUT_SEC).toFixed(3)) : 0, `план ${i + 1}`);
    assert.ok(seconds[i] >= 1);
  });
  assert.ok(delay.some((d) => d > 0) && delay.some((d, i) => i > 0 && d === 0));
});

test("render: whip blurs the cut frames, the speaker's head sits on their side, the punchline goes to a tight close-up", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rhythm-"));
  try {
    const art = path.join(dir, "art.png");
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1080x1920", "-frames:v", "1", art]);
    const gray = async (file: string, n: number, r = { x: 0, y: 0, w: 1080, h: 1920 }) =>
      (await run("ffmpeg", ["-v", "error", "-i", file, "-vf", `select=eq(n\\,${n}),crop=${r.w}:${r.h}:${r.x}:${r.y},format=gray`, "-frames:v", "1", "-f", "rawvideo", "pipe:1"], { encoding: "buffer", maxBuffer: 1 << 26 })).stdout as Buffer;
    const sharp = (b: Buffer, w: number) => { let n = 0; for (let i = 1; i < b.length; i++) if (i % w) n += Math.abs(b[i] - b[i - 1]); return n / b.length; };
    const base = { cut: "hold", focusX: 0.5, focusY: 0.3, emotion: "talking", fact: 0, speaker: 2 } as const;
    const out = path.join(dir, "whip.mp4");
    await renderEditorialPanel(base as never, art, 1.5, out, 0.75, { speakerId: "P03", whipIn: true, whipOut: true });
    assert.ok(sharp(await gray(out, 0), 1080) < sharp(await gray(out, 20), 1080) * 0.7, "first frame smeared by the whip");
    assert.ok(sharp(await gray(out, 44), 1080) < sharp(await gray(out, 20), 1080) * 0.7, "last frame smeared by the whip");
    // The head of hero 2 is on the right: that corner differs from a render without a speaker.
    const plain = path.join(dir, "plain.mp4");
    await renderEditorialPanel({ ...base, speaker: undefined } as never, art, 1.5, plain, 0.75);
    const r = speakerHeadRect(2, 0.5, 0.3)!, l = { ...r, x: 1080 - r.x - r.w };
    const diff = (a: Buffer, b: Buffer) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
    assert.ok(diff(await gray(out, 20, r), await gray(plain, 20, r)) > 10, "head on the right");
    assert.ok(diff(await gray(out, 20, l), await gray(plain, 20, l)) < 3, "nothing on the left");
    const punch = path.join(dir, "punch.mp4");
    await renderEditorialPanel(base as never, art, 2, punch, 1, { speakerId: "P03", punch: true });
    const c = { x: 440, y: 900, w: 200, h: 200 };
    assert.ok(diff(await gray(punch, 10, c), await gray(punch, 50, c)) > 10, "close-up arrives on the beat, centred");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("a macro pair is two pictures: the wide one, then a hard cut on the beat to its own close-up, each with a light push", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "macro-"));
  try {
    const art = async (name: string, color: string) => {
      const f = path.join(dir, name);
      await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=1620x2880`, "-frames:v", "1", f]);
      return f;
    };
    const wide = await art("wide.png", "red"), macro = await art("macro.png", "blue");
    const out = path.join(dir, "pair.mp4");
    await renderEditorialPanel({ cut: "wide_detail", focusX: 0.5, focusY: 0.5, emotion: "calm", fact: 0, detailEn: "a coin" },
      wide, 2, out, 1, { detailArt: macro });
    const at = async (t: number) => {
      const { stdout } = await run("ffmpeg", ["-v", "error", "-ss", String(t), "-i", out, "-vf", "crop=2:2:540:960", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { encoding: "buffer" });
      const [r, , b] = [...(stdout as Buffer)];
      return r > b ? "wide" : "macro";
    };
    assert.equal(await at(0.4), "wide");
    assert.equal(await at(1.5), "macro");
    // The detail_wide order starts on the close-up.
    await renderEditorialPanel({ cut: "detail_wide", focusX: 0.5, focusY: 0.5, emotion: "calm", fact: 0, detailEn: "a coin" },
      wide, 2, out, 1, { detailArt: macro });
    assert.equal(await at(0.4), "macro");
    assert.equal(await at(1.5), "wide");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("one language's cut: the meter's timeline is the renderer's (only that language's words set the beat)", () => {
  const sc = scenes().map((s) => ({
    ...s,
    ruWords: [{ w: "раз", t0: 0, t1: 0.4 }, { w: "два,", t0: 0.5, t1: 0.9 }, { w: "три", t0: 2.6, t1: 3 }],
    uzWords: [{ w: "bir", t0: 0, t1: 0.4 }, { w: "ikki,", t0: 0.5, t1: 2.3 }, { w: "uch", t0: 2.5, t1: 3 }],
  }));
  const slots = sc.map(() => 4);
  // What the renderer is given for the RU file: the scenes with the Uzbek words dropped.
  const rendered = pictureTimeline(sc.map((s) => ({ ...s, uzWords: undefined })), slots, "ru");
  assert.deepEqual(pictureTimeline(sc, slots, "ru").cuts, rendered.cuts);
  assert.deepEqual(pictureTimeline(sc, slots, "ru").beats, rendered.beats);
});

test("finale: on the aphorism's last word the close-up opens to the two-shot of both heroes (the cover), so the loop is clean", async () => {
  // Timeline: the cut sits on the last word of hero 2's last conclusion line, in the meter and the renderer alike.
  const sc = scenes();
  const k = sc.map((s) => s.editorialPanel?.beat).lastIndexOf("conclusion");
  assert.equal(sc[k].editorialPanel?.speaker, 2);
  const n = sc[k].ruNarration.split(/\s+/).length;
  const words: WordTime[] = sc[k].ruNarration.split(/\s+/).map((w, i) => ({ w, t0: 0.2 + i * 0.28, t1: 0.45 + i * 0.28 }));
  const withWords = sc.map((s, i) => (i === k ? { ...s, ruWords: words } : s));
  const slots = sc.map((s) => s.targetSeconds);
  const tl = pictureTimeline(withWords, slots, "ru");
  assert.equal(tl.finale?.index, k);
  const starts = tl.seconds.map((_, i) => tl.seconds.slice(0, i).reduce((a, b) => a + b, 0));
  assert.ok(Math.abs(tl.finale!.at - (words[n - 1].t0 - tl.delay[k])) < 0.002);
  assert.ok(tl.cuts.some((c) => Math.abs(c - (starts[k] + tl.finale!.at)) < 0.002), "the meter expects the two-shot cut");
  // Without measured words there is no guess: no finale cut.
  assert.equal(pictureTimeline(sc, slots, "ru").finale, undefined);

  // Render: blur and the speaker's close-up before, the sharp picture with both heads after.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "finale-"));
  try {
    const art = path.join(dir, "art.png");
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1080x1920", "-frames:v", "1", art]);
    const out = path.join(dir, "finale.mp4");
    const panel = { cut: "hold", focusX: 0.5, focusY: 0.4, emotion: "calm", fact: 0, speaker: 2, beat: "conclusion" } as const;
    await renderEditorialPanel(panel as never, art, 3, out, 0.6, { speakerId: "P03", punch: true,
      twoShot: { fromFrame: 60, heads: [{ id: "P08", emotion: "talking" }, { id: "P03", emotion: "calm" }] } });
    const gray = async (nf: number, r: { x: number; y: number; w: number; h: number }) =>
      (await run("ffmpeg", ["-v", "error", "-i", out, "-vf", `select=eq(n\\,${nf}),crop=${r.w}:${r.h}:${r.x}:${r.y},format=gray`, "-frames:v", "1", "-f", "rawvideo", "pipe:1"], { encoding: "buffer", maxBuffer: 1 << 26 })).stdout as Buffer;
    const sharp = (b: Buffer, w: number) => { let s = 0; for (let i = 1; i < b.length; i++) if (i % w) s += Math.abs(b[i] - b[i - 1]); return s / b.length; };
    const [left] = (await import("./safeZone.js")).coverHeadRects();
    const diff = (a: Buffer, b: Buffer) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
    const top = { x: 0, y: 300, w: 1080, h: 300 };
    assert.ok(sharp(await gray(70, top), 1080) > sharp(await gray(40, top), 1080) * 1.4, "the blur behind the close-up is gone in the two-shot");
    assert.ok(diff(await gray(40, left), await gray(70, left)) > 10, "hero 1's head appears on the left in the two-shot");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("a label from the script is stamped over the art in the brand font on a paper plate, inside the safe zone", async () => {
  const { signLayout } = await import("./safeZone.js");
  const box = signLayout("Договор займа");
  assert.deepEqual(safeZoneIssues([box.rect]), []);
  const longOne = signLayout("Qarz shartnomasi va ilovalari");
  assert.deepEqual(safeZoneIssues([longOne.rect]), [], "a long label shrinks to fit");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sign-"));
  try {
    const art = path.join(dir, "art.png");
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=0x203040:s=1620x2880", "-frames:v", "1", art]);
    const out = path.join(dir, "sign.mp4");
    // Quotes, colons and a percent sign reach the frame as text, never as filter syntax.
    await renderEditorialPanel({ cut: "hold", focusX: 0.5, focusY: 0.5, emotion: "calm", fact: 0 } as never, art, 1, out, 0.5, { sign: "Ставка: 25% 'годовых'" });
    const { stdout } = await run("ffmpeg", ["-v", "error", "-ss", "0.5", "-i", out, "-vf", `crop=6:6:${box.rect.x + 4}:${box.rect.y + 4}`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { encoding: "buffer" });
    const [r, g, b] = [...(stdout as Buffer)];
    assert.ok(r > 200 && g > 200 && b > 180, `paper plate at the label's corner (${r},${g},${b})`);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
