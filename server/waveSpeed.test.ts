import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  WAVESPEED_BUDGET_MICROS,
  WAVESPEED_QWEN_MODEL,
  WaveSpeedError,
  WaveSpeedVisualService,
  clearUploadCache,
  getWaveSpeedOrderCostMicros,
  uploadMedia,
} from "./waveSpeed.js";

const execFileAsync = promisify(execFile);

async function createPng(filePath: string): Promise<void> {
  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=c=#DAA55A:s=480x832:d=0.1",
    "-frames:v",
    "1",
    filePath,
  ]);
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installMockApi(params: {
  outputBytes: Buffer;
  balance?: number;
  price?: number;
  failFirstPoll?: boolean;
  dropFirstSubmission?: boolean;
  historyMatches?: boolean;
}) {
  const originalFetch = globalThis.fetch;
  clearUploadCache();
  const calls = { prices: 0, submissions: 0, polls: 0, uploads: 0 };
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    if (url.hostname === "api.wavespeed.ai") {
      assert.equal(headers.get("authorization"), "Bearer fake-server-key");
    } else {
      assert.equal(headers.has("authorization"), false);
    }

    if (url.pathname.endsWith("/media/upload/binary")) {
      assert.equal(init?.method, "POST");
      assert.ok(init?.body instanceof FormData);
      calls.uploads++;
      return jsonResponse({
        code: 200,
        data: { download_url: "https://cdn.example.test/input.png" },
      });
    }
    if (url.pathname.endsWith("/media/uploads")) {
      calls.uploads++;
      return jsonResponse({
        code: 200,
        data: {
          download_url: "https://cdn.example.test/input.png",
          upload: {
            method: "PUT",
            url: "https://signed.example.test/upload",
            headers: { "Content-Type": "image/png", "If-None-Match": "*" },
          },
        },
      });
    }
    if (url.hostname === "signed.example.test") {
      assert.equal(init?.method, "PUT");
      return new Response(null, { status: 204 });
    }
    if (url.pathname.endsWith("/model/price")) {
      calls.prices++;
      const request = JSON.parse(String(init?.body)) as {
        model_id: string;
        input: { images?: string[]; size?: string; output_format?: string };
      };
      assert.equal(request.model_id, WAVESPEED_QWEN_MODEL);
      assert.equal(request.input.size, "768*1344");
      assert.equal(request.input.output_format, "png");
      assert.deepEqual(request.input.images, ["https://cdn.example.test/input.png"]);
      return jsonResponse({
        code: 200,
        data: {
          currency: "USD",
          discounted_price: params.price ?? 0.02,
        },
      });
    }
    if (url.pathname.endsWith("/balance")) {
      return jsonResponse({
        code: 200,
        data: { balance: params.balance ?? 1 },
      });
    }
    if (url.pathname.endsWith("/predictions")) {
      return jsonResponse({
        code: 200,
        data: {
          items: params.historyMatches
            ? [
                {
                  id: "pred_test_001",
                  model: WAVESPEED_QWEN_MODEL,
                  created_at: new Date().toISOString(),
                },
              ]
            : [],
        },
      });
    }
    if (url.pathname.endsWith(`/${WAVESPEED_QWEN_MODEL}`)) {
      calls.submissions++;
      if (params.dropFirstSubmission && calls.submissions === 1) {
        throw new TypeError("simulated dropped connection");
      }
      return jsonResponse({
        code: 200,
        data: { id: "pred_test_001", status: "created" },
      });
    }
    if (url.pathname.endsWith("/predictions/pred_test_001/result")) {
      calls.polls++;
      if (params.failFirstPoll && calls.polls === 1) {
        return jsonResponse({ code: 401, message: "poll interrupted" }, 401);
      }
      return jsonResponse({
        code: 200,
        data: {
          status: "completed",
          outputs: ["https://cdn.example.test/generated.png"],
        },
      });
    }
    if (url.hostname === "cdn.example.test" && url.pathname === "/generated.png") {
      return new Response(new Uint8Array(params.outputBytes), { status: 200 });
    }
    throw new Error(`Unexpected mock request: ${init?.method ?? "GET"} ${url}`);
  }) as typeof fetch;
  return {
    calls,
    restore() {
      globalThis.fetch = originalFetch;
    },
  };
}

