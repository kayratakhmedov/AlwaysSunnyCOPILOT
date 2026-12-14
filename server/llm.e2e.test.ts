import "./legacyStudioMode.js";
/**
 * End-to-end check of the Claude integration through the official SDK
 * (streaming, headers, betas, images, web search, errors) against a local
 * mock of the Messages API. No key and no money involved.
 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { startMockClaude, type MockClaude } from "./mockClaudeApi";

const FAKE_KEY = "sk-ant-mock-0000000000000000";
let mock: MockClaude;

before(async () => {
  mock = await startMockClaude();
  // Nothing may leave the machine: the client is pinned to the mock.
  process.env.CLAUDE_API_BASE_URL = mock.url;
  delete process.env.ANTHROPIC_API_KEY;
  process.env.STUDIO_ANTHROPIC_API_KEY = FAKE_KEY;
});

after(async () => {
  await mock.close();
});

const lastBody = () => mock.requests[mock.requests.length - 1].body;

test("probe goes through the SDK stream with the studio key on Haiku 5.5, effort high, no thinking switch", async () => {
  const { runThinking, thinkingKeySource } = await import("./llm");
  assert.equal(thinkingKeySource(), "STUDIO_ANTHROPIC_API_KEY");
  const res = await runThinking({ role: "probe", system: "Отвечай одним словом.", prompt: "Столица?", effort: "low", maxTokens: 400 });
  assert.equal(res.text, "Ташкент");
  assert.equal(res.model, "claude-haiku-5-5");
  const req = mock.requests[mock.requests.length - 1];
  assert.match(req.path, /^\/v1\/messages/);
  const auth = String(req.headers["x-api-key"] ?? req.headers.authorization ?? "");
  assert.ok(auth.includes(FAKE_KEY), "studio key is sent");
  assert.doesNotMatch(String(req.headers["anthropic-beta"] ?? ""), /server-side-fallback/, "Haiku 5.5 has no server-side fallback");
  assert.equal(req.body.stream, true);
  assert.equal(req.body.fallbacks, undefined);
  assert.equal(req.body.thinking, undefined);
  assert.equal(req.body.temperature, undefined);
  assert.deepEqual(req.body.output_config, { effort: "high" }, "owner's choice: high effort for every role");
  assert.ok(res.usage.usd > 0);
});

test("keyframe QA sends scaled JPEG images with captions and returns a priced report", async () => {
  const { inspectKeyframe } = await import("./geminiPipeline");
  const keyframe = "style/courtyard.png";
  const report = await inspectKeyframe({
    keyframePath: keyframe,
    referencePaths: [{ path: "cast/references/P03.png", characterId: "P03" }],
    scene: {
      index: 0,
      characterId: "P03",
      visibleIds: ["P03"],
      action: "держит пиалу",
      shotPlan: { observableAction: "holds a piala", motionBeats: ["0-2s: lifts"], propStartState: "empty", propEndState: "full", handsAndProps: "piala in both hands" },
    } as never,
    which: "start",
  });
  assert.ok(report);
  assert.equal(report!.passed, true);
  assert.ok((report!.costUsd ?? 0) > 0);
  const content = lastBody().messages[0].content as Array<Record<string, any>>;
  const images = content.filter((b) => b.type === "image");
  assert.equal(images.length, 2);
  assert.equal(images[0].source.media_type, "image/jpeg");
  const sentBytes = Buffer.from(images[0].source.data, "base64").length;
  assert.ok(sentBytes < fs.statSync(keyframe).size, "keyframe is scaled down before sending");
  assert.equal(content[0].type, "text");
  assert.equal(content[content.length - 1].type, "text", "instructions come after the images");
  assert.equal(lastBody().output_config.format.type, "json_schema");
  assert.equal(lastBody().output_config.effort, "high");
  const text = content.map((b) => (b.type === "text" ? b.text : "")).join(" ");
  assert.match(text, /Шкала строгости/);
  assert.match(text, /Пар, дым, жидкость, отражения и свет — не след инструмента/);
});

test("keyframe QA compares sizes with the master frame; a scene partner outside the shot's list is an extra person, even at the edge", async () => {
  const { inspectKeyframe } = await import("./geminiPipeline");
  const report = await inspectKeyframe({
    keyframePath: "style/family.png",
    referencePaths: [{ path: "cast/references/P07.png", characterId: "P07" }],
    scene: {
      index: 1,
      characterId: "P07",
      visibleIds: ["P07"],
      action: "ставит чайник",
      shotPlan: { observableAction: "sets the teapot down", motionBeats: ["0-2s: holds it"], propStartState: "in hands", propEndState: "on table", handsAndProps: "teapot", propsInFrame: ["white teapot", "piala"] },
    } as never,
    which: "start",
    sceneCastIds: ["P08", "P07"],
    masterFramePath: "style/family.png",
  });
  assert.equal(report!.passed, true);
  assert.equal(report!.scaleOk, true);
  const content = lastBody().messages[0].content as Array<Record<string, any>>;
  assert.equal(content.filter((b) => b.type === "image").length, 3, "frame + master + portrait");
  const text = content.map((b) => (b.type === "text" ? b.text : "")).join(" ");
  assert.match(text, /Мастер-кадр сцены \(места и размеры\)/);
  // The clip check rejected every take with a partly visible partner («an
  // extra old man on the bench»): the frame check now says the same, early.
  assert.match(text, /Больше никого: другие герои этой сцены \(P08 \(Рустам\)\) в этом ракурсе быть не должны — даже частично у края кадра/);
  assert.ok(lastBody().output_config.format.schema.required.includes("scaleOk"));
  assert.ok(lastBody().output_config.format.schema.required.includes("propsOk"));
  assert.match(text, /propsOk — дисциплина реквизита\. Свободные предметы этого кадра — только: white teapot; piala/);
  assert.equal(report!.propsOk, true);
});

test("fact desk: Claude Haiku by default; with FACTCHECK_PROVIDER=auto Google first and Claude only when Google is unavailable", async () => {
  const { factCheckTopic, setGoogleFactSearchForTests } = await import("./geminiPipeline");
  process.env.GEMINI_API_KEY = "proxy-injected";
  let googleCalls = 0;
  try {
    // Default: straight to Claude Haiku with web search, Google is not tried.
    setGoogleFactSearchForTests(async () => {
      googleCalls++;
      throw new Error("429 You exceeded your current quota");
    });
    const start = mock.requests.length;
    const d = await factCheckTopic("Равные права", "", "Забота — общее дело");
    assert.equal(googleCalls, 0, "Google is not tried by default");
    assert.equal(mock.requests.length, start + 1);
    assert.equal(lastBody().model, "claude-haiku-5-5");
    assert.equal(d.model, "claude-haiku-5-5");
    // The fact desk stays on Haiku when every other role moves to Sonnet.
    process.env.CLAUDE_THINKING_MODEL = "claude-sonnet-5-5";
    try {
      const { modelForRole } = await import("./llm");
      assert.equal(modelForRole("factcheck").id, "claude-haiku-5-5");
    } finally {
      delete process.env.CLAUDE_THINKING_MODEL;
    }

    process.env.FACTCHECK_PROVIDER = "auto";
    // Google answers with a grounded line: no Claude call at all.
    setGoogleFactSearchForTests(async () => ({
      model: "gemini-3.5-flash",
      text: "ФАКТ: закон подписан 2 сентября 2019 года.\nФАКТ: льготу получили все отцы.",
      grounding: {
        webSearchQueries: ["закон 2019"],
        groundingChunks: [{ web: { uri: "https://vertexaisearch.cloud.google.com/r/1", title: "lex.uz" } }],
        groundingSupports: [{ segment: { text: "закон подписан 2 сентября 2019 года." }, groundingChunkIndices: [0] }],
      },
    }));
    const before = mock.requests.length;
    const g = await factCheckTopic("Равные права", "", "Забота — общее дело");
    assert.equal(mock.requests.length, before, "Claude is not called");
    assert.equal(g.model, "gemini-3.5-flash + Google Search");
    assert.equal(g.usage.usd, 0);
    assert.deepEqual(g.facts, ["ФАКТ: закон подписан 2 сентября 2019 года.", "НЕ ПРОВЕРЕНО: льготу получили все отцы."]);
    assert.equal(g.sources[0].title, "lex.uz");

    // Google has no grounded allowance (429): Claude's web search takes over.
    setGoogleFactSearchForTests(async () => {
      throw new Error("429 You exceeded your current quota");
    });
    const c = await factCheckTopic("Равные права", "", "Забота — общее дело");
    assert.equal(mock.requests.length, before + 1);
    assert.ok((lastBody().tools ?? []).some((t: any) => String(t.type).startsWith("web_search")));
    assert.equal(c.model, "claude-haiku-5-5");

    // Google unavailable and the Anthropic balance is empty: one attempt, and
    // the order stops with the reason. It used to go on without facts and keep
    // that stand-in as the facts: a topical episode came out with none in it.
    mock.queue.push({ status: 402, body: { type: "error", error: { type: "billing_error", message: "Your credit balance is too low." } } });
    const n = mock.requests.length;
    await assert.rejects(factCheckTopic("Равные права", "", "Забота — общее дело"), (e: unknown) => (e as { kind?: string }).kind === "billing");
    assert.equal(mock.requests.length, n + 1, "exactly one attempt");

    // FACTCHECK_PROVIDER=google: the paid search is never called.
    process.env.FACTCHECK_PROVIDER = "google";
    setGoogleFactSearchForTests(async () => {
      throw new Error("429 You exceeded your current quota");
    });
    const m = mock.requests.length;
    const free = await factCheckTopic("Равные права", "", "Забота — общее дело");
    assert.equal(mock.requests.length, m, "no Claude call");
    assert.match(free.facts[0], /^НЕ ПРОВЕРЕНО: поиск Google недоступен, платный поиск отключён/);
  } finally {
    setGoogleFactSearchForTests(undefined);
    delete process.env.GEMINI_API_KEY;
    delete process.env.FACTCHECK_PROVIDER;
  }
});

test("fact desk: only cited pages count as sources", async () => {
  const { factCheckTopic } = await import("./geminiPipeline");
  const res = await factCheckTopic("Роспись пиалы", "", "Ошибку не прячут");
  assert.ok(res.facts.some((f) => /^ФАКТ: мок-факт/.test(f)), res.facts.join(" | "));
  assert.ok(res.facts.some((f) => /^НАБЛЮДЕНИЕ/.test(f)));
  assert.ok(res.sources.some((s) => s.uri === "https://lex.uz/mock"));
  assert.ok(!res.sources.some((s) => s.uri === "https://kun.uz/mock"), "uncited search hits are not sources");
  assert.equal(res.usage.webSearches, 1);
  const tools = lastBody().tools as Array<Record<string, unknown>>;
  assert.equal(tools[0].type, "web_search_20250305");
  assert.equal(lastBody().output_config.format, undefined);
});

test("writers' room: concept, script and critic share one cached studio bible", async () => {
  const { generateScriptAndCast } = await import("./writersRoom");
  const from = mock.requests.length;
  const res = await generateScriptAndCast({
    topic: "Роспись пиалы",
    theses: "",
    coreMessage: "Ошибку не прячут",
    facts: ["НАБЛЮДЕНИЕ: x"],
    durationMode: "pilot",
    audience: "youth",
    editorialMode: "auto",
  });
  assert.equal(res.scenes.length, 3);
  assert.equal(res.scenes[0].characterId, "P03");
  assert.equal(res.scriptCritique?.verdict, "approve");
  assert.equal(res.scriptModel, "claude-sonnet-5-5", "the writer is pinned to Sonnet (owner, 2026-12-14)");
  const calls = mock.requests.slice(from);
  assert.equal(calls.length, 3);
  const bibles = calls.map((c) => JSON.stringify(c.body.system[0]));
  assert.ok(bibles.every((b) => b === bibles[0]), "the bible block is byte-identical");
  assert.deepEqual(calls[0].body.system[0].cache_control, { type: "ephemeral" });
  assert.ok(calls.every((c) => c.body.output_config.effort === "high"));
  assert.ok(res.usage.cacheReadTokens > 0 && res.usage.cacheWriteTokens > 0);
});

test("writer and critic work together: a feasibility problem sends the script back; at most three critic rounds", async () => {
  const { generateScriptAndCast } = await import("./writersRoom");
  const from = mock.requests.length;
  // concepts and script answer as usual; the first critique finds a problem the model cannot film.
  mock.queue.push({ json: {} }, { json: {} });
  mock.queue.push({
    json: {
      verdict: "approve",
      shotIssues: [{ shot: 2, axis: "feasibility", problem: "она откусывает лепёшку — замени на «протягивает лепёшку соседу»" }],
      mustFix: [],
    },
  });
  const res = await generateScriptAndCast({
    topic: "Роспись пиалы",
    theses: "",
    coreMessage: "Ошибку не прячут",
    facts: ["НАБЛЮДЕНИЕ: x"],
    durationMode: "pilot",
    audience: "youth",
    editorialMode: "auto",
    clipRange: [5, 15],
    extrasNamespace: "sun_test_e2e",
  });
  const calls = mock.requests.slice(from);
  const prompts = calls.map((c) => JSON.stringify(c.body.messages));
  // The mock cannot fix its 12-second format, so all three rounds run, then the owner sees what is left.
  assert.equal(calls.length, 7, "concepts, script, then critique + revision twice, then the last critique");
  assert.match(prompts[3], /ЗАМЕЧАНИЯ КРИТИКА[^]*Кадр 2 \(исполнимость\): она откусывает лепёшку/);
  assert.equal(res.scriptCritique?.rounds, 3);
  assert.equal(res.converged, false);
  assert.equal(res.scriptCritique?.revised, true);
  // The mock writes 3 shots of 4 s (12 s): the long-shot pilot needs 14–22 s,
  // so the remaining format problem is shown to the owner, not hidden.
  assert.equal(res.scriptCritique?.verdict, "revise");
  assert.ok(res.scriptCritique?.mustFix.some((m) => /Формат: суммарная длительность 12 с, нужно 14–22 с/.test(m)), JSON.stringify(res.scriptCritique?.mustFix));
  assert.ok(!res.scriptCritique?.mustFix.some((m) => /откусывает/.test(m)), "the applied note is not repeated");
  assert.ok(calls[2].body.output_config.format.schema.properties.scores.required.includes("feasibility"));
  assert.ok(calls[1].body.output_config.format.schema.required.includes("sceneMaps"));
  assert.match(String(calls[0].body.system[0].text), /ЧТО ВИДЕОМОДЕЛЬ ДЕЛАЕТ НАДЁЖНО/);
  assert.match(prompts[1], /2–3 кадра, итого 15–20 с/, "long-shot pilot format");
  assert.equal(res.sceneMaps.length, 1);
  // The mock fills every schema field, so it "invents" one extra: it gets an episode id.
  assert.ok(res.extras.every((e) => /_[A-Z0-9]{1,6}$/.test(e.id) && e.appearanceEn), JSON.stringify(res.extras));
});

test("pitches: the writers propose, the critic scores, the weak one is rewritten once, the best three are shown", async () => {
  const { generatePitches } = await import("./writersRoom");
  const brief = {
    topic: "Отцовство",
    theses: "Длинная статья владельца о декретном отпуске для отцов...",
    coreMessage: "Забота — общее дело",
    facts: ["НАБЛЮДЕНИЕ: x"],
    durationMode: "standard" as const,
    audience: "youth" as const,
    editorialMode: "emotional" as const,
    clipRange: [5, 15] as [number, number],
  };
  const from = mock.requests.length;
  // 1st call: 3 pitches (mock). 2nd: the critic finds pitch #1 weak. 3rd: the writer rewrites it. 4th: scored again.
  mock.queue.push({ json: {} });
  mock.queue.push({
    json: {
      reviews: [
        { index: 0, scores: { story: 5, emotion: 5, freshness: 4, message: 4, feasibility: 4, format: 5, culture: 5 }, strengthsRu: "живой спор", risksRu: "", mustFix: [] },
        { index: 1, scores: { story: 2, emotion: 3, freshness: 2, message: 3, feasibility: 4, format: 2, culture: 4 }, strengthsRu: "", risksRu: "одна сценка, а не выпуск", mustFix: ["добавь поворот и развязку"] },
        { index: 2, scores: { story: 4, emotion: 4, freshness: 4, message: 4, feasibility: 4, format: 4, culture: 4 }, strengthsRu: "тепло", risksRu: "", mustFix: [] },
      ],
    },
  });
  const res = await generatePitches(brief, { ownerNote: "больше юмора", previousTitles: ["Первая пиала"] });
  const calls = mock.requests.slice(from);
  assert.equal(calls.length, 4, "pitches, review, rewrite of the weak one, review of the rewrite");
  const prompts = calls.map((c) => JSON.stringify(c.body.messages));
  assert.match(prompts[0], /ПОЖЕЛАНИЕ ВЛАДЕЛЬЦА К НОВЫМ СЮЖЕТАМ: больше юмора/);
  assert.match(prompts[0], /уже видел и не выбрал — не повторяй их и их ходы: Первая пиала/);
  assert.match(prompts[0], /полноценный выпуск этого формата/);
  assert.match(prompts[0], /Длинная статья владельца/);
  assert.match(prompts[2], /ПЕРЕПИШИ ТОЛЬКО ЭТИ 1 СЮЖЕТА[^]*добавь поворот и развязку[^]*одна сценка, а не выпуск/);
  assert.equal(res.pitches.length, 3);
  assert.ok(res.pitches.every((p) => p.review), "every shown pitch carries the critic's verdict");
  assert.ok(res.pitches.some((p) => p.review?.revised), "the weak one was rewritten");
  assert.ok(res.pitches.every((p) => p.synopsisRu && p.beatsRu.length > 0));
  assert.ok(res.usage.usd > 0);
});

test("the chosen story is scripted with the owner's note; a converged script needs no owner", async () => {
  const { generateScriptAndCast } = await import("./writersRoom");
  const { scriptGate } = await import("./orderStore");
  const pitch = {
    titleRu: "Чей сегодня ужин",
    logline: "Отец хочет приготовить ужин, но ...",
    synopsisRu: "Рустам впервые готовит плов для семьи...",
    beatsRu: ["Рустам надевает фартук", "Муборак удивлена"],
    heroesRu: "Рустам, Муборак",
    placesRu: "кухня",
    feelingRu: "тепло",
    whyFreshRu: "смешно",
    heroId: "P08",
    want: "", obstacle: "", choice: "", visibleTurn: "", howViewerGetsMessage: "", whyNotPreachy: "", locationIdea: "kitchen",
  };
  const from = mock.requests.length;
  const res = await generateScriptAndCast(
    { topic: "t", theses: "", facts: [], durationMode: "pilot", audience: "youth", editorialMode: "auto" },
    { pitch, ownerNote: "пусть Рустам будет в тюбетейке" }
  );
  const calls = mock.requests.slice(from);
  assert.equal(calls[0].body.output_config.format.schema.required.includes("sceneMaps"), true, "no concept call: the first call is the script");
  assert.match(JSON.stringify(calls[0].body.messages), /ПОЖЕЛАНИЕ ВЛАДЕЛЬЦА К ВЫБРАННОМУ СЮЖЕТУ \(обязательно учти\): пусть Рустам будет в тюбетейке/);
  assert.match(JSON.stringify(calls[0].body.messages), /ПЕРЕСКАЗ ВЫБРАННОГО СЮЖЕТА[^]*Рустам впервые готовит плов/);
  assert.equal(res.storyConcepts[0].logline, pitch.logline);
  assert.equal(typeof res.converged, "boolean");
  assert.equal(scriptGate({ pitchFirst: true, scriptConverged: true }), "auto");
  assert.equal(scriptGate({ pitchFirst: true, scriptConverged: false }), "owner_unconverged");
  assert.equal(scriptGate({ pitchFirst: false, scriptConverged: false }), "owner_unconverged", "an unconverged script never goes to paid frames by itself");
  assert.equal(scriptGate({ pitchFirst: true, scriptConverged: true, approveScriptBeforeVisuals: true }), "owner_requested");
  assert.equal(scriptGate({ scriptApproved: true, scriptConverged: false, pitchFirst: true }), "approved");
});

test("clip check sends timed frames and returns a priced report", async () => {
  const { inspectClip } = await import("./geminiPipeline");
  const frames = ["style/courtyard.png", "style/bazaar.png", "style/courtyard.png"].map((p, k) => ({ path: p, atSec: k * 2.5 }));
  const report = await inspectClip({
    frames,
    scene: {
      index: 0,
      characterId: "P03",
      visibleIds: ["P03"],
      action: "рисует лепесток",
      shotPlan: { observableAction: "paints a leaf", motionBeats: ["0-2s: a"], propStartState: "smudge", propEndState: "leaf", expressionStart: "brows knitted", expressionEnd: "slight smile", toolContact: "brush tip at the leaf tip" },
    } as never,
  });
  assert.ok(report);
  assert.equal(report!.passed, true);
  assert.equal(report!.framesChecked, 3);
  assert.ok((report!.costUsd ?? 0) > 0);
  const content = lastBody().messages[0].content as Array<Record<string, any>>;
  assert.equal(content.filter((b) => b.type === "image").length, 3);
  assert.ok(content.some((b) => b.type === "text" && /t = 2\.50 с/.test(b.text)));
  assert.ok(content.some((b) => b.type === "text" && /Кадры взяты примерно через 2\.50 с/.test(b.text)));
  const schema = lastBody().output_config.format.schema;
  assert.deepEqual(schema.required, ["passed", "expressionSmooth", "noTeleport", "causalityOk", "extraPeople", "notes", "fixEn"]);
  assert.ok(content.some((b) => b.type === "text" && /fixEn: если passed = false — указание для видеомодели по-английски/.test(b.text)));
});

test("audit sees the frames and passes only with frames", async () => {
  const { auditEpisode } = await import("./geminiPipeline");
  const order = {
    coreMessage: "Ошибку не прячут",
    topic: "t",
    verifiedFacts: [],
    scenes: [{ index: 0, characterId: "P03", characterNameRu: "x", speechType: "on_screen", action: "a", speakerRuId: "P03", speakerUzId: "P03", ruNarration: "", uzNarration: "" }],
  } as never;
  const res = await auditEpisode(order, 12, 12, 500_000, 500_000, "1080×1920", ["style/bazaar.png", "missing.jpg"]);
  assert.equal(res.report.framesChecked, 1);
  assert.equal(res.report.passed, true);
  assert.ok((res.usage?.usd ?? 0) > 0);
  const content = lastBody().messages[0].content as Array<Record<string, any>>;
  assert.equal(content.filter((b) => b.type === "image").length, 1);
});

test("master frame check: portraits of the whole scene cast go along, a giant fails the frame", async () => {
  const { inspectMasterFrame } = await import("./geminiPipeline");
  const map = {
    roomLayout: "low table in the middle",
    placements: [
      { characterId: "P08", position: "sits at the head of the table, left" },
      { characterId: "P07", position: "stands by the kitchen door, right" },
    ],
    keyProps: ["teapot on the table"],
  };
  const ok = await inspectMasterFrame({ framePath: "style/family.png", map, castIds: ["P08", "P07"] });
  assert.ok(ok);
  assert.equal(ok!.passed, true);
  assert.ok((ok!.costUsd ?? 0) > 0);
  const content = lastBody().messages[0].content as Array<Record<string, any>>;
  assert.equal(content.filter((b) => b.type === "image").length, 3, "master + two portraits");
  const text = content.map((b) => (b.type === "text" ? b.text : "")).join(" ");
  assert.match(text, /P08: sits at the head of the table, left/);
  assert.match(text, /Эталон P07/);
  assert.deepEqual(lastBody().output_config.format.schema.required, [
    "passed", "allPresent", "identityOk", "positionsOk", "scaleOk", "extraPeople", "notes", "fixEn",
  ]);

  // The model says "passed" but marks the scale wrong: the frame still fails.
  mock.queue.push({ json: { passed: true, scaleOk: false, notes: "Муборак на переднем плане вдвое больше Рустама" } });
  const giant = await inspectMasterFrame({ framePath: "style/family.png", map, castIds: ["P08", "P07"] });
  assert.equal(giant!.passed, false);
  assert.equal(giant!.scaleOk, false);
  assert.match(giant!.notes, /вдвое больше/);
});

test("musician: Claude writes the brief from the real timing; it comes back safe for background use", async () => {
  const { composeMusicBrief } = await import("./musicDirector");
  mock.queue.push({ json: { tags: "uzbek folk, gijjak, tender, rising hope", prompt: "Soft gijjak over a doira pulse, opening up at 30 s.", tempoBpm: 76, moodRu: "Нежность, к концу — надежда." } });
  const brief = await composeMusicBrief({
    title: "Первая пиала",
    coreMessage: "Забота — общее дело",
    scenes: [
      { index: 0, characterId: "P07", speakerRuId: "P07", ruNarration: "Садись с нами.", action: "ставит пиалу", targetSeconds: 6 },
      { index: 1, characterId: "P08", speakerRuId: "P08", ruNarration: "", action: "встаёт", targetSeconds: 5 },
    ] as never,
    sceneDurations: [6, 5],
  });
  assert.equal(brief.author, "claude-haiku-5-5");
  assert.ok((brief.costUsd ?? 0) > 0);
  assert.match(brief.tags, /^instrumental, no vocals/);
  assert.match(brief.tags, /gijjak/);
  assert.match(brief.tags, /76 bpm$/);
  assert.match(brief.prompt, /^Soft gijjak.*Instrumental only/);
  const text = JSON.stringify(lastBody().messages);
  assert.match(text, /0\.0–6\.0 с: ставит пиалу; Муборак: «Садись с нами\.»/);
  assert.match(text, /dutar, doira, nay flute/);
  assert.equal(lastBody().output_config.effort, "high");
});

test("billing, auth and refusal stop with clear messages that never contain the key", async () => {
  const { runThinking, ThinkingUnavailableError } = await import("./llm");
  const cases: Array<[MockClaude["queue"][number], string]> = [
    [{ status: 402, body: { type: "error", error: { type: "billing_error", message: "Your credit balance is too low." } } }, "billing"],
    [{ status: 401, body: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } } }, "auth"],
    [{ stopReason: "refusal" }, "refusal"],
  ];
  for (const [forced, kind] of cases) {
    mock.queue.push(forced);
    await assert.rejects(runThinking({ role: "script", system: "S", prompt: "P" }), (err: unknown) => {
      assert.ok(err instanceof ThinkingUnavailableError, String(err));
      assert.equal((err as InstanceType<typeof ThinkingUnavailableError>).kind, kind);
      assert.ok(!(err as Error).message.includes(FAKE_KEY));
      return true;
    });
  }
});

test("Russian in a paid model's input is translated once by Haiku; English input makes no call", async () => {
  const { englishModelInput } = await import("./promptLanguage");
  const before = mock.requests.length;
  const clean = { prompt: "Rustam stands up.", negative_prompt: "色彩暗淡, text", image: "https://cdn.example.test/a.png", duration: 5 };
  const same = await englishModelInput(clean);
  assert.equal(same.input, clean, "nothing to translate: the same object, Wan's Chinese negative list included");
  assert.equal(mock.requests.length, before, "no Claude call");

  mock.responders.push((body) =>
    body.output_config?.format?.schema?.properties?.english
      ? { english: ["Zilola is recognisable, no extra people.", "0.74 s → 1.47 s: the plov dish is already lowered."] }
      : undefined
  );
  const input = {
    prompt: "Keep the dress. A previous attempt was rejected, avoid it: Зилола узнаётся, лишних людей нет. 0,74 с → 1,47 с: блюдо с пловом уже опущено. Camera: static.",
    image: "https://cdn.example.test/a.png",
    duration: 5,
  };
  const r = await englishModelInput(input);
  mock.responders.pop();
  assert.equal(
    r.input.prompt,
    "Keep the dress. A previous attempt was rejected, avoid it: Zilola is recognisable, no extra people. 0.74 s → 1.47 s: the plov dish is already lowered. Camera: static."
  );
  assert.equal(r.input.image, input.image);
  assert.equal(r.translated.length, 2);
  const req = lastBody();
  assert.equal(req.model, "claude-haiku-5-5", "the translator stays on Haiku");
  assert.match(JSON.stringify(req.messages), /Зилола → Zilola/, "cast names go in Latin letters");

  // The same fragments again: from the cache, no second call.
  const n = mock.requests.length;
  await englishModelInput(input);
  assert.equal(mock.requests.length, n);
});

test("frame checks return an English redo instruction; a Russian one is dropped", async () => {
  const { inspectKeyframe } = await import("./geminiPipeline");
  const scene = {
    index: 0,
    characterId: "P03",
    visibleIds: ["P03"],
    action: "держит пиалу",
    shotPlan: { observableAction: "holds a piala", motionBeats: ["0-2s: lifts"], propStartState: "empty", propEndState: "full", handsAndProps: "piala in both hands" },
  } as never;
  const refs = [{ path: "cast/references/P03.png", characterId: "P03" }];
  mock.responders.push((body) =>
    body.output_config?.format?.schema?.properties?.propsOk
      ? { passed: false, notes: "Лишний мужчина слева.", fixEn: "Draw only Zilola; remove the man on the left." }
      : undefined
  );
  const qa = await inspectKeyframe({ keyframePath: "style/courtyard.png", referencePaths: refs, scene, which: "start" });
  mock.responders.pop();
  assert.equal(qa?.fixEn, "Draw only Zilola; remove the man on the left.");
  assert.ok(lastBody().output_config.format.schema.required.includes("fixEn"));
  mock.responders.push((body) =>
    body.output_config?.format?.schema?.properties?.propsOk ? { passed: false, notes: "x", fixEn: "Убери мужчину." } : undefined
  );
  const ru = await inspectKeyframe({ keyframePath: "style/courtyard.png", referencePaths: refs, scene, which: "start" });
  mock.responders.pop();
  assert.equal(ru?.fixEn, undefined);
});

test("storyboard check gets every place's map and master; shots name their place", async () => {
  const { inspectStoryboard } = await import("./geminiPipeline");
  const shot = (loc: string, id: string) =>
    ({
      characterId: id,
      visibleIds: [id],
      speakerRuId: id,
      ruNarration: "",
      action: "a",
      shotPlan: { locationId: loc, shotSize: "medium", observableAction: "x", propsInFrame: [] },
      visualAssets: { startFrame: { localPath: "style/courtyard.png" }, endFrame: { localPath: "style/courtyard.png" } },
    }) as never;
  await inspectStoryboard({
    scenes: [shot("home", "P08"), shot("school", "P11")],
    coreMessage: "m",
    places: [
      { locationId: "home", masterFramePath: "style/courtyard.png", map: { locationId: "home", roomLayout: "", placements: [{ characterId: "P08", position: "at the table" }], keyProps: [] } },
      { locationId: "school", masterFramePath: "style/bazaar.png", map: { locationId: "school", roomLayout: "", placements: [{ characterId: "P11", position: "at the gate" }], keyProps: [] } },
    ],
  });
  const text = JSON.stringify(lastBody().messages);
  assert.match(text, /Мастер-кадр места «home»/);
  assert.match(text, /Мастер-кадр места «school»/);
  assert.match(text, /План 2 \(место «school»/);
  assert.match(text, /«home» — Рустам: at the table\. «school» — Малика: at the gate/);
});

test("editing a finished episode keeps the picture and can change an answer", async () => {
  const { applyPartialEdit } = await import("./geminiPipeline");
  const scene = {
    index: 0, characterId: "P08", characterNameRu: "Рустам", characterNameUz: "Rustam", visibleIds: ["P08", "P11"], speakerRuId: "P08", speakerUzId: "P08",
    speechType: "on_screen", settingSheet: "family", sceneTitleRu: "", sceneTitleUz: "", visualDirection: "medium", action: "гладит платье",
    emotionBefore: "", emotionAfter: "", soundEvent: "", ruNarration: "Сорок лет строгаю.", uzNarration: "Qirq yil.", ruSubtitle: "Сорок лет строгаю.", uzSubtitle: "Qirq yil.",
    targetSeconds: 7, shotSeconds: 7, replyCharacterId: "P11", replyRu: "Ну и как?", replyUz: "Xo'sh?",
  };
  mock.responders.push((body) =>
    body.output_config?.format?.schema?.properties?.changedScenes
      ? { summary: "s", changedScenes: [0], titleRu: "T", titleUz: "T", scenes: [{ ...scene, characterId: "P10", action: "танцует", replyRu: "Неплохо!", replyUz: "Yomon emas!" }] }
      : undefined
  );
  const res = await applyPartialEdit({ titleRu: "T", titleUz: "T", topic: "t", verifiedFacts: [], scenes: [scene] } as never, "поменяй ответ дочери");
  mock.responders.pop();
  const prompt = JSON.stringify(lastBody().messages);
  assert.doesNotMatch(prompt, /Листы локаций|settingSheet/);
  assert.match(prompt, /Картинка выпуска готова/);
  assert.match(prompt, /Ну и как\?/, "the editor sees the answer");
  assert.equal(res.scenes[0].characterId, "P08", "the drawn person stays");
  assert.equal(res.scenes[0].action, "гладит платье");
  assert.equal(res.scenes[0].replyRu, "Неплохо!");
  const { diffScenesForPartialEdit } = await import("./editorialRules");
  const diff = diffScenesForPartialEdit([scene as never], res.scenes, "T", "T", "T", "T");
  assert.deepEqual(diff.ruAudioChangedScenes, [0], "a new answer is voiced again");
});
