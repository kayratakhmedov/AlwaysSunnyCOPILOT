import test from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import {
  THINKING_MODEL,
  ThinkingUnavailableError,
  js,
  priceUsage,
  runThinking,
  runThinkingJson,
  setThinkingClientForTests,
} from "./llm";

type Params = Record<string, unknown>;

function fakeClient(responses: Array<unknown | ((p: Params) => unknown)>) {
  const calls: Params[] = [];
  let i = 0;
  const next = (p: Params) => {
    calls.push(JSON.parse(JSON.stringify(p)));
    const r = responses[Math.min(i++, responses.length - 1)];
    const value = typeof r === "function" ? (r as (p: Params) => unknown)(p) : r;
    if (value instanceof Error) throw value;
    return value;
  };
  return {
    calls,
    client: {
      beta: {
        messages: {
          create: async (p: Params) => next(p),
          stream: (p: Params) => ({ finalMessage: async () => next(p) }),
        },
      },
    },
  };
}

function message(content: unknown[], extra: Record<string, unknown> = {}) {
  return {
    model: THINKING_MODEL,
    content,
    stop_reason: "end_turn",
    usage: {
      input_tokens: 1000,
      output_tokens: 2000,
      cache_read_input_tokens: 10000,
      cache_creation_input_tokens: 0,
      server_tool_use: { web_search_requests: 0 },
    },
    ...extra,
  };
}

test("schema helper makes every property required and closes objects", () => {
  const schema = js.obj({ a: js.str, b: js.arr(js.obj({ c: js.int })) });
  assert.deepEqual(schema.required, ["a", "b"]);
  assert.equal(schema.additionalProperties, false);
  const inner = (schema.properties as Record<string, { items: Record<string, unknown> }>).b.items;
  assert.equal(inner.additionalProperties, false);
  assert.deepEqual(inner.required, ["c"]);
});

test("Haiku 5.5 call: cached studio context first, JSON schema, default effort low, Haiku prices, no fallback", async () => {
  const fake = fakeClient([
    message([
      { type: "thinking", thinking: "" },
      { type: "text", text: '{"passed":true,' },
      { type: "text", text: '"notes":"ok"}' },
    ]),
  ]);
  setThinkingClientForTests(fake.client);
  try {
    const res = await runThinkingJson<{ passed: boolean; notes: string }>({
      role: "test",
      sharedContext: "BIBLE",
      system: "ROLE",
      prompt: "PROMPT",
      schema: js.obj({ passed: js.bool, notes: js.str }),
      effort: "low",
    });
    assert.deepEqual(res.data, { passed: true, notes: "ok" });
    const p = fake.calls[0];
    assert.equal(p.model, "claude-haiku-5-5");
    assert.equal("thinking" in p, false, "adaptive thinking is the default; never send disabled");
    assert.equal("temperature" in p, false);
    const system = p.system as Array<Record<string, unknown>>;
    assert.equal(system[0].text, "BIBLE");
    assert.deepEqual(system[0].cache_control, { type: "ephemeral" });
    assert.equal(system[1].text, "ROLE");
    assert.equal("cache_control" in system[1], false);
    const oc = p.output_config as Record<string, any>;
    assert.equal(oc.effort, "low", "routine calls run at low effort by default (owner, 2026-12-14), whatever the call asked");
    assert.equal(oc.format.type, "json_schema");
    assert.ok((p.max_tokens as number) >= 32000, "high effort gets room to think");
    assert.equal("betas" in p, false, "Haiku 5.5 has no server-side fallback");
    assert.equal("fallbacks" in p, false);
    // 1000 in x $0.10 + 2000 out x $0.50 + 10000 cache reads x $0.01 (per 1M)
    assert.equal(res.usage.usd, priceUsage({ inputTokens: 1000, outputTokens: 2000, cacheReadTokens: 10000, cacheWriteTokens: 0, webSearches: 0 }));
    assert.equal(res.usage.usd, 0.0012);
  } finally {
    setThinkingClientForTests(null);
  }
});

test("one role can go back to Sonnet 5.5 (with its refusal fallback and prices); a long prompt costs more on Haiku", async () => {
  process.env.CLAUDE_THINKING_MODEL_SCRIPT = "claude-sonnet-5-5";
  process.env.CLAUDE_THINKING_EFFORT_SCRIPT = "xhigh";
  const fake = fakeClient([message([{ type: "text", text: "ok" }]), message([{ type: "text", text: "ok" }], {
    usage: { input_tokens: 120000, output_tokens: 2000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: 0 } },
  })]);
  setThinkingClientForTests(fake.client);
  try {
    const sonnet = await runThinking({ role: "script", system: "S", prompt: "P" });
    assert.equal(fake.calls[0].model, "claude-sonnet-5-5");
    assert.equal((fake.calls[0].output_config as Record<string, unknown>).effort, "xhigh");
    assert.deepEqual(fake.calls[0].betas, ["server-side-fallback-2026-07-01"]);
    // 1000 x $2 + 2000 x $10 + 10000 x $0.10
    assert.equal(sonnet.usage.usd, 0.023);
    const long = await runThinking({ role: "critique", system: "S", prompt: "P" });
    assert.equal(fake.calls[1].model, "claude-haiku-5-5");
    // Prompt above 100K tokens: $0.50 in / $2.50 out.
    assert.equal(long.usage.usd, 0.065);
  } finally {
    delete process.env.CLAUDE_THINKING_MODEL_SCRIPT;
    delete process.env.CLAUDE_THINKING_EFFORT_SCRIPT;
    setThinkingClientForTests(null);
  }
});

