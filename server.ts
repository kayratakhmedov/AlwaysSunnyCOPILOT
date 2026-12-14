import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer as createViteServer } from "vite";
import {
  STUDIO_BACKDROP_ASSET,
  STUDIO_CAST,
  STUDIO_STYLE_SHEETS,
  getAssetsVerificationStatus,
} from "./server/cast.js";
import { probeGeminiModels } from "./server/geminiPipeline.js";
import { applyProxyKeys, ensureProxyRuntime } from "./server/proxyKeys.js";
import { hasThinkingKey } from "./server/llm.js";
import { duoPairIssues } from "./server/editorialCut.js";
import { spriteHeroIds } from "./server/castPack.js";
import { loadToneGuide, saveToneGuide } from "./server/tone.js";
import {
  getConfiguredHfToken,
  inspectAllStudioSpaces,
  inspectHfAccount,
} from "./server/gradioSpaces.js";
import {
  createOrder,
  deleteOrder,
  enqueuePartialEdit,
  findOrderByIdempotencyKey,
  getOrder,
  getOrderDir,
  getOrderVisualsDir,
  initOrderStore,
  isStudioPaused,
  listOrders,
  approveScript,
  approveStoryboard,
  choosePitch,
  regeneratePitches,
  editScriptLine,
  editHybridScene,
  checkHybridDraft,
  redrawHybridFrames,
  reshootHybridScene,
  redrawKeyframe,
  resumeOrder,
  reviseScript,
  setUzReview,
  setStudioPaused,
} from "./server/orderStore.js";
import type {
  AudienceType,
  DurationMode,
  EditorialMode,
  WanMode,
  VisualProvider,
} from "./server/types.js";

// Cloud session: keys live in the network proxy; stand-ins let the studio see the services.
if (await ensureProxyRuntime()) process.exit(0);
const proxiedKeys = applyProxyKeys();
if (proxiedKeys.length) console.log(`Ключи через прокси сессии: ${proxiedKeys.join(", ")}`);
{
  const { previsEnabled } = await import("./server/previs.js");
  console.log(previsEnabled() ? "Blender: есть, болванки планов строятся" : process.env.STUDIO_PREVIS?.trim().toLowerCase() === "off" ? "Blender: выключен (STUDIO_PREVIS=off)" : "Blender: НЕ УСТАНОВЛЕН — заказы пойдут без болванок (apt-get install blender libegl1 libegl-mesa0 libgl1-mesa-dri)");
}
const execFileAsync = promisify(execFile);
const PORT = 3000;
const SESSION_COOKIE = "sunny_owner_session";

function getAccessCode(): string {
  return process.env.STUDIO_ACCESS_CODE?.trim() ?? "";
}

function getSessionSecret(): string {
  return crypto
    .createHash("sha256")
    .update(getAccessCode() || "sunny-uz-studio-local-secret")
    .digest("hex");
}

function signSessionToken(): string {
  return crypto
    .createHmac("sha256", getSessionSecret())
    .update("owner-authenticated")
    .digest("hex");
}

function tokensEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k) out[k] = decodeURIComponent(rest.join("="));
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const proto = req.headers["x-forwarded-proto"];
  const protoStr = Array.isArray(proto) ? proto[0] : proto;
  return req.secure || protoStr === "https";
}

function isAuthorized(req: Request): boolean {
  const code = getAccessCode();
  if (!code) return true;
  const expectedToken = signSessionToken();

  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) {
    const bearerToken = authHeader.slice(7).trim();
    if (tokensEqual(bearerToken, expectedToken)) return true;
  }

  const queryToken =
    typeof req.query.token === "string" ? req.query.token.trim() : "";
  if (queryToken && tokensEqual(queryToken, expectedToken)) {
    return true;
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE] ?? "";
  return Boolean(cookieToken && tokensEqual(cookieToken, expectedToken));
}

function requireStudioAuth(req: Request, res: Response, next: NextFunction): void {
  if (!isAuthorized(req)) {
    res.status(401).json({ error: "Требуется код доступа владельца студии" });
    return;
  }
  next();
}

async function checkFfmpeg(): Promise<boolean> {
  try {
    await execFileAsync("ffmpeg", ["-version"]);
    return true;
  } catch {
    return false;
  }
}

