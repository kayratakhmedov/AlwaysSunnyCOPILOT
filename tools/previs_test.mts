// Live test: Blender blockout → look frames in our 2D style (Nano Banana) →
// wavespeed-ai/3d-to-video. Three shots with 1, 2 and 3 characters.
//
//   npx tsx tools/previs_test.mts quote  --dir <blockout dir>               # free
//   npx tsx tools/previs_test.mts run    --dir <blockout dir> --confirm-usd 1.5
//
// <blockout dir> holds shot1_masha/, shot2_aziz_anvar/, shot3_bazaar/ made by
// tools/blender_blockout.py (layout.mp4, first.png, last.png). Every paid call
// is quoted first (POST /model/price, free) and refused if the running total
// would pass --confirm-usd. Task ids go to <dir>/previs-ledger.json, so a rerun
// polls an existing task instead of paying again. In a cloud session add
// NODE_USE_ENV_PROXY=1 and --proxy-keys.
//
// Framing check (free, Gemini vision): before the clip is paid, each look frame
// is compared with the blockout (layout.json). A frame with a figure in the
// wrong place is redrawn with a fix hint (~$0.04) up to --frame-tries times in
// total (default 3); if none passes, that shot's clip is not paid at all.
// The last frame is an EDIT of the finished first frame (only the people move),
// and a background check compares the two frames outside the people, with the
// camera move the blockout shows; a changed set is redrawn the same way.
// Objects come from the location file the blockout used (layout.json meta).
// --no-framing-check turns all checks off.
import fs from "node:fs/promises";
import path from "node:path";
import { checkFraming, expectedFromLayout, geminiDetector, type BlockoutLayout, type Box, type CastLook, type Detection } from "../server/framingCheck.ts";
import { checkBackground } from "../server/backgroundCheck.ts";
import { lastFrameEditPrompt, propsPrompt, type PromptLayout } from "../server/previsPrompt.ts";
import { packCrop, type PackView } from "../server/castPack.ts";

const API = "https://api.wavespeed.ai/api/v3";
const IMAGE_MODEL = "google/nano-banana-2.1/edit";
const VIDEO_MODEL = "wavespeed-ai/3d-to-video";

const argv = process.argv.slice(2);
const mode = argv[0];
const opt = (k: string) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
if (argv.includes("--proxy-keys") && !process.env.WAVESPEED_API_KEY?.trim()) process.env.WAVESPEED_API_KEY = "proxy-injected";
if (argv.includes("--proxy-keys") && !process.env.GEMINI_API_KEY?.trim()) process.env.GEMINI_API_KEY = "proxy-injected";
const CHECK = !argv.includes("--no-framing-check");
const FRAME_TRIES = Math.max(1, Number(opt("frame-tries") ?? 3));
if (mode === "run" && CHECK && !process.env.GEMINI_API_KEY?.trim()) {
  console.error("Проверке кадров нужен GEMINI_API_KEY (в облаке: --proxy-keys). Без проверки: --no-framing-check.");
  process.exit(2);
}
const KEY = process.env.WAVESPEED_API_KEY?.trim();
const DIR = opt("dir");
if (!KEY || !DIR || (mode !== "quote" && mode !== "run")) {
  console.error("Использование: quote|run --dir <папка болванок> [--confirm-usd N] [--proxy-keys] [--frame-tries 3] [--no-framing-check]");
  process.exit(2);
}
const CAP = Number(opt("confirm-usd") ?? 0);
if (mode === "run" && !(CAP > 0)) {
  console.error("Для run нужен --confirm-usd (жёсткий лимит в долларах).");
  process.exit(2);
}
const ROOT = path.resolve(".");
const OUT = path.join(DIR, "out");
const LEDGER = path.join(DIR, "previs-ledger.json");

const STYLE =
  "hand-drawn 2D cartoon illustration exactly like the style sheet: clean ink outlines, flat saturated colours, simple two-tone cel shading, warm sunny light, Uzbek setting";

