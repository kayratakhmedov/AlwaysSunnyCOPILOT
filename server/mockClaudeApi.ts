/**
 * Development/test only: a local stand-in for the Claude Messages API that
 * answers in the real streaming (SSE) wire format, so the official SDK path
 * of llm.ts — headers, betas, structured output, images, web search with
 * citations, pause_turn, errors — can be exercised without a key or spend.
 * Not imported by the application.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface MockRequest {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, any>;
}

export interface MockClaude {
  url: string;
  requests: MockRequest[];
  /** Next responses override the automatic answer: an HTTP error, a stop reason or a fixed JSON answer. */
  queue: Array<{ status: number; body: unknown } | { stopReason: string } | { json: Record<string, unknown> }>;
  /**
   * Answers by request content (checked when the queue is empty): the first
   * responder that returns an object supplies the JSON answer of that call.
   */
  responders: Array<(body: Record<string, any>) => Record<string, unknown> | undefined>;
  close: () => Promise<void>;
}

const PILOT_SHOT_COUNT = 3;

/** Plausible value for a property of a studio schema. */
function sample(schema: any, key = ""): unknown {
  switch (schema?.type) {
    case "object": {
      // The animation director answers with one motion text (40–80 words).
      if (Object.keys(schema.properties ?? {}).join() === "prompt") {
        return {
          prompt:
            "Muborak, the woman on the left, lifts the white teapot with her right hand and pours a thin stream of tea into the piala on the low table. Steam rises gently. She sets the teapot down, looks up at Rustam and smiles warmly. Rustam, seated on the right, nods slowly and reaches for the piala with both hands. The camera stays still.",
        };
      }
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries<any>(schema.properties ?? {})) out[k] = sample(v, k);
      return out;
    }
    case "array": {
      if (key === "visibleIds") return ["P03"];
      if (key === "motionBeats") return ["0-2s: she lifts the piala", "2-4s: she turns it toward him"];
      if (key === "sfxTags" || key === "mustFix" || key === "warnings" || key === "peopleSeen") return [];
      // Consistent props: the shot shows a key prop of its place.
      if (key === "keyProps") return ["a white teapot on the low table", "a small piala next to it"];
      if (key === "propsInFrame") return ["white teapot", "piala"];
      if (key === "changedScenes") return [0];
      const n = key === "scenes" || key === "concepts" || key === "openingOptions" || key === "pitches" || key === "reviews" ? PILOT_SHOT_COUNT : 1;
      return Array.from({ length: n }, (_, i) => {
        const v = sample(schema.items, key);
        return v && typeof v === "object" && "index" in (v as object) ? { ...(v as object), index: i } : v;
      });
    }
    case "integer":
      if (key === "take" || key === "bestTake") return 1;
      if (key === "score") return 8;
      if (key === "unknownPeople") return 0;
      return key === "chosenIndex" || key === "index" ? 0 : 4;
    case "number":
      return key === "segmentStartSec" ? 0 : 4;
    case "boolean":
      return key !== "extraPeople";
    default:
      // A closed vocabulary: the first value, like a model bound by the schema.
      if (Array.isArray(schema?.enum) && schema.enum.length) {
        if (key === "speechType") return "on_screen";
        if (key === "verdict") return "approve";
        if (key === "cutReason") return "reaction";
        if (key === "shotSize") return "medium";
        if (key === "recommendedWanMode") return "wan_first_last";
        return schema.enum[0];
      }
      if (key === "characterId" || key === "heroId") return "P03";
      if (key === "partnerId") return "";
      if (key === "speechType") return "on_screen";
      if (key === "settingSheet") return "courtyard";
      if (key === "verdict") return "approve";
      if (key === "ruNarration" || key === "ruSubtitle") return "Мам, садись с нами за стол.";
      if (key === "uzNarration" || key === "uzSubtitle") return "Oyi, biz bilan dasturxonga o‘tiring.";
      if (key === "stagingRu") return "Средний план. Она держит пиалу двумя руками и поворачивает её к собеседнику.";
      return `mock ${key}`;
  }
}

