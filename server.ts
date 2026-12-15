// Sunny Studio server: one production flow (hybrid, Uzbek Latin by default).
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer as createViteServer } from "vite";
import { applyProxyKeys, ensureProxyRuntime } from "./server/proxyKeys.js";
import { hasThinkingKey } from "./server/llm.js";
import { CAST, CAST_IDS, missingCastFiles } from "./server/castRegistry.js";
import { voiceSlot, ELEVENLABS_ENV } from "./server/elevenLabs.js";
import { studioLanguage } from "./server/hybridScript.js";
import {
  approveScript, approveStoryboard, createOrder, deleteOrder, editScene, getOrder, initOrderStore, isRunning, listOrders, orderDir, orderVisualsDir,
  redrawFrame, reshootScene, reviseScript, scriptCheck, startRun,
} from "./server/orderStore.js";
import type { Language } from "./server/types.js";

// Cloud session: keys live in the network proxy; stand-ins let the studio see the services.
if (await ensureProxyRuntime()) process.exit(0);
const proxiedKeys = applyProxyKeys();
if (proxiedKeys.length) console.log(`Ключи через прокси сессии: ${proxiedKeys.join(", ")}`);

const run = promisify(execFile);
const PORT = 3000;
const SESSION_COOKIE = "sunny_owner_session";

const accessCode = () => process.env.STUDIO_ACCESS_CODE?.trim() ?? "";
const sessionToken = () =>
  crypto.createHmac("sha256", crypto.createHash("sha256").update(accessCode() || "sunny-uz-studio-local-secret").digest("hex")).update("owner-authenticated").digest("hex");

function same(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function cookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k) out[k] = decodeURIComponent(rest.join("="));
  }
  return out;
}

function authorized(req: Request): boolean {
  if (!accessCode()) return true;
  const want = sessionToken();
  const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7).trim() : "";
  const query = typeof req.query.token === "string" ? req.query.token.trim() : "";
  return [bearer, query, cookies(req.headers.cookie)[SESSION_COOKIE] ?? ""].some((t) => t && same(t, want));
}

function auth(req: Request, res: Response, next: NextFunction): void {
  if (!authorized(req)) { res.status(401).json({ error: "Требуется код доступа владельца студии" }); return; }
  next();
}

const fail = (res: Response, err: unknown, code = 400) => res.status(code).json({ error: (err as Error).message });
const idOf = (req: Request) => String(req.params.id);

/** Readiness of the ElevenLabs slots by variable names only (never values). */
function voiceSlots() {
  return CAST_IDS.map((id) => ({ id, nameRu: CAST[id].nameRu, env: CAST[id].voiceEnv, ...voiceSlot(id) }));
}