type Shot = {
  id: string;
  refs: string[]; // repo paths: portraits first, style sheet last
  cast: string; // who is which figure in the blockout; {1}, {2}… = portrait 1, 2… (image numbers are filled per prompt)
  figures: CastLook[]; // blockout actor names + short look, for the framing check
  setting: string;
  motion: string; // prompt for 3d-to-video, 1–2 sentences
};

const SHOTS: Shot[] = [
  {
    id: "shot1_masha",
    refs: ["cast/references/MASHA.png", "style/courtyard.png"],
    figures: [{ name: "MASHA", look: "young woman, light-brown bob, teal ikat dress" }],
    cast:
      "The teal figure is Masha from {1}: young woman, wavy light-brown bob, teal ikat dress with yellow chevrons over dark trousers. She faces the viewer in a medium shot.",
    setting: "A sunny Tashkent courtyard in warm daylight, sunlit sandy ground, a little sky above the wall.",
    motion:
      "In a sunny Tashkent courtyard, Masha talks straight to the viewer, explaining something with her right hand, then raises her index finger with a smile; the camera slowly pushes in.",
  },
  {
    id: "shot2_aziz_anvar",
    refs: ["cast/references/P10.png", "cast/references/P12.png", "style/courtyard.png"],
    figures: [
      { name: "ANVAR", look: "old man, silver moustache, dark skullcap, purple striped robe" },
      { name: "AZIZ", look: "boy about ten, white shirt, navy trousers" },
    ],
    cast:
      "The purple figure on the right is grandfather Anvar from {1}: old man, silver moustache, dark square skullcap, long striped purple chapan with a green sash. The small beige figure on the left is the boy Aziz from {2}: ten years old, short dark hair, white shirt, navy trousers, sneakers. Full figures, both feet on the ground.",
    setting: "A sunny Tashkent courtyard in warm daylight, sunlit sandy ground, a little sky above the wall.",
    motion:
      "In a sunny courtyard, the boy Aziz walks across to grandfather Anvar standing by the bench; Anvar turns to him and waves his raised hand in greeting.",
  },
  {
    id: "shot3_bazaar",
    refs: ["cast/references/P07.png", "cast/references/P03.png", "cast/references/P04.png", "style/bazaar.png"],
    figures: [
      { name: "MUBORAK", look: "plump woman in a pink-red dress behind the stall" },
      { name: "NILUFAR", look: "young woman with glasses in a long ikat dress" },
      { name: "KAMOL", look: "tall young man, curly hair, striped open robe, shoulder bag" },
    ],
    cast:
      "The small red figure behind the counter in the centre is the shopkeeper Muborak from {1}: plump woman, dark hair in a bun, pink-red ikat dress. The mauve figure on the left is Nilufar from {2}: young woman with glasses, short dark hair, ikat dress, holding a folder. The tall olive figure on the right is Kamol from {3}: tall young man, dark curly hair, striped open chapan over a white T-shirt, shoulder bag.",
    setting: "An evening bazaar in warm lamp light; no big people in the foreground besides the three.",
    motion:
      "At an evening bazaar stall, Nilufar points up at the sign board, the shopkeeper Muborak spreads her hands behind the counter, and Kamol walks up from the right to join them; the camera slowly pulls back.",
  },
];

async function api<T>(method: "GET" | "POST", route: string, body?: unknown): Promise<T & { code?: number; message?: string }> {
  const r = await fetch(`${API}${route}`, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120_000),
  });
  const j = (await r.json().catch(() => ({}))) as T & { code?: number; message?: string };
  if (!r.ok) throw new Error(`HTTP ${r.status} ${route}: ${String(j.message ?? "").slice(0, 200)}`);
  return j;
}