function sse(res: http.ServerResponse, event: Record<string, unknown>) {
  res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

export async function startMockClaude(): Promise<MockClaude> {
  const requests: MockRequest[] = [];
  const queue: MockClaude["queue"] = [];
  const responders: MockClaude["responders"] = [];

  const server = http.createServer((req, res) => {
    // Decode the body once: per-chunk decoding split multi-byte Cyrillic letters.
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : {};
      requests.push({ path: req.url ?? "", headers: req.headers, body });
      if (!req.url?.startsWith("/v1/messages")) {
        res.writeHead(404).end();
        return;
      }
      const forced = queue.shift();
      if (forced && "status" in forced) {
        res.writeHead(forced.status, { "content-type": "application/json", "request-id": "req_mock" });
        res.end(JSON.stringify(forced.body));
        return;
      }

      const blocks: Array<{ start: Record<string, unknown>; deltas: Array<Record<string, unknown>> }> = [];
      blocks.push({
        start: { type: "thinking", thinking: "", signature: "" },
        deltas: [
          { type: "thinking_delta", thinking: "" },
          { type: "signature_delta", signature: "sig_mock" },
        ],
      });
      const isSearch = (body.tools ?? []).some((t: any) => String(t.type).startsWith("web_search"));
      const format = body.output_config?.format;
      let webSearches = 0;
      if (isSearch) {
        webSearches = 1;
        blocks.push({
          start: { type: "server_tool_use", id: "srvtoolu_mock", name: "web_search", input: {} },
          deltas: [{ type: "input_json_delta", partial_json: '{"query":"mock"}' }],
        });
        blocks.push({
          start: {
            type: "web_search_tool_result",
            tool_use_id: "srvtoolu_mock",
            content: [
              { type: "web_search_result", url: "https://lex.uz/mock", title: "Lex.uz", encrypted_content: "e", page_age: null },
              { type: "web_search_result", url: "https://kun.uz/mock", title: "Kun.uz", encrypted_content: "e", page_age: null },
            ],
          },
          deltas: [],
        });
        blocks.push({
          start: { type: "text", text: "", citations: [] },
          deltas: [
            { type: "text_delta", text: "ФАКТ: мок-факт подтверждён источником — ИСТОЧНИК: https://lex.uz/mock" },
            {
              type: "citations_delta",
              citation: { type: "web_search_result_location", url: "https://lex.uz/mock", title: "Lex.uz", cited_text: "мок", encrypted_index: "i" },
            },
          ],
        });
        blocks.push({
          start: { type: "text", text: "" },
          deltas: [{ type: "text_delta", text: "\nНАБЛЮДЕНИЕ: во дворе спорят о пиалах вечером" }],
        });
      } else {
        const fixed =
          forced && "json" in forced ? forced.json : forced ? undefined : responders.map((r) => r(body)).find(Boolean);
        const text = format ? JSON.stringify(fixed ? { ...(sample(format.schema) as object), ...fixed } : sample(format.schema)) : "Ташкент";
        blocks.push({
          start: { type: "text", text: "" },
          deltas: [
            { type: "text_delta", text: text.slice(0, Math.ceil(text.length / 2)) },
            { type: "text_delta", text: text.slice(Math.ceil(text.length / 2)) },
          ],
        });
      }

      const system = Array.isArray(body.system) ? body.system : [];
      const cached = system.some((b: any) => b.cache_control);
      const seenBefore = requests
        .slice(0, -1)
        .some((r) => JSON.stringify(r.body.system?.[0]) === JSON.stringify(system[0]) && system[0]?.cache_control);

      res.writeHead(200, { "content-type": "text/event-stream", "request-id": "req_mock" });
      sse(res, {
        type: "message_start",
        message: {
          id: "msg_mock",
          type: "message",
          role: "assistant",
          model: body.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: {
            input_tokens: 1200,
            output_tokens: 1,
            cache_creation_input_tokens: cached && !seenBefore ? 15000 : 0,
            cache_read_input_tokens: cached && seenBefore ? 15000 : 0,
          },
        },
      });
      blocks.forEach((b, index) => {
        sse(res, { type: "content_block_start", index, content_block: b.start });
        for (const delta of b.deltas) sse(res, { type: "content_block_delta", index, delta });
        sse(res, { type: "content_block_stop", index });
      });
      sse(res, {
        type: "message_delta",
        delta: { stop_reason: forced && "stopReason" in forced ? forced.stopReason : "end_turn", stop_sequence: null },
        usage: {
          output_tokens: 2500,
          server_tool_use: { web_search_requests: webSearches, web_fetch_requests: 0 },
        },
      });
      sse(res, { type: "message_stop" });
      res.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    queue,
    responders,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
