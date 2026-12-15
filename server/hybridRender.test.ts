import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BROLL_LEAD_SEC, BROLL_TAIL_SEC, LINE_GAP_SEC, MIN_SPEED, captionGroups, captionText, cutArgs, episodeAss, gapIssues, lineGaps, planCut, renderEpisode, voiceGainsDb, type CutScene } from "./hybridRender.js";
import { captionFieldPx, textWidthPx, brand, brandFontFile } from "./brand.js";
import { toUzbek2027, uzbekForReaders, uzbekForSpeech, normalizeUzbek } from "./uzbekScript.js";
import { TRIM_PAD_SEC } from "./speechTrim.js";
import { mediaSeconds } from "./media.js";

const run = promisify(execFile);
const talk = (start: number, end: number, clipSec = 6): CutScene => ({ mode: "talking_closeup", clipPath: "t.mp4", clipSec, line: "Qarz besh yil gapiradi.", speech: { start, end, duration: clipSec } });
const broll = (lineSec: number, pending = true): CutScene => ({ mode: "broll_motion", clipPath: "b.mp4", clipSec: 5, line: "Bank toʻyga kelmaydi.", lineSec, voicePending: pending, voicePath: pending ? undefined : "vo.mp3" });

test("cut plan: talking clips keep only the speech with 0.15 s of air; b-roll ends a breath after its line", () => {
  const { pieces, issues } = planCut([talk(0.7, 4.2), broll(2), broll(4.9)]);
  assert.deepEqual(issues, []);
  assert.ok(Math.abs(pieces[0].from - (0.7 - TRIM_PAD_SEC)) < 1e-6 && Math.abs(pieces[0].to - (4.2 + TRIM_PAD_SEC)) < 1e-6, JSON.stringify(pieces[0]));
  assert.equal(pieces[0].speechAt, TRIM_PAD_SEC);
  assert.equal(pieces[1].dur, BROLL_LEAD_SEC + 2 + BROLL_TAIL_SEC);
  assert.equal(pieces[1].speechAt, BROLL_LEAD_SEC);
  assert.equal(pieces[1].at, pieces[0].dur);
  // 4.9 s + breath > 5 s: slowed, never below MIN_SPEED.
  assert.ok(pieces[2].speed >= MIN_SPEED && pieces[2].speed < 1);
  assert.ok(planCut([broll(6)]).issues.length === 1, "a line no slot can carry stops the render");
});

test("joins between lines: 0.25–0.45 s at every kind of join; a recording's own leading silence is cut", () => {
  const rec = (start: number, end: number): CutScene => ({ ...broll(0, false), lineSec: end - start, speech: { start, end, duration: end + 0.2, levelDb: -20 } });
  const scenes = [talk(0.7, 3.2), talk(0.5, 3.0), broll(3), broll(2.5), rec(0.25, 3.0), talk(0.6, 3.1), rec(0.05, 2.0)];
  const { pieces, issues } = planCut(scenes);
  assert.deepEqual(issues, []);
  const gaps = lineGaps(pieces);
  for (const [i, g] of gaps.entries()) assert.ok(g >= LINE_GAP_SEC[0] - 1e-6 && g <= LINE_GAP_SEC[1] + 1e-6, `join ${i + 1}→${i + 2}: ${g} s (${gaps.join(", ")})`);
  assert.deepEqual(gapIssues(pieces), []);
  // ElevenLabs silence before the voice (0.25 s) is cut to the 0.1 s lead; a recording that starts at once keeps what it has.
  assert.equal(pieces[4].voiceFrom, 0.15);
  assert.equal(pieces[4].speechAt, BROLL_LEAD_SEC);
  assert.equal(pieces[6].voiceFrom, 0);
  assert.equal(pieces[6].voiceDelay, 0.05, "a recording with no silence of its own is delayed to the same lead");
  const graph = cutArgs({ scenes, pieces, assPath: "/tmp/c.ass", outPath: "/tmp/o.mp4" });
  assert.match(graph[graph.indexOf("-filter_complex") + 1], /atrim=start=0\.15/);
  // A glued join is reported.
  assert.match(gapIssues([{ ...pieces[0] }, { ...pieces[1], at: pieces[0].dur - 0.4 }])[0] ?? "", /наезжают/);
});