async function upload(file: string): Promise<string> {
  const bytes = await fs.readFile(file);
  const type = file.endsWith(".mp4") ? "video/mp4" : "image/png";
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)], { type }), path.basename(file));
  const r = await fetch(`${API}/media/upload/binary`, { method: "POST", headers: { Authorization: `Bearer ${KEY}` }, body: form, signal: AbortSignal.timeout(300_000) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j?.data?.download_url) throw new Error(`Загрузка ${path.basename(file)} не удалась (HTTP ${r.status}).`);
  return j.data.download_url;
}

async function quote(model: string, input: Record<string, unknown>): Promise<number> {
  const j: any = await api("POST", "/model/price", { model_id: model, input });
  const p = j?.data?.discounted_price ?? j?.data?.price;
  if (typeof p !== "number") throw new Error(`Нет цены для ${model}.`);
  return p;
}

type Entry = { key: string; model: string; usd: number; taskId?: string; status: string; output?: string };
async function readLedger(): Promise<Entry[]> {
  try {
    return JSON.parse(await fs.readFile(LEDGER, "utf8"));
  } catch {
    return [];
  }
}
async function writeLedger(l: Entry[]) {
  await fs.writeFile(LEDGER, JSON.stringify(l, null, 1));
}
const spent = (l: Entry[]) => l.filter((e) => e.status !== "rejected").reduce((s, e) => s + e.usd, 0);

async function paid(key: string, model: string, input: Record<string, unknown>, dest: string): Promise<string> {
  try {
    await fs.access(dest);
    return dest; // already have it
  } catch {}
  let ledger = await readLedger();
  let entry = ledger.find((e) => e.key === key);
  if (!entry || entry.status === "failed" || entry.status === "rejected") {
    const usd = await quote(model, input);
    const total = spent(ledger.filter((e) => e !== entry || e.status === "failed")) + usd;
    if (total > CAP + 1e-9) throw new Error(`Стоп: ${key} стоит $${usd.toFixed(3)}, итог был бы $${total.toFixed(3)} > лимита $${CAP}. Ничего не отправлено.`);
    const j: any = await api("POST", `/${model}`, input);
    const taskId = j?.data?.id;
    if (!taskId) throw new Error(`WaveSpeed не вернул id задания для ${key}.`);
    if (entry) ledger = ledger.filter((e) => e !== entry);
    entry = { key, model, usd, taskId, status: "submitted" };
    ledger.push(entry);
    await writeLedger(ledger);
    console.log(`  отправлено ${key}: $${usd.toFixed(3)}, всего $${spent(ledger).toFixed(3)} из $${CAP}`);
  }
  for (let i = 0; i < 400; i++) {
    const j: any = await api("GET", `/predictions/${entry.taskId}/result`);
    const st = j?.data?.status;
    if (st === "completed") {
      const url = j.data.outputs?.[0];
      const bin = Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(300_000) })).arrayBuffer());
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, bin);
      entry.status = "completed";
      entry.output = path.basename(dest);
      await writeLedger(ledger);
      return dest;
    }
    if (st === "failed") {
      entry.status = "failed";
      await writeLedger(ledger);
      throw new Error(`${key}: задание не удалось: ${String(j.data.error ?? "").slice(0, 200)}`);
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
  throw new Error(`${key}: не дождались результата, id сохранён в журнале.`);
}

/** Repo portraits → absolute paths, with the turnaround view for heroes the layout shows turned away. */
async function turnedRefs(refs: string[], layout: BlockoutLayout, which: "first" | "last"): Promise<string[]> {
  const meta = (layout as unknown as { meta: { cast?: Record<string, string> } }).meta;
  const frames = (layout as unknown as { frames: Array<{ actors: Record<string, { view?: string }> }> }).frames;
  const row = which === "first" ? frames[0] : frames[frames.length - 1];
  return Promise.all(
    refs.map(async (r) => {
      const id = r.match(/cast\/references\/([A-Z0-9]+)\.png$/)?.[1];
      const actor = id && Object.entries(meta.cast ?? {}).find(([, c]) => c === id)?.[0];
      const view = actor ? row?.actors[actor]?.view : undefined;
      if (!id || !view || view === "front") return path.join(ROOT, r);
      return (await packCrop(id, "view", view as PackView, ROOT)) ?? path.join(ROOT, r);
    })
  );
}