async function withFixture(
  callback: (fixture: { root: string; inputPath: string; outputBytes: Buffer }) => Promise<void>
): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sunny-wavespeed-test-"));
  const inputPath = path.join(root, "reference.png");
  const outputPath = path.join(root, "output.png");
  try {
    await createPng(inputPath);
    await createPng(outputPath);
    await callback({
      root,
      inputPath,
      outputBytes: await fs.readFile(outputPath),
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

test("WaveSpeed saves a successful image after quoting, reserving, and recording the task ID", async () => {
  await withFixture(async ({ root, inputPath, outputBytes }) => {
    const mock = installMockApi({ outputBytes });
    const previousKey = process.env.WAVESPEED_API_KEY;
    process.env.WAVESPEED_API_KEY = "fake-server-key";
    try {
      const service = new WaveSpeedVisualService({
        pollIntervalMs: 0,
        ledgerPath: path.join(root, "ledger.json"),
      });
      const result = await service.generateKeyframe({
        kind: "start_frame",
        orderId: "order-success",
        reservationKey: "order-success:scene_0_start_frame",
        destPath: path.join(root, "start.png"),
        inputImages: [{ path: inputPath }],
        prompt: "Paint a vertical ceramic workshop",
        negativePrompt: "text",
      });
      assert.equal(result.source, "wavespeed");
      assert.equal(result.model, WAVESPEED_QWEN_MODEL);
      assert.equal(result.width, 480);
      assert.equal(mock.calls.prices, 1);
      assert.equal(mock.calls.submissions, 1);
      assert.equal(mock.calls.polls, 1);
      assert.equal(
        await getWaveSpeedOrderCostMicros(
          "order-success",
          path.join(root, "ledger.json")
        ),
        20_000
      );
      assert.equal(WAVESPEED_BUDGET_MICROS, 230_000);
    } finally {
      if (previousKey === undefined) delete process.env.WAVESPEED_API_KEY;
      else process.env.WAVESPEED_API_KEY = previousKey;
      mock.restore();
    }
  });
});

test("WaveSpeed balance rejection prevents inference submission", async () => {
  await withFixture(async ({ root, inputPath, outputBytes }) => {
    const mock = installMockApi({ outputBytes, balance: 0.01 });
    const previousKey = process.env.WAVESPEED_API_KEY;
    process.env.WAVESPEED_API_KEY = "fake-server-key";
    try {
      const service = new WaveSpeedVisualService({
        pollIntervalMs: 0,
        ledgerPath: path.join(root, "ledger.json"),
      });
      await assert.rejects(
        service.generateKeyframe({
          kind: "start_frame",
          orderId: "order-balance",
          reservationKey: "order-balance:scene_0_start_frame",
          destPath: path.join(root, "start.png"),
          inputImages: [{ path: inputPath }],
          prompt: "A frame",
          negativePrompt: "text",
        }),
        (error: unknown) =>
          error instanceof WaveSpeedError && error.kind === "balance"
      );
      assert.equal(mock.calls.submissions, 0);
      assert.equal(
        await getWaveSpeedOrderCostMicros(
          "order-balance",
          path.join(root, "ledger.json")
        ),
        0
      );
    } finally {
      if (previousKey === undefined) delete process.env.WAVESPEED_API_KEY;
      else process.env.WAVESPEED_API_KEY = previousKey;
      mock.restore();
    }
  });
});

test("WaveSpeed resumes a persisted task ID after restart without submitting a duplicate", async () => {
  await withFixture(async ({ root, inputPath, outputBytes }) => {
    const ledgerPath = path.join(root, "ledger.json");
    const mock = installMockApi({ outputBytes, failFirstPoll: true });
    const previousKey = process.env.WAVESPEED_API_KEY;
    process.env.WAVESPEED_API_KEY = "fake-server-key";
    const parameters = {
      kind: "start_frame" as const,
      orderId: "order-restart",
      reservationKey: "order-restart:scene_0_start_frame",
      destPath: path.join(root, "start.png"),
      inputImages: [{ path: inputPath }],
      prompt: "A frame",
      negativePrompt: "text",
    };
    try {
      const firstProcess = new WaveSpeedVisualService({ ledgerPath });
      await assert.rejects(firstProcess.generateKeyframe(parameters));
      const secondProcess = new WaveSpeedVisualService({
        ledgerPath,
        pollIntervalMs: 0,
      });
      const result = await secondProcess.generateKeyframe(parameters);
      assert.equal(result.source, "wavespeed");
      assert.equal(mock.calls.submissions, 1);
      assert.equal(mock.calls.prices, 1);
      assert.equal(mock.calls.polls, 2);
    } finally {
      if (previousKey === undefined) delete process.env.WAVESPEED_API_KEY;
      else process.env.WAVESPEED_API_KEY = previousKey;
      mock.restore();
    }
  });
});

test("WaveSpeed finds a lost submission in the history at once and never resubmits the generation", async () => {
  await withFixture(async ({ root, inputPath, outputBytes }) => {
    const ledgerPath = path.join(root, "ledger.json");
    const mock = installMockApi({
      outputBytes,
      dropFirstSubmission: true,
      historyMatches: true,
    });
    const previousKey = process.env.WAVESPEED_API_KEY;
    process.env.WAVESPEED_API_KEY = "fake-server-key";
    const parameters = {
      kind: "start_frame" as const,
      orderId: "order-unknown",
      reservationKey: "order-unknown:scene_0_start_frame",
      destPath: path.join(root, "start.png"),
      inputImages: [{ path: inputPath }],
      prompt: "A frame",
      negativePrompt: "text",
    };
    try {
      // The lost answer is looked up in the history at once: the order goes
      // on without the owner and the task is never submitted again.
      const service = new WaveSpeedVisualService({ ledgerPath, pollIntervalMs: 0 });
      const result = await service.generateKeyframe(parameters);
      assert.equal(result.source, "wavespeed");
      assert.equal(mock.calls.submissions, 1);
      assert.equal(mock.calls.prices, 1);
      assert.equal(mock.calls.polls, 1);
    } finally {
      if (previousKey === undefined) delete process.env.WAVESPEED_API_KEY;
      else process.env.WAVESPEED_API_KEY = previousKey;
      mock.restore();
    }
  });
});

test("WaveSpeed serializes double-click requests sharing a reservation key", async () => {
  await withFixture(async ({ root, inputPath, outputBytes }) => {
    const mock = installMockApi({ outputBytes });
    const previousKey = process.env.WAVESPEED_API_KEY;
    process.env.WAVESPEED_API_KEY = "fake-server-key";
    try {
      const service = new WaveSpeedVisualService({
        pollIntervalMs: 0,
        ledgerPath: path.join(root, "ledger.json"),
      });
      const params = {
        kind: "start_frame" as const,
        orderId: "order-double-click",
        reservationKey: "order-double-click:scene_0_start_frame",
        destPath: path.join(root, "start.png"),
        inputImages: [{ path: inputPath }],
        prompt: "A frame",
        negativePrompt: "text",
      };
      const results = await Promise.all([
        service.generateKeyframe(params),
        service.generateKeyframe(params),
      ]);
      assert.equal(results[0].sha256, results[1].sha256);
      assert.equal(mock.calls.submissions, 1);
      assert.equal(mock.calls.prices, 1);
    } finally {
      if (previousKey === undefined) delete process.env.WAVESPEED_API_KEY;
      else process.env.WAVESPEED_API_KEY = previousKey;
      mock.restore();
    }
  });
});

test("WaveSpeed does not quote or pay for a prompt with Russian it cannot translate", async () => {
  await withFixture(async ({ root, inputPath, outputBytes }) => {
    const mock = installMockApi({ outputBytes });
    const saved = { ws: process.env.WAVESPEED_API_KEY, a: process.env.ANTHROPIC_API_KEY, s: process.env.STUDIO_ANTHROPIC_API_KEY };
    process.env.WAVESPEED_API_KEY = "fake-server-key";
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.STUDIO_ANTHROPIC_API_KEY;
    try {
      const service = new WaveSpeedVisualService({ pollIntervalMs: 0, ledgerPath: path.join(root, "ledger.json") });
      await assert.rejects(
        service.generateKeyframe({
          kind: "start_frame",
          orderId: "order-ru",
          reservationKey: "order-ru:scene_0_start_frame",
          destPath: path.join(root, "start.png"),
          inputImages: [{ path: inputPath }],
          prompt: "Paint the kitchen. A previous attempt was rejected for this reason, avoid it: лишний мужчина слева.",
          negativePrompt: "text",
        }),
        (error: unknown) => error instanceof WaveSpeedError && error.kind === "configuration" && /не отправлялось/.test(error.message)
      );
      assert.equal(mock.calls.prices, 0, "no price quote");
      assert.equal(mock.calls.submissions, 0, "no task, no money");
    } finally {
      mock.restore();
      for (const [k, v] of [["WAVESPEED_API_KEY", saved.ws], ["ANTHROPIC_API_KEY", saved.a], ["STUDIO_ANTHROPIC_API_KEY", saved.s]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});

test("the same file content is uploaded once and its link reused; a redrawn file uploads again", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ws-upload-"));
  const a = path.join(dir, "portrait.png");
  const b = path.join(dir, "copy.png");
  await createPng(a);
  await fs.copyFile(a, b);
  const mock = installMockApi({ outputBytes: Buffer.alloc(0) });
  const previousKey = process.env.WAVESPEED_API_KEY;
  process.env.WAVESPEED_API_KEY = "fake-server-key";
  try {
    await Promise.all([uploadMedia(a), uploadMedia(a), uploadMedia(b)]);
    assert.equal(mock.calls.uploads, 1, "three takes of one portrait: one upload");
    await fs.writeFile(b, Buffer.concat([await fs.readFile(b), Buffer.from([0])]));
    await uploadMedia(b);
    assert.equal(mock.calls.uploads, 2, "changed content is a new upload");
  } finally {
    mock.restore();
    if (previousKey === undefined) delete process.env.WAVESPEED_API_KEY;
    else process.env.WAVESPEED_API_KEY = previousKey;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function keyframeWith(root: string, inputPath: string, orderId: string, key: string) {
  const service = new WaveSpeedVisualService({ pollIntervalMs: 0, ledgerPath: path.join(root, "ledger.json") });
  return service.generateKeyframe({
    kind: "start_frame", orderId, reservationKey: `${orderId}:${key}`, destPath: path.join(root, `${key}.png`),
    inputImages: [{ path: inputPath }], prompt: "A frame", negativePrompt: "text",
  });
}

test("money gate: a job whose live price exceeds the budget left is never submitted, nothing is held", async () => {
  await withFixture(async ({ root, inputPath, outputBytes }) => {
    const mock = installMockApi({ outputBytes, price: 0.5 });
    const previousKey = process.env.WAVESPEED_API_KEY;
    process.env.WAVESPEED_API_KEY = "fake-server-key";
    try {
      assert.ok(0.5 * 1_000_000 > WAVESPEED_BUDGET_MICROS);
      await assert.rejects(keyframeWith(root, inputPath, "order-over", "s0"),
        (e: unknown) => e instanceof WaveSpeedError && e.kind === "budget");
      assert.equal(mock.calls.prices, 1, "the live price was asked first");
      assert.equal(mock.calls.submissions, 0, "nothing was submitted");
      assert.equal(await getWaveSpeedOrderCostMicros("order-over", path.join(root, "ledger.json")), 0);
    } finally {
      if (previousKey === undefined) delete process.env.WAVESPEED_API_KEY; else process.env.WAVESPEED_API_KEY = previousKey;
      mock.restore();
    }
  });
});

test("money gate: the call cap stops the next job before submission; the ledger holds exactly the quoted prices", async () => {
  await withFixture(async ({ root, inputPath, outputBytes }) => {
    const mock = installMockApi({ outputBytes, price: 0.04 });
    const saved = { key: process.env.WAVESPEED_API_KEY, cap: process.env.WAVESPEED_MAX_QWEN_CALLS };
    process.env.WAVESPEED_API_KEY = "fake-server-key";
    process.env.WAVESPEED_MAX_QWEN_CALLS = "1";
    try {
      await keyframeWith(root, inputPath, "order-cap", "s0");
      await assert.rejects(keyframeWith(root, inputPath, "order-cap", "s1"),
        (e: unknown) => e instanceof WaveSpeedError && e.kind === "budget" && /лимит/.test(e.message));
      assert.equal(mock.calls.submissions, 1);
      // A retry of the same step never pays twice.
      await keyframeWith(root, inputPath, "order-cap", "s0");
      assert.equal(mock.calls.submissions, 1);
      assert.equal(await getWaveSpeedOrderCostMicros("order-cap", path.join(root, "ledger.json")), 40_000);
    } finally {
      for (const [k, v] of [["WAVESPEED_API_KEY", saved.key], ["WAVESPEED_MAX_QWEN_CALLS", saved.cap]] as const)
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      mock.restore();
    }
  });
});