test("voice levels: every plan is evened to the episode median (MAGI takes differ), capped, silent slots untouched", () => {
  const lv = (levelDb: number): CutScene => ({ ...talk(0.6, 3.0), speech: { start: 0.6, end: 3.0, duration: 6, levelDb } });
  const scenes = [lv(-18), lv(-24), lv(-21), broll(2), lv(-40)];
  const g = voiceGainsDb(scenes);
  assert.deepEqual(g.slice(0, 4), [-4.5, 1.5, -1.5, 0]);
  assert.equal(g[4], 9, "capped at +9 dB");
  const graph = cutArgs({ scenes, pieces: planCut(scenes).pieces, assPath: "/tmp/c.ass", outPath: "/tmp/o.mp4" });
  assert.match(graph[graph.indexOf("-filter_complex") + 1], /volume=-4\.5dB\[a0\]/);
  assert.deepEqual(voiceGainsDb([lv(-20)]), [0], "one measured plan: nothing to even");
  // The bed ducks under the voice, the whole mix is normalised once.
  const mixed = cutArgs({ scenes: [{ ...lv(-20), ambiencePath: "amb.wav" }], pieces: planCut([lv(-20)]).pieces, assPath: "/tmp/c.ass", outPath: "/tmp/o.mp4", musicPath: "m.mp3" });
  assert.match(mixed[mixed.indexOf("-filter_complex") + 1], /sidechaincompress=.*loudnorm=I=-14/);
});

test("Uzbek: every apostrophe shape becomes one; ö ğ ş ç on screen, today's letters for the voice; the tutuq stays", () => {
  for (const q of ["'", "\u2018", "\u2019", "\u02BB", "`", "\u00B4"]) {
    assert.equal(toUzbek2027(`O${q}zbekiston, g${q}isht, ma${q}no`), "Özbekiston, ğişt, ma\u02BCno", `apostrophe U+${q.charCodeAt(0).toString(16)}`);
    assert.equal(normalizeUzbek(`o${q}g${q}il`), "o\u02BBg\u02BBil");
  }
  assert.equal(uzbekForReaders("Choyxonachi shunday dedi: san'at — ma'no", "2027"), "Çoyxonaçi şunday dedi: sanʼat — maʼno");
  assert.equal(toUzbek2027("Is'hoq"), "Ishoq", "s and h kept apart by the tutuq are two letters, not ş");
  assert.equal(uzbekForSpeech("Qöşnilar çoy içdi"), "Qoʻshnilar choy ichdi", "an edit typed in the new letters reaches the voice in today's");
  assert.equal(captionText("o'g'il ma'no", "uz"), "ÖĞIL MAʼNO");
});

test("captions: one line inside the safe field, measured in the brand font; a word wider than the field is narrowed", () => {
  const field = captionFieldPx();
  assert.equal(field, 1080 - 65 - 162);
  assert.ok(Math.abs(textWidthPx("QÖŞNILAR TÖYGA") - 640) < 25, String(textWidthPx("QÖŞNILAR TÖYGA")));
  const g = captionGroups("Ikki yil? Oyligingning yarmi bankka ketadi.", 0, 3.7, "uz");
  assert.ok(g.every((x) => textWidthPx(x.text) <= field), g.map((x) => `${x.text} ${textWidthPx(x.text).toFixed(0)}`).join(" | "));
  const wide = captionGroups("Muvaffaqiyatsizliklarimiz haqida gapirmaylik", 0, 3.5, "uz");
  assert.ok(wide.every((x) => textWidthPx(x.text) <= field || !x.text.includes(" ")), wide.map((x) => x.text).join(" | "));
  assert.equal(wide[0].text, "MUVAFFAQIYATSIZLIKLARIMIZ", "a long word stands alone instead of wrapping to a second line");
  const ass = episodeAss([{ ...talk(0.5, 3), line: "Muvaffaqiyatsizliklarimizdan" }], planCut([talk(0.5, 3)]).pieces, "uz");
  assert.match(ass, /WrapStyle: 2/);
  assert.match(ass, /\{\\fscx\d+\}MUVAFFAQIYATSIZLIKLARIMIZDAN/);
});