const castFor = (s: Shot, firstPortraitImage: number) => s.cast.replace(/\{(\d+)\}/g, (_, n) => `image ${firstPortraitImage + Number(n) - 1}`);

/** First frame: redraw the grey layout frame (image 1) with portraits 2.. and the style sheet last. */
function framePrompt(s: Shot, layout: PromptLayout, fixHint = ""): string {
  const n = s.refs.length + 1;
  return [
    `Redraw image 1 (a 3D layout frame with coloured blocks) as a finished frame in the ${STYLE} of image ${n}.`,
    "Keep the exact camera angle, framing, positions, sizes, facing directions and arm and head poses of every figure from image 1. Do not add or remove people.",
    castFor(s, 2),
    s.setting,
    propsPrompt(layout, "first"),
    "No text, no letters, no captions, no speech bubbles, no frame border.",
    fixHint,
  ]
    .filter(Boolean)
    .join(" ");
}

const detect = geminiDetector();

type Look = { file: string; people: Box[] };
const peopleBoxes = (d: Detection, s: Shot) =>
  d.figures.filter((f) => f.box && s.figures.some((c) => c.name.toUpperCase() === f.name.toUpperCase())).map((f) => f.box!) as Box[];

/** Paid look frame + free checks; redraws with a fix hint. `extra` runs after
 *  the framing check passes (the background check for the last frame).
 *  Returns the first frame that passes, or null if none did. */
