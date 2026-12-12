/**
 * Rebuilds a finished animated order as a voice-led collage, $0: the paid
 * frames of every shot become two camera set-ups (wide → speaker, then the
 * end frame on the one who answers), drawn by the studio's illustrated-edit
 * renderer (server/editorialRender.ts). The sound is the finished episode's
 * own track (voices, music, effects), so only the picture changes.
 *
 *   npx tsx tools/rebuild_collage.mts <orderId> --out <dir>
 *     [--title-ru "…"] [--title-uz "…"] [--figures '{"2":["7–5","½"],"7":["21"]}']
 *
 * Needs STUDIO_DATA_DIR (orders.json and renders) and the finished RU/UZ mp4
 * files (--ru, --uz; default: the order's own outputs).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { renderEditorialPanel } from "../server/editorialRender.ts";
import type { EditorialPanel } from "../server/editorialCut.ts";

const args = process.argv.slice(2);
const orderId = args[0];
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
if (!orderId || !opt("out")) {
  console.error("usage: rebuild_collage.mts <orderId> --out <dir> [--ru f.mp4 --uz f.mp4] [--title-ru …] [--title-uz …] [--figures json]");
  process.exit(2);
}
const dataDir = process.env.STUDIO_DATA_DIR ?? path.resolve("data");
const out = path.resolve(opt("out")!);
mkdirSync(out, { recursive: true });
const all = JSON.parse(readFileSync(path.join(dataDir, "orders.json"), "utf8"));
const order = (Array.isArray(all) ? all : Object.values(all)).find((o: { id: string }) => o.id === orderId);
if (!order) throw Error(`нет заказа ${orderId}`);
const visuals = path.join(dataDir, "renders", orderId, "visuals");
const figures: Record<string, string[]> = JSON.parse(opt("figures") ?? "{}");

const probe = (f: string) =>
  Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());
const ffmpeg = (a: string[]) => execFileSync("ffmpeg", ["-y", "-v", "error", ...a]);

type Scene = {
  characterId: string;
  replyCharacterId?: string;
  visibleIds?: string[];
  shotSeconds?: number;
  targetSeconds?: number;
  visualAssets?: { startPeopleBoxes?: number[][]; clipSegment?: { startSec: number; endSec: number } };
};
const scenes: Scene[] = order.scenes;
const lengthOf = (s: Scene) =>
  s.visualAssets?.clipSegment ? s.visualAssets.clipSegment.endSec - s.visualAssets.clipSegment.startSec : s.shotSeconds ?? s.targetSeconds ?? 5;

// Where each person stands across the episode: the boxes follow the order of visibleIds.
const knownX = new Map<string, number>();
for (const s of scenes) {
  const boxes = s.visualAssets?.startPeopleBoxes;
  (s.visibleIds ?? []).forEach((id, k) => {
    const b = boxes?.[k];
    if (b && !knownX.has(id)) knownX.set(id, (b[0] + b[2]) / 2);
  });
}
const focusOf = (s: Scene, id: string | undefined): number => {
  if (!id) return 0.5;
  const k = (s.visibleIds ?? []).indexOf(id);
  const b = k >= 0 ? s.visualAssets?.startPeopleBoxes?.[k] : undefined;
  const cx = b ? (b[0] + b[2]) / 2 : knownX.get(id) ?? 0.5;
  return Math.min(0.95, Math.max(0.05, cx));
};

async function build(lang: "ru" | "uz", episode: string, title?: string) {
  const audioSec = probe(episode);
  const planned = scenes.map(lengthOf);
  const scale = audioSec / planned.reduce((a, b) => a + b, 0);
  const parts: string[] = [];
  for (const [i, s] of scenes.entries()) {
    const start = path.join(visuals, `scene_${i}_start.png`);
    const endFile = path.join(visuals, `scene_${i}_end.png`);
    const end = existsSync(endFile) ? endFile : start;
    const total = planned[i] * scale;
    const first = Math.round(total * 0.55 * 30) / 30;
    const second = total - first;
    const fig = figures[String(i)] ?? [];
    const a: EditorialPanel = { cut: "wide_detail", focusX: focusOf(s, s.characterId), focusY: 0.42, emotion: "calm", fact: 0, figure: fig[0] };
    const b: EditorialPanel = {
      cut: end === start ? "detail_wide" : "hold",
      focusX: focusOf(s, s.replyCharacterId ?? s.characterId),
      focusY: 0.42,
      emotion: "calm",
      fact: 0,
      figure: fig[1],
    };
    const pa = path.join(out, `${lang}_${i}_a.mp4`);
    const pb = path.join(out, `${lang}_${i}_b.mp4`);
    await renderEditorialPanel(a, start, first, pa);
    await renderEditorialPanel(b, end, second, pb);
    parts.push(pa, pb);
  }
  const list = path.join(out, `${lang}_list.txt`);
  writeFileSync(list, parts.map((p) => `file '${p}'`).join("\n"));
  const silent = path.join(out, `${lang}_picture.mp4`);
  ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", silent]);
  const titled = title ? path.join(out, `${lang}_titled.mp4`) : silent;
  if (title) {
    // The title is the owner's text: written to a file, never into the filtergraph.
    const tf = path.join(out, `${lang}_title.txt`);
    writeFileSync(tf, title.replace(/\s+[—–-]\s+/, "\n"));
    ffmpeg(["-i", silent, "-vf",
      `drawtext=font='DejaVu Sans':textfile='${tf}':fontsize=64:line_spacing=14:fontcolor=white:box=1:boxcolor=black@0.7:boxborderw=24:x=(w-tw)/2:y=210:enable='lt(t,3.5)'`,
      "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", titled]);
  }
  const final = path.join(out, `collage_${lang}.mp4`);
  ffmpeg(["-i", titled, "-i", episode, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", final]);
  console.log(`${final}: ${probe(final).toFixed(1)} с, ${parts.length} кадров-планов`);
}

const outputs = order.outputs ?? {};
const fileOf = (lang: "ru" | "uz") =>
  opt(lang) ?? path.join(dataDir, "renders", orderId, path.basename(String(outputs[lang]?.localPath ?? `${lang}.mp4`)));
await build("ru", fileOf("ru"), opt("title-ru"));
await build("uz", fileOf("uz"), opt("title-uz"));