test("fact desk: web search citations become sources and a paused turn is resumed", async () => {
  const fake = fakeClient([
    message(
      [
        { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "q" } },
        {
          type: "web_search_tool_result",
          tool_use_id: "s1",
          content: [
            { type: "web_search_result", url: "https://lex.uz/doc", title: "Lex", encrypted_content: "x", page_age: null },
            { type: "web_search_result", url: "https://kun.uz/n", title: "Kun", encrypted_content: "x", page_age: null },
          ],
        },
      ],
      { stop_reason: "pause_turn", usage: { input_tokens: 500, output_tokens: 100, server_tool_use: { web_search_requests: 1 } } }
    ),
    message([
      { type: "text", text: "ФАКТ: правило действует с 2026 года", citations: [{ type: "web_search_result_location", url: "https://lex.uz/doc", title: "Lex", cited_text: "с 2026", encrypted_index: "i" }] },
      { type: "text", text: "\nНАБЛЮДЕНИЕ: во дворе спорят" },
    ]),
  ]);
  setThinkingClientForTests(fake.client);
  try {
    const res = await runThinking({ role: "factcheck", system: "S", prompt: "P", webSearch: { maxUses: 5 } });
    assert.equal(fake.calls.length, 2);
    const resumed = fake.calls[1].messages as Array<{ role: string }>;
    assert.equal(resumed.length, 2);
    assert.equal(resumed[1].role, "assistant");
    assert.deepEqual(res.citedSources.map((s) => s.uri), ["https://lex.uz/doc"]);
    assert.equal(res.searchedSources.length, 2);
    assert.equal(res.usage.webSearches, 1);
    assert.match(res.text, /ФАКТ: правило действует/);
    const tools = fake.calls[0].tools as Array<Record<string, unknown>>;
    assert.equal(tools[0].type, "web_search_20250305");
  } finally {
    setThinkingClientForTests(null);
  }
});

test("a cut-off answer is asked again once with double room; a second cut-off stops with a clear message", async () => {
  const cut = () => message([{ type: "text", text: "{" }], { stop_reason: "max_tokens" });
  const ok = message([{ type: "text", text: "готово" }]);
  let fake = fakeClient([cut(), ok]);
  setThinkingClientForTests(fake.client);
  try {
    const res = await runThinking({ role: "editorial_script", system: "S", prompt: "P" });
    assert.equal(res.text, "готово");
    assert.deepEqual(fake.calls.map((c) => c.max_tokens), [32000, 64000]);
  } finally {
    setThinkingClientForTests(null);
  }
  fake = fakeClient([cut(), cut()]);
  setThinkingClientForTests(fake.client);
  try {
    await assert.rejects(
      runThinking({ role: "editorial_script", system: "S", prompt: "P" }),
      (err: unknown) => err instanceof ThinkingUnavailableError && err.kind === "truncated"
    );
    assert.equal(fake.calls.length, 2, "one retry, not a loop");
  } finally {
    setThinkingClientForTests(null);
  }
});

test("refusal, truncation and billing errors stop with a clear message, no weaker model", async () => {
  for (const [resp, kind] of [
    [message([], { stop_reason: "refusal" }), "refusal"],
  ] as const) {
    const fake = fakeClient([resp]);
    setThinkingClientForTests(fake.client);
    try {
      await assert.rejects(
        runThinking({ role: "script", system: "S", prompt: "P" }),
        (err: unknown) => err instanceof ThinkingUnavailableError && err.kind === kind
      );
      assert.equal(fake.calls.length, 1);
    } finally {
      setThinkingClientForTests(null);
    }
  }

  const billing = new Anthropic.APIError(
    400,
    { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } },
    "Your credit balance is too low to access the Anthropic API.",
    new Headers()
  );
  const fake = fakeClient([billing]);
  setThinkingClientForTests(fake.client);
  try {
    await assert.rejects(
      runThinking({ role: "script", system: "S", prompt: "P" }),
      (err: unknown) => err instanceof ThinkingUnavailableError && err.kind === "billing" && /console\.anthropic\.com/.test(err.message)
    );
  } finally {
    setThinkingClientForTests(null);
  }
});