async function checkedLook(
  s: Shot, which: "first" | "last", layout: BlockoutLayout,
  input: (fixHint: string) => Record<string, unknown>,
  extra?: (file: string, people: Box[]) => Promise<{ ok: boolean; issues: string[]; fixHint: string }>,
): Promise<Look | null> {
  const expected = expectedFromLayout(layout, which, { props: true });
  let hint = "";
  for (let t = 1; t <= FRAME_TRIES; t++) {
    const suffix = t === 1 ? "" : `_${t}`;
    const file = await paid(`${s.id}:${which}${t === 1 ? "" : "#" + t}`, IMAGE_MODEL, input(hint), path.join(OUT, `${s.id}_${which}${suffix}.png`));
    if (!CHECK) return { file, people: [] };
    const v = await checkFraming(await fs.readFile(file), expected, s.figures, detect);
    for (const w of v.warnings) console.log(`  заметка ${which}: ${w}`);
    if (!v.ok) {
      console.log(`  кадр ${which} (попытка ${t}) — брак расстановки: ${v.issues.join("; ")}`);
      hint = v.fixHint;
      continue;
    }
    const people = peopleBoxes(v.detection, s);
    if (extra) {
      const e = await extra(file, people);
      if (!e.ok) {
        console.log(`  кадр ${which} (попытка ${t}) — брак фона: ${e.issues.join("; ")}`);
        hint = e.fixHint;
        continue;
      }
    }
    console.log(`  кадр ${which} (попытка ${t}): расстановка${extra ? " и фон" : ""} совпали с болванкой`);
    return { file, people };
  }
  return null;
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  // dry inputs for quotes: price does not depend on the pictures, only on settings and video length
  if (mode === "quote") {
    let total = 0;
    for (const s of SHOTS) {
      const layout = path.join(DIR!, s.id, "layout.mp4");
      const v = await upload(layout); // upload is free
      const img = await quote(IMAGE_MODEL, { prompt: "x", images: [v.replace(/\.mp4$/, ".png")], aspect_ratio: "9:16", output_format: "png", resolution: "1k" });
      const vid = await quote(VIDEO_MODEL, { video: v, image: "https://d2h7xmz5gqybh9.cloudfront.net/sample.png", last_image: "https://d2h7xmz5gqybh9.cloudfront.net/sample.png", prompt: "x", target_resolution: "720p" });
      console.log(`${s.id}: 2 кадра × $${img.toFixed(4)} + видео $${vid.toFixed(3)}`);
      total += 2 * img + vid;
    }
    console.log(`Итого без переделок: $${total.toFixed(3)}`);
    if (CHECK) console.log(`Проверка кадров бесплатна; каждая переделка кадра — ещё один кадр, не больше ${FRAME_TRIES - 1} на кадр. Лимит --confirm-usd действует на всё.`);
    return;
  }
  for (const s of SHOTS) {
    console.log(`== ${s.id}`);
    try {
      await fs.access(path.join(OUT, `${s.id}.mp4`));
      console.log(`  готово раньше: ${s.id}.mp4`);
      continue; // never redraw frames for a clip that is already paid
    } catch {}
    const sd = path.join(DIR!, s.id);
    const firstBlock = await upload(path.join(sd, "first.png"));
    const lastBlock = await upload(path.join(sd, "last.png"));
    const layout: BlockoutLayout = JSON.parse(await fs.readFile(path.join(sd, "layout.json"), "utf8"));
    // A hero the blockout turns away from the camera gets the same view from
    // his or her turnaround sheet instead of the front portrait.
    const refsAt = async (which: "first" | "last") => {
      const paths = await turnedRefs(s.refs, layout, which);
      for (const [i, p] of paths.entries()) if (p !== path.join(ROOT, s.refs[i])) console.log(`  ${which}: ${path.basename(s.refs[i])} → ${path.relative(ROOT, p)}`);
      return Promise.all(paths.map((p) => upload(p)));
    };
    const refUrls = await refsAt("first");
    const firstLook = await checkedLook(s, "first", layout, (hint) => ({
      prompt: framePrompt(s, layout as PromptLayout, hint),
      images: [firstBlock, ...refUrls],
      aspect_ratio: "9:16", output_format: "png", resolution: "1k",
    }));
    if (!firstLook) {
      console.log(`  Стоп плана: первый кадр не совпал с болванкой за ${FRAME_TRIES} попытки, клип не оплачен.`);
      continue;
    }
    const firstUrl = await upload(firstLook.file);
    // last frame = edit of the finished first frame: only the people move
    const lastRefUrls = await refsAt("last");
    const portraits = lastRefUrls.slice(0, -1);
    const lastLook = await checkedLook(
      s, "last", layout,
      (hint) => ({
        prompt: lastFrameEditPrompt({ layout: layout as PromptLayout, portraits: portraits.length, cast: castFor(s, 3), fixHint: hint }),
        images: [firstUrl, lastBlock, ...portraits, lastRefUrls[lastRefUrls.length - 1]],
        aspect_ratio: "9:16", output_format: "png", resolution: "1k",
      }),
      async (file, people) => {
        const v = await checkBackground(firstLook.file, file, firstLook.people, people, layout as PromptLayout);
        console.log(`  фон: изменённых участков ${v.changedCells}, камера в кадрах ×${v.found.scale.toFixed(2)} сдвиг ${(v.found.dx * 100).toFixed(0)}%/${(v.found.dy * 100).toFixed(0)}%`);
        return v;
      },
    );
    if (!lastLook) {
      console.log(`  Стоп плана: последний кадр не прошёл проверки за ${FRAME_TRIES} попытки, клип не оплачен.`);
      continue;
    }
    const lastUrl = await upload(lastLook.file);
    const layoutUrl = await upload(path.join(sd, "layout.mp4"));
    await paid(`${s.id}:video`, VIDEO_MODEL, {
      video: layoutUrl, image: firstUrl, last_image: lastUrl, prompt: s.motion, target_resolution: "720p",
    }, path.join(OUT, `${s.id}.mp4`));
    console.log(`  готово: ${s.id}.mp4`);
  }
  console.log(`Потрачено по журналу: $${spent(await readLedger()).toFixed(3)} из $${CAP}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
