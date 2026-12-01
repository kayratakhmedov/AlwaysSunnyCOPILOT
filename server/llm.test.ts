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
    calls.push(p);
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

test("Sonnet 5.5 call: cached studio context first, JSON schema, effort, cost", async () => {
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
      effort: "high",
    });
    assert.deepEqual(res.data, { passed: true, notes: "ok" });
    const p = fake.calls[0];
    assert.equal(p.model, "claude-sonnet-5-5");
    assert.equal("thinking" in p, false, "adaptive thinking is the default; never send disabled");
    assert.equal("temperature" in p, false);
    const system = p.system as Array<Record<string, unknown>>;
    assert.equal(system[0].text, "BIBLE");
    assert.deepEqual(system[0].cache_control, { type: "ephemeral" });
    assert.equal(system[1].text, "ROLE");
    assert.equal("cache_control" in system[1], false);
    const oc = p.output_config as Record<string, any>;
    assert.equal(oc.effort, "high");
    assert.equal(oc.format.type, "json_schema");
    assert.deepEqual(p.betas, ["server-side-fallback-2026-07-01"]);
    assert.equal(p.fallbacks, "default");
    // 1000 in x $2 + 2000 out x $10 + 10000 cache reads x $0.10 (per 1M)
    assert.equal(res.usage.usd, priceUsage({ inputTokens: 1000, outputTokens: 2000, cacheReadTokens: 10000, cacheWriteTokens: 0, webSearches: 0 }));
    assert.equal(res.usage.usd, 0.023);
  } finally {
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
    assert.equal(tools[0].type, "web_search_20260209");
  } finally {
    setThinkingClientForTests(null);
  }
});

test("refusal, truncation and billing errors stop with a clear message, no weaker model", async () => {
  for (const [resp, kind] of [
    [message([], { stop_reason: "refusal" }), "refusal"],
    [message([{ type: "text", text: "{" }], { stop_reason: "max_tokens" }), "truncated"],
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

test("refusal fallback beta is dropped once if the account rejects it", async () => {
  const rejected = new Anthropic.BadRequestError(
    400,
    { type: "error", error: { type: "invalid_request_error", message: "fallbacks: unsupported for this organization" } },
    "fallbacks: unsupported for this organization",
    new Headers()
  );
  const fake = fakeClient([rejected, message([{ type: "text", text: "ok" }])]);
  setThinkingClientForTests(fake.client);
  try {
    const res = await runThinking({ role: "probe", system: "S", prompt: "P" });
    assert.equal(res.text, "ok");
    assert.equal(fake.calls.length, 2);
    assert.equal("fallbacks" in fake.calls[1], false);
  } finally {
    setThinkingClientForTests(null);
  }
});