test("refusal fallback beta is dropped once if the account rejects it (Sonnet role)", async () => {
  const rejected = new Anthropic.BadRequestError(
    400,
    { type: "error", error: { type: "invalid_request_error", message: "fallbacks: unsupported for this organization" } },
    "fallbacks: unsupported for this organization",
    new Headers()
  );
  const fake = fakeClient([rejected, message([{ type: "text", text: "ok" }])]);
  setThinkingClientForTests(fake.client);
  process.env.CLAUDE_THINKING_MODEL_PROBE = "claude-sonnet-5-5";
  try {
    const res = await runThinking({ role: "probe", system: "S", prompt: "P" });
    assert.equal(res.text, "ok");
    assert.equal(fake.calls.length, 2);
    assert.equal("fallbacks" in fake.calls[1], false);
  } finally {
    delete process.env.CLAUDE_THINKING_MODEL_PROBE;
    setThinkingClientForTests(null);
  }
});

test("Claude budget cap: spend is recorded, and no request is sent once the cap is reached", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { claudeSpentUsd } = await import("./llm");
  const saved = { d: process.env.STUDIO_DATA_DIR, b: process.env.STUDIO_CLAUDE_BUDGET_USD };
  process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "claude-cap-"));
  process.env.STUDIO_CLAUDE_BUDGET_USD = "0.017"; // first call fits its worst case (~$0.016), the second does not
  const fake = fakeClient([message([{ type: "text", text: "ok" }])]);
  setThinkingClientForTests(fake.client);
  try {
    await runThinking({ role: "writer", system: "S", prompt: "P" });
    assert.ok(claudeSpentUsd() > 0);
    await assert.rejects(runThinking({ role: "critic", system: "S", prompt: "P" }), (e: unknown) => e instanceof ThinkingUnavailableError && e.kind === "billing");
    assert.equal(fake.calls.length, 1);
  } finally {
    setThinkingClientForTests(null);
    if (saved.d === undefined) delete process.env.STUDIO_DATA_DIR; else process.env.STUDIO_DATA_DIR = saved.d;
    if (saved.b === undefined) delete process.env.STUDIO_CLAUDE_BUDGET_USD; else process.env.STUDIO_CLAUDE_BUDGET_USD = saved.b;
  }
});

test("a schema refused as too large steps down free: plain strings, then the schema in the prompt", async () => {
  const tooLarge = () => new Error('400 {"type":"invalid_request_error","message":"The compiled grammar is too large, which would cause performance issues."}');
  const fake = fakeClient([tooLarge(), tooLarge(), message([{ type: "text", text: '```json\n{"kind":"a"}\n```' }])]);
  setThinkingClientForTests(fake.client);
  const schema = js.obj({ kind: js.oneOf(["a", "b"]) });
  try {
    const res = await runThinkingJson<{ kind: string }>({ role: "script", system: "S", prompt: "P", schema });
    assert.equal(res.data.kind, "a");
    const fmt = (i: number) => (fake.calls[i].output_config as { format?: { schema: Record<string, any> } }).format;
    assert.deepEqual(fmt(0)!.schema.properties.kind.enum, ["a", "b"]);
    assert.equal(fmt(1)!.schema.properties.kind.enum, undefined);
    assert.match(fmt(1)!.schema.properties.kind.description, /a, b/);
    assert.equal(fmt(2), undefined);
    const last = JSON.stringify(fake.calls[2].messages);
    assert.match(last, /строго по этой схеме/);
    // The step is remembered: the next call with this schema goes straight to it.
    const again = fakeClient([message([{ type: "text", text: '{"kind":"b"}' }])]);
    setThinkingClientForTests(again.client);
    await runThinkingJson({ role: "script", system: "S", prompt: "P", schema });
    assert.equal((again.calls[0].output_config as { format?: unknown }).format, undefined);
  } finally {
    setThinkingClientForTests(null);
  }
});

test("Claude budget cap counts the next request's worst case, so one long call cannot cross it", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const saved = { d: process.env.STUDIO_DATA_DIR, b: process.env.STUDIO_CLAUDE_BUDGET_USD };
  process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "claude-cap2-"));
  // Haiku: 32K output × $0.5/M ≈ $0.016 worst case; a $0.01 cap must refuse before sending.
  process.env.STUDIO_CLAUDE_BUDGET_USD = "0.01";
  const fake = fakeClient([message([{ type: "text", text: "ok" }])]);
  setThinkingClientForTests(fake.client);
  try {
    await assert.rejects(runThinking({ role: "writer", system: "S", prompt: "P" }), (e: unknown) => e instanceof ThinkingUnavailableError && e.kind === "billing");
    assert.equal(fake.calls.length, 0);
    process.env.STUDIO_CLAUDE_BUDGET_USD = "0.05";
    await runThinking({ role: "writer", system: "S", prompt: "P" });
    assert.equal(fake.calls.length, 1);
  } finally {
    setThinkingClientForTests(null);
    if (saved.d === undefined) delete process.env.STUDIO_DATA_DIR; else process.env.STUDIO_DATA_DIR = saved.d;
    if (saved.b === undefined) delete process.env.STUDIO_CLAUDE_BUDGET_USD; else process.env.STUDIO_CLAUDE_BUDGET_USD = saved.b;
  }
});