async function sendFile(req: Request, res: Response, file: string, type: string, downloadName?: string): Promise<void> {
  const stat = await fs.stat(file);
  res.setHeader("Content-Type", type);
  res.setHeader("Accept-Ranges", "bytes");
  if (downloadName) res.setHeader("Content-Disposition", `attachment; filename="${downloadName}"`);
  const range = req.headers.range;
  if (range && type === "video/mp4") {
    const [a, b] = range.replace(/bytes=/, "").split("-");
    const start = Number.parseInt(a, 10);
    const end = b ? Number.parseInt(b, 10) : stat.size - 1;
    if (Number.isNaN(start) || start >= stat.size || end >= stat.size) { res.status(416).setHeader("Content-Range", `bytes */${stat.size}`).end(); return; }
    res.status(206).setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
    res.setHeader("Content-Length", String(end - start + 1));
    fsSync.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.setHeader("Content-Length", String(stat.size));
  fsSync.createReadStream(file).pipe(res);
}

async function startServer(): Promise<void> {
  await initOrderStore();
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use("/assets/cast", express.static(path.resolve(process.cwd(), "assets/cast"), { maxAge: "7d" }));

  app.get("/api/health", async (req, res) => {
    const ffmpeg = await run("ffmpeg", ["-version"]).then(() => true, () => false);
    res.json({
      ok: true, authorized: authorized(req), accessRequired: Boolean(accessCode()), ffmpeg,
      language: studioLanguage(),
      claudeConfigured: hasThinkingKey(),
      wavespeedConfigured: Boolean(process.env.WAVESPEED_API_KEY?.trim()),
      elevenLabs: { env: ELEVENLABS_ENV, keyConfigured: Boolean(process.env.ELEVENLABS_API_KEY?.trim()), slots: voiceSlots() },
      castMissing: missingCastFiles(),
    });
  });

  app.post("/api/auth/unlock", (req, res) => {
    const code = String(req.body?.code ?? "").trim();
    if (!accessCode() || same(code, accessCode())) {
      const token = sessionToken();
      res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: "strict", secure: req.secure || req.headers["x-forwarded-proto"] === "https", maxAge: 30 * 864e5 });
      res.json({ ok: true, token });
      return;
    }
    res.status(401).json({ error: "Неверный код" });
  });
  app.post("/api/auth/lock", (_req, res) => { res.clearCookie(SESSION_COOKIE); res.json({ ok: true }); });

  app.get("/api/cast", auth, (_req, res) => {
    res.json(CAST_IDS.map((id) => ({ ...CAST[id], pictures: Object.fromEntries(Object.entries(CAST[id].emotions).map(([k, f]) => [k, `/assets/cast/${f}`])) })));
  });

  app.get("/api/orders", auth, (_req, res) => res.json(listOrders()));
  app.get("/api/orders/:id", auth, (req, res) => {
    const o = getOrder(idOf(req));
    if (!o) { res.status(404).json({ error: "Заказ не найден" }); return; }
    res.json({ ...o, running: isRunning(o.id), check: o.scenes.length ? scriptCheck(o) : undefined });
  });

  app.post("/api/orders", auth, (req, res) => {
    const topic = String(req.body?.topic ?? "").trim();
    if (topic.length < 3) { fail(res, Error("Нужна тема ролика")); return; }
    const language: Language = req.body?.language === "ru" ? "ru" : req.body?.language === "uz" ? "uz" : studioLanguage();
    const theses = Array.isArray(req.body?.theses) ? req.body.theses.map(String) : String(req.body?.theses ?? "").split("\n");
    const o = createOrder({ topic, theses, coreMessage: String(req.body?.coreMessage ?? ""), language });
    void startRun(o.id);
    res.status(201).json(o);
  });

  const step = (fn: (id: string, req: Request) => unknown, thenRun = true) => async (req: Request, res: Response) => {
    try {
      if (isRunning(idOf(req))) throw Error("Заказ сейчас в работе");
      const o = await fn(idOf(req), req);
      if (thenRun) void startRun(idOf(req));
      res.json(o ?? getOrder(idOf(req)));
    } catch (err) { fail(res, err); }
  };

  app.post("/api/orders/:id/approve-script", auth, step((id, req) => approveScript(id, Boolean(req.body?.override))));
  app.post("/api/orders/:id/approve-storyboard", auth, step((id) => approveStoryboard(id)));
  app.post("/api/orders/:id/revise-script", auth, step((id, req) => reviseScript(id, String(req.body?.instruction ?? "")), false));
  app.post("/api/orders/:id/scene", auth, step((id, req) => editScene(id, Number(req.body?.index), req.body?.patch ?? {}), false));
  app.post("/api/orders/:id/redraw", auth, step((id, req) => redrawFrame(id, Number(req.body?.index), String(req.body?.note ?? ""))));
  app.post("/api/orders/:id/reshoot", auth, step((id, req) => reshootScene(id, Number(req.body?.index))));
  app.post("/api/orders/:id/resume", auth, step(() => undefined));
  app.delete("/api/orders/:id", auth, async (req, res) => res.json({ ok: await deleteOrder(idOf(req)) }));

  app.get("/api/orders/:id/download", auth, async (req, res) => {
    const o = getOrder(idOf(req));
    try {
      if (!o?.output) throw Error();
      await sendFile(req, res, path.join(orderDir(o.id), `video-${o.language}.mp4`), "video/mp4", `sunny-${o.id}-${o.language}.mp4`);
    } catch { res.status(404).json({ error: "Видео ещё не готово" }); }
  });
  app.get("/api/orders/:id/subtitles", auth, async (req, res) => {
    const o = getOrder(idOf(req));
    try {
      if (!o) throw Error();
      await sendFile(req, res, path.join(orderDir(o.id), `subtitles-${o.language}.srt`), "application/x-subrip", `sunny-${o.id}-${o.language}.srt`);
    } catch { res.status(404).json({ error: "Субтитры ещё не готовы" }); }
  });
  app.get("/api/orders/:id/visuals/:file", auth, async (req, res) => {
    const name = path.basename(String(req.params.file));
    if (!/^[a-zA-Z0-9_.-]+\.(png|mp4)$/.test(name)) { res.status(400).json({ error: "Недопустимое имя файла" }); return; }
    try { await sendFile(req, res, path.join(orderVisualsDir(idOf(req)), name), name.endsWith(".mp4") ? "video/mp4" : "image/png"); }
    catch { res.status(404).json({ error: "Файл не найден" }); }
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: "spa" });
    app.use(vite.middlewares);
  } else {
    const dist = path.resolve(process.cwd(), "dist");
    app.use(express.static(dist));
    app.get("/{*path}", (_req, res) => res.sendFile(path.join(dist, "index.html")));
  }
  app.listen(PORT, "0.0.0.0", () => console.log(`Sunny Studio: http://0.0.0.0:${PORT} (язык по умолчанию: ${studioLanguage()})`));
}

void startServer();