async function startServer(): Promise<void> {
  await initOrderStore();

  const app = express();
  app.use(express.json({ limit: "1mb" }));

  // Serve official studio artwork directories in both dev & production
  app.use("/cast/packs", express.static(path.resolve(process.cwd(), "cast/packs")));
  app.use(
    "/cast/references",
    express.static(path.resolve(process.cwd(), "cast/references"), {
      maxAge: "7d",
    })
  );
  app.use(
    "/style",
    express.static(path.resolve(process.cwd(), "style"), {
      maxAge: "7d",
    })
  );

  let cachedSpacesHealth: Awaited<ReturnType<typeof inspectAllStudioSpaces>> = [];
  void inspectAllStudioSpaces()
    .then((res) => {
      cachedSpacesHealth = res;
    })
    .catch(() => undefined);

  app.get("/api/health", async (req, res) => {
    const authorized = isAuthorized(req);
    const [ffmpegOk, assetsStatus, hfAccountRaw] = await Promise.all([
      checkFfmpeg(),
      getAssetsVerificationStatus(),
      inspectHfAccount().catch(() => null),
    ]);
    const hfAccount = hfAccountRaw
      ? authorized
        ? hfAccountRaw
        : {
            configured: hfAccountRaw.configured,
            valid: hfAccountRaw.valid,
            isPro: hfAccountRaw.isPro,
            tierLabel: hfAccountRaw.tierLabel,
          }
      : undefined;
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      claudeConfigured: hasThinkingKey(),
      hfTokenConfigured: Boolean(getConfiguredHfToken()),
      hfAccount,
      ffmpegAvailable: ffmpegOk,
      passcodeProtected: Boolean(getAccessCode()),
      authorized,
      studioPaused: isStudioPaused(),
      assetsVerified: assetsStatus.verified,
      assetsSummary: assetsStatus.summary,
      gradioSpaces: cachedSpacesHealth,
    });
  });

  app.get("/api/diagnostics/gemini", requireStudioAuth, async (_req, res) => {
    const results = await probeGeminiModels();
    res.json({ results });
  });

  app.get("/api/diagnostics/hf-account", requireStudioAuth, async (_req, res) => {
    const hfAccount = await inspectHfAccount(true);
    res.json({ hfAccount });
  });

  app.get("/api/diagnostics/spaces", requireStudioAuth, async (_req, res) => {
    const [spaces, hfAccount] = await Promise.all([
      inspectAllStudioSpaces(),
      inspectHfAccount(true),
    ]);
    cachedSpacesHealth = spaces;
    res.json({
      hfTokenConfigured: Boolean(getConfiguredHfToken()),
      hfAccount,
      spaces,
    });
  });

  app.post("/api/auth/unlock", (req, res) => {
    const expected = getAccessCode();
    if (!expected) {
      res.json({ ok: true, authorized: true, token: "" });
      return;
    }
    const provided = typeof req.body?.code === "string" ? req.body.code.trim() : "";
    if (!provided || provided !== expected) {
      res.status(403).json({ error: "Неверный код доступа" });
      return;
    }
    const token = signSessionToken();
    const cookieAttrs = isHttpsRequest(req)
      ? "Path=/; HttpOnly; SameSite=None; Secure; Max-Age=604800"
      : "Path=/; HttpOnly; SameSite=Lax; Max-Age=604800";
    res.setHeader(
      "Set-Cookie",
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${cookieAttrs}`
    );
    res.json({ ok: true, authorized: true, token });
  });

  app.post("/api/auth/lock", (req, res) => {
    const cookieAttrs = isHttpsRequest(req)
      ? "Path=/; HttpOnly; SameSite=None; Secure; Max-Age=0"
      : "Path=/; HttpOnly; SameSite=Lax; Max-Age=0";
    res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; ${cookieAttrs}`);
    res.json({ ok: true });
  });

  app.post("/api/studio/pause", requireStudioAuth, async (req, res) => {
    const paused = Boolean(req.body?.paused);
    const updated = await setStudioPaused(paused);
    res.json({ ok: true, studioPaused: updated });
  });

  app.get("/api/cast", requireStudioAuth, async (_req, res) => {
    const assetsStatus = await getAssetsVerificationStatus();
    res.json({
      cast: STUDIO_CAST,
      styleSheets: STUDIO_STYLE_SHEETS.map(({ id, titleRu, descriptionRu, imageUrl }) => ({
        id,
        titleRu,
        descriptionRu,
        imageUrl,
      })),
      backdropUrl: STUDIO_BACKDROP_ASSET.imageUrl,
      assetsStatus,
      // Heroes drawn as sprites: the order screen offers them as a pinned pair.
      spriteHeroes: spriteHeroIds(),
    });
  });

  app.get("/api/orders", requireStudioAuth, (_req, res) => {
    res.json({ orders: listOrders() });
  });

  app.get("/api/orders/:id", requireStudioAuth, (req, res) => {
    const id = String(req.params.id);
    const order = getOrder(id);
    if (!order) {
      res.status(404).json({ error: "Заказ не найден" });
      return;
    }
    res.json({ order });
  });

  app.post("/api/orders", requireStudioAuth, async (req, res) => {
    const topic = typeof req.body?.topic === "string" ? req.body.topic.trim() : "";
    const theses = typeof req.body?.theses === "string" ? req.body.theses.trim() : "";
    const viewerGoal =
      typeof req.body?.viewerGoal === "string" ? req.body.viewerGoal.trim() : "";
    const coreMessage =
      typeof req.body?.coreMessage === "string"
        ? req.body.coreMessage.trim().slice(0, 600)
        : "";
    const idempotencyKey =
      typeof req.body?.idempotencyKey === "string"
        ? req.body.idempotencyKey.trim()
        : undefined;

    const rawDuration = req.body?.durationMode;
    const durationMode: DurationMode =
      rawDuration === "pilot" ? "pilot" : "standard";

    const rawAudience = req.body?.audience;
    const audience: AudienceType =
      rawAudience === "youth" || rawAudience === "elders" ? rawAudience : "adults";

    const rawMode = req.body?.editorialMode;
    const allowedModes: EditorialMode[] = [
      "auto",
      "educational",
      "emotional",
      "humorous",
      "intriguing",
      "bold",
      "documentary",
    ];
    const editorialMode: EditorialMode = allowedModes.includes(rawMode)
      ? rawMode
      : "auto";

    const rawWanMode = req.body?.wanMode;
    const allowedWanModes: WanMode[] = [
      "auto",
      "wan_fast",
      "wan_first_last",
      "compare",
      "animatic",
    ];
    const wanMode: WanMode = allowedWanModes.includes(rawWanMode)
      ? rawWanMode
      : "auto";

    const videoModel =
      typeof req.body?.videoModel === "string" ? req.body.videoModel.trim() : undefined;
    // The owner chooses a story among pitches; the script is shown only when
    // the writers and the critic did not converge, or when asked explicitly.
    const approveScriptBeforeVisuals = req.body?.approveScriptBeforeVisuals === true;
    const pitchFirst = req.body?.pitchFirst !== false;
    const imageModel =
      typeof req.body?.imageModel === "string" ? req.body.imageModel.trim() : undefined;

    const rawVisualProvider = req.body?.visualProvider;
    // The owner does not choose providers: WaveSpeed when its key is configured
    // on the server, otherwise the free Gradio/ZeroGPU path. API callers may
    // still pass visualProvider explicitly.
    const visualProvider: VisualProvider =
      rawVisualProvider === "wavespeed" || rawVisualProvider === "gradio"
        ? rawVisualProvider
        : process.env.WAVESPEED_API_KEY?.trim()
          ? "wavespeed"
          : "gradio";

    if (topic.length < 4) {
      res.status(400).json({
        error: "Введите тему или хотя бы короткий тезис (минимум 4 символа)",
      });
      return;
    }

    if (idempotencyKey) {
      const existing = findOrderByIdempotencyKey(idempotencyKey);
      if (existing) {
        res.status(200).json({ order: existing });
        return;
      }
    }

    // Illustrated edit: the owner's pair of heroes, e.g. ["MADINA", "P08"]; the writer argues with these two only.
    const rawDuo = req.body?.duoIds;
    const duoIds = Array.isArray(rawDuo) && rawDuo.length === 2 && rawDuo.every((x: unknown) => typeof x === "string")
      ? [String(rawDuo[0]).trim().toUpperCase(), String(rawDuo[1]).trim().toUpperCase()] as [string, string] : undefined;
    const duoProblems = rawDuo === undefined || rawDuo === null ? [] : duoIds ? duoPairIssues(duoIds) : ["Пара героев — массив из двух id."];
    if (duoProblems.length) {
      res.status(400).json({ error: duoProblems.join(" ") });
      return;
    }

    try {
      // Hybrid RU (Wan 2.2 + MAGI-2) is the default since 2026-12-14; the older formats stay by name.
      const productionFormat = req.body?.productionFormat === "illustrated" ? "illustrated"
        : req.body?.productionFormat === "animated" || (req.body?.productionFormat !== "hybrid" && (rawWanMode || videoModel || req.body?.pitchFirst === true))
          ? "animated" : "hybrid";
      const order = await createOrder({
        productionFormat, allowMotionInsert: req.body?.allowMotionInsert === true,
        narrativeMode: req.body?.narrativeMode === "storyteller" || req.body?.narrativeMode === "debate" ? req.body.narrativeMode : "auto",
        lengthMode: req.body?.lengthMode === "deep" ? "deep" : req.body?.lengthMode === "short" ? "short" : undefined,
        duoIds,
        topic,
        theses,
        durationMode,
        audience,
        editorialMode,
        viewerGoal,
        coreMessage,
        wanMode,
        visualProvider,
        videoModel,
        imageModel,
        approveScriptBeforeVisuals,
        pitchFirst,
        idempotencyKey,
      });
      res.status(201).json({ order });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Ошибка создания заказа";
      res.status(409).json({ error: message });
    }
  });

  app.post("/api/orders/:id/resume", requireStudioAuth, async (req, res) => {
    const id = String(req.params.id);
    try {
      const order = await resumeOrder(id);
      res.status(202).json({ order });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Не удалось продолжить заказ";
      res.status(404).json({ error: message });
    }
  });

  app.get("/api/studio/tone", requireStudioAuth, async (_req, res) => {
    res.json(await loadToneGuide());
  });

  app.post("/api/studio/tone", requireStudioAuth, async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text : "";
    res.json(await saveToneGuide(text));
  });

  app.post("/api/orders/:id/approve-script", requireStudioAuth, async (req, res) => {
    try {
      const order = await approveScript(String(req.params.id), { override: req.body?.override === true });
      res.status(202).json({ order });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : "Не удалось утвердить сценарий" });
    }
  });

  app.post("/api/orders/:id/choose-pitch", requireStudioAuth, async (req, res) => {
    const index = Number(req.body?.index);
    const note = typeof req.body?.note === "string" ? req.body.note : undefined;
    if (!Number.isInteger(index) || index < 0) {
      res.status(400).json({ error: "Укажите номер сюжета" });
      return;
    }
    try {
      res.status(202).json({ order: await choosePitch(String(req.params.id), index, note) });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : "Не удалось выбрать сюжет" });
    }
  });

  app.post("/api/orders/:id/regenerate-pitches", requireStudioAuth, async (req, res) => {
    const note = typeof req.body?.note === "string" ? req.body.note : undefined;
    try {
      res.status(202).json({ order: await regeneratePitches(String(req.params.id), note) });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : "Не удалось заказать новые сюжеты" });
    }
  });

  app.post("/api/orders/:id/approve-storyboard", requireStudioAuth, async (req, res) => {
    try {
      const order = await approveStoryboard(String(req.params.id));
      res.status(202).json({ order });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : "Не удалось утвердить раскадровку" });
    }
  });

  app.post("/api/orders/:id/revise-script", requireStudioAuth, async (req, res) => {
    const instruction = typeof req.body?.instruction === "string" ? req.body.instruction : "";
    try {
      const order = await reviseScript(String(req.params.id), instruction.slice(0, 2000));
      res.status(202).json({ order });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : "Не удалось переписать сценарий" });
    }
  });

  app.post("/api/orders/:id/script-line", requireStudioAuth, async (req, res) => {
    const index = Number(req.body?.index);
    if (!Number.isInteger(index) || index < 0) {
      res.status(400).json({ error: "Укажите номер плана" });
      return;
    }
    try {
      const order = await editScriptLine(String(req.params.id), index, {
        ruNarration: typeof req.body?.ruNarration === "string" ? req.body.ruNarration : undefined,
        uzNarration: typeof req.body?.uzNarration === "string" ? req.body.uzNarration : undefined,
      });
      res.status(200).json({ order });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : "Не удалось сохранить реплику" });
    }
  });

  // Hybrid checkpoint 1: the owner edits one scene's RU line and/or frame description.
  // Live check of unsaved edits at checkpoint 1 (free, nothing saved).
  app.post("/api/orders/:id/hybrid-check", requireStudioAuth, async (req, res) => {
    const raw: unknown[] = Array.isArray(req.body?.patches) ? req.body.patches.slice(0, 40) : [];
    const str = (v: unknown) => (typeof v === "string" ? v : undefined);
    const patches = raw.map((p) => {
      const o = (p ?? {}) as Record<string, unknown>;
      return { index: Number(o.index), speechRu: str(o.speechRu), visualPromptEn: str(o.visualPromptEn), motionPromptEn: str(o.motionPromptEn), badgeText: str(o.badgeText) };
    });
    try {
      res.status(200).json(await checkHybridDraft(String(req.params.id), patches));
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : "Не удалось проверить" });
    }
  });

  app.post("/api/orders/:id/hybrid-scene", requireStudioAuth, async (req, res) => {
    const index = Number(req.body?.index);
    if (!Number.isInteger(index) || index < 0) {
      res.status(400).json({ error: "Укажите номер сцены" });
      return;
    }
    try {
      const order = await editHybridScene(String(req.params.id), index, {
        speechRu: typeof req.body?.speechRu === "string" ? req.body.speechRu : undefined,
        visualPromptEn: typeof req.body?.visualPromptEn === "string" ? req.body.visualPromptEn : undefined,
        motionPromptEn: typeof req.body?.motionPromptEn === "string" ? req.body.motionPromptEn : undefined,
        badgeText: typeof req.body?.badgeText === "string" ? req.body.badgeText : undefined,
      });
      res.status(200).json({ order });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : "Не удалось сохранить сцену" });
    }
  });

  // Hybrid checkpoint 2: redraw chosen start frames, each with the owner's note.
  app.post("/api/orders/:id/hybrid-redraw", requireStudioAuth, async (req, res) => {
    const raw = Array.isArray(req.body?.items) ? req.body.items : [];
    const items = raw
      .map((it: { sceneIndex?: unknown; note?: unknown }) => ({ sceneIndex: Number(it?.sceneIndex), note: typeof it?.note === "string" ? it.note : undefined }))
      .filter((it: { sceneIndex: number }) => Number.isInteger(it.sceneIndex) && it.sceneIndex >= 0);
    if (!items.length) {
      res.status(400).json({ error: "Выберите кадры для перерисовки" });
      return;
    }
    try {
      res.status(202).json({ order: await redrawHybridFrames(String(req.params.id), items) });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : "Не удалось перерисовать кадры" });
    }
  });

  // Result screen: «Переснять сцену №X» — one new clip, then only RU.mp4 is rebuilt.
  app.post("/api/orders/:id/reshoot", requireStudioAuth, async (req, res) => {
    const index = Number(req.body?.sceneIndex);
    if (!Number.isInteger(index) || index < 0) {
      res.status(400).json({ error: "Укажите номер сцены" });
      return;
    }
    try {
      res.status(202).json({ order: await reshootHybridScene(String(req.params.id), index) });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : "Не удалось переснять сцену" });
    }
  });

  app.post("/api/orders/:id/redraw-frame", requireStudioAuth, async (req, res) => {
    const id = String(req.params.id);
    const sceneIndex = Number(req.body?.sceneIndex);
    const which = req.body?.which === "end" ? "end" : "start";
    const note = typeof req.body?.note === "string" ? req.body.note : undefined;
    if (!Number.isInteger(sceneIndex) || sceneIndex < 0) {
      res.status(400).json({ error: "Укажите номер плана" });
      return;
    }
    try {
      const order = await redrawKeyframe(id, sceneIndex, which, note);
      res.status(202).json({ order });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Не удалось перерисовать кадр";
      res.status(409).json({ error: message });
    }
  });

  app.post("/api/orders/:id/uz-review", requireStudioAuth, async (req, res) => {
    const id = String(req.params.id);
    const approved = req.body?.approved === true;
    const note = typeof req.body?.note === "string" ? req.body.note : undefined;
    try {
      const order = await setUzReview(id, approved, note);
      res.status(200).json({ order });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Не удалось сохранить проверку";
      res.status(409).json({ error: message });
    }
  });

  app.post("/api/orders/:id/edit", requireStudioAuth, async (req, res) => {
    const id = String(req.params.id);
    const instruction =
      typeof req.body?.instruction === "string" ? req.body.instruction.trim() : "";
    if (instruction.length < 3) {
      res.status(400).json({ error: "Опишите, что именно нужно поправить" });
      return;
    }
    try {
      const order = await enqueuePartialEdit(id, instruction);
      res.status(202).json({ order });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Ошибка правки";
      res.status(400).json({ error: message });
    }
  });

  app.delete("/api/orders/:id", requireStudioAuth, async (req, res) => {
    const id = String(req.params.id);
    const deleted = await deleteOrder(id);
    if (!deleted) {
      res.status(404).json({ error: "Заказ не найден" });
      return;
    }
    res.json({ ok: true });
  });

  app.get("/api/orders/:id/download/:lang", requireStudioAuth, async (req, res) => {
    const id = String(req.params.id);
    const lang =
      req.params.lang === "uz" ? "uz" : req.params.lang === "ru" ? "ru" : null;
    if (!lang) {
      res.status(400).json({ error: "Язык должен быть ru или uz" });
      return;
    }
    const order = getOrder(id);
    if (!order) {
      res.status(404).json({ error: "Заказ не найден" });
      return;
    }
    const mp4Path = path.join(getOrderDir(id), `video-${lang}.mp4`);
    try {
      const stat = await fs.stat(mp4Path);
      const isDownload = req.query.dl === "1";
      const fileName = `sunny-${id}-${lang}.mp4`;
      res.setHeader("Content-Type", "video/mp4");
      res.setHeader("Accept-Ranges", "bytes");
      if (isDownload) {
        res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      }

      const range = req.headers.range;
      if (range) {
        const parts = range.replace(/bytes=/, "").split("-");
        const start = Number.parseInt(parts[0], 10);
        const end = parts[1] ? Number.parseInt(parts[1], 10) : stat.size - 1;
        if (Number.isNaN(start) || start >= stat.size || end >= stat.size) {
          res.status(416).setHeader("Content-Range", `bytes */${stat.size}`).end();
          return;
        }
        res.status(206);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
        res.setHeader("Content-Length", String(end - start + 1));
        fsSync.createReadStream(mp4Path, { start, end }).pipe(res);
        return;
      }

      res.setHeader("Content-Length", String(stat.size));
      fsSync.createReadStream(mp4Path).pipe(res);
    } catch {
      res.status(404).json({ error: "Видеофайл ещё не готов" });
    }
  });

  app.get("/api/orders/:id/subtitles/:lang", requireStudioAuth, async (req, res) => {
    const id = String(req.params.id);
    const lang =
      req.params.lang === "uz" ? "uz" : req.params.lang === "ru" ? "ru" : null;
    if (!lang) {
      res.status(400).json({ error: "Язык должен быть ru или uz" });
      return;
    }
    const srtPath = path.join(getOrderDir(id), `subtitles-${lang}.srt`);
    try {
      const content = await fs.readFile(srtPath, "utf8");
      res.setHeader("Content-Type", "application/x-subrip; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="sunny-${id}-${lang}.srt"`
      );
      res.send(content);
    } catch {
      res.status(404).json({ error: "Субтитры ещё не сформированы" });
    }
  });

  app.get("/api/orders/:id/visuals/:filename", requireStudioAuth, async (req, res) => {
    const id = String(req.params.id);
    const rawName = path.basename(String(req.params.filename));
    if (!/^[a-zA-Z0-9_.-]+\.(png|mp4)$/.test(rawName)) {
      res.status(400).json({ error: "Недопустимое имя файла" });
      return;
    }
    const visualsDir = path.resolve(getOrderVisualsDir(id));
    const targetPath = path.resolve(visualsDir, rawName);
    if (!targetPath.startsWith(visualsDir + path.sep)) {
      res.status(403).json({ error: "Доступ запрещён" });
      return;
    }
    try {
      const stat = await fs.stat(targetPath);
      const isMp4 = rawName.endsWith(".mp4");
      res.setHeader("Content-Type", isMp4 ? "video/mp4" : "image/png");
      res.setHeader("Accept-Ranges", "bytes");
      const range = req.headers.range;
      if (isMp4 && range) {
        const parts = range.replace(/bytes=/, "").split("-");
        const start = Number.parseInt(parts[0], 10);
        const end = parts[1] ? Number.parseInt(parts[1], 10) : stat.size - 1;
        if (Number.isNaN(start) || start >= stat.size || end >= stat.size) {
          res.status(416).setHeader("Content-Range", `bytes */${stat.size}`).end();
          return;
        }
        res.status(206);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
        res.setHeader("Content-Length", String(end - start + 1));
        fsSync.createReadStream(targetPath, { start, end }).pipe(res);
        return;
      }
      res.setHeader("Content-Length", String(stat.size));
      fsSync.createReadStream(targetPath).pipe(res);
    } catch {
      res.status(404).json({ error: "Визуальный файл не найден" });
    }
  });

  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Sunny Studio listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