test("subtitle frame 1080×1920: Ö ö Ğ ğ Ş ş Ç ç maʼno drawn in the brand font, no missing glyph, inside the safe zone", { timeout: 60_000 }, async () => {
  const font = brandFontFile();
  assert.ok(font, "brand font in the repository");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-caption-"));
  try {
    const scenes = [{ ...talk(0.1, 2.0, 3), line: "Ö ö Ğ ğ Ş ş Ç ç maʼno" }];
    const { pieces } = planCut(scenes);
    // Exactly the episode's caption style; one group so the whole phrase is on the frame.
    const ass = episodeAss(scenes, pieces, "uz").replace(/^Dialogue:.*$/gm, "").trimEnd() + "\nDialogue: 0,0:00:00.00,0:00:05.00,Caption,,0,0,0,,Ö ö Ğ ğ Ş ş Ç ç maʼno\n";
    const assPath = path.join(dir, "c.ass");
    await fs.writeFile(assPath, ass);
    const png = path.join(dir, "frame.png");
    const esc = (p: string) => p.replace(/\\/g, "/").replace(/:/g, "\\:");
    await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x1B2A33:s=1080x1920:d=1", "-vf", `ass='${esc(assPath)}':fontsdir='${esc(path.dirname(font!))}'`, "-frames:v", "1", png]);
    const raw = (await run("ffmpeg", ["-v", "error", "-i", png, "-f", "rawvideo", "-pix_fmt", "gray", "-"], { encoding: "buffer", maxBuffer: 8 << 20 })).stdout as unknown as Buffer;
    let x0 = 1080, x1 = 0, y0 = 1920, y1 = 0;
    for (let y = 0; y < 1920; y++) for (let x = 0; x < 1080; x++) if (raw[y * 1080 + x] > 200) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const z = brand().safeZone;
    assert.ok(x1 > x0, "text drawn");
    assert.ok(x0 >= Math.round(1080 * z.left) && x1 <= 1080 - Math.round(1080 * z.right), `x ${x0}–${x1}`);
    assert.ok(y1 <= 1920 - Math.round(1920 * z.bottom) && y0 >= Math.round(1920 * z.top), `y ${y0}–${y1}`);
    assert.ok(y1 - y0 < 130, `one line, ${y1 - y0} px tall`);
    // Missing glyphs come out as boxes of one width: the drawn width matches the font's own advances.
    const want = textWidthPx("Ö ö Ğ ğ Ş ş Ç ç maʼno") - 2 * brand().subtitles.outlinePx;
    assert.ok(Math.abs(x1 - x0 - want) < 25, `drawn ${x1 - x0} px vs font ${want.toFixed(0)} px`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("captions: Uzbek in the readers' alphabet, ≤3 words, inside their scene; no badges in the cut", () => {
  assert.equal(captionText("Qo'shnilar gapiradi, choy ichamiz", "uz"), "QÖŞNILAR GAPIRADI, ÇOY IÇAMIZ");
  const g = captionGroups("Qoʻshnilar bir kecha gapiradi. Qarz besh yil gapiradi.", 1, 4, "uz");
  assert.ok(g.every((x) => x.text.split(" ").length <= 3));
  assert.ok(g[0].t0 >= 1 && g.at(-1)!.t1 <= 5.001);
  const scenes = [talk(0.7, 4.2), broll(2)];
  const { pieces } = planCut(scenes);
  const ass = episodeAss(scenes, pieces, "uz");
  assert.match(ass, /Style: Caption,Inter,84,/);
  const args = cutArgs({ scenes, pieces, assPath: "/tmp/c.ass", outPath: "/tmp/o.mp4" });
  const graph = args[args.indexOf("-filter_complex") + 1];
  assert.doesNotMatch(graph, /drawtext|zoompan|whoosh|swoosh/);
  assert.match(graph, /afade=t=in:d=0\.040/);
  assert.match(graph, /loudnorm=I=-14:/);
});

test("render: real clips are cut to the speech, the pending b-roll slot is silent with its caption, the file is the planned length", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-render-"));
  try {
    const ff = (a: string[]) => run("ffmpeg", ["-y", "-v", "error", ...a]);
    const t = path.join(dir, "talk.mp4");
    // 6 s clip: 0.7 s of air, 3.5 s of "speech", air.
    await ff(["-f", "lavfi", "-i", "testsrc2=size=540x960:rate=30:duration=6", "-f", "lavfi", "-i", "sine=frequency=220:duration=3.5:sample_rate=48000",
      "-filter_complex", "[1:a]adelay=700:all=1,apad=whole_dur=6[a]", "-map", "0:v", "-map", "[a]", "-t", "6", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", t]);
    const b = path.join(dir, "broll.mp4");
    await ff(["-f", "lavfi", "-i", "mandelbrot=size=540x960:rate=30", "-t", "5", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", b]);
    const scenes: CutScene[] = [
      { ...talk(0.7, 4.2), clipPath: t },
      { ...broll(2.2), clipPath: b },
    ];
    const out = await renderEpisode({ orderDir: dir, scenes, language: "uz", draft: true });
    const want = out.pieces.reduce((a, p) => a + p.dur, 0);
    assert.ok(Math.abs((await mediaSeconds(out.path)) - want) < 0.1, `${await mediaSeconds(out.path)} vs ${want}`);
    assert.match(out.path, /video-uz-draft\.mp4$/);
    assert.match(await fs.readFile(out.srtPath, "utf8"), /Bank töyga kelmaydi/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
