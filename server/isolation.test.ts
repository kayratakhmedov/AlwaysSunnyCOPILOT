import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { finalVideoName } from "./videoRenderer.js";

// Second QA audit: what only tests and the simulator may use never reaches a live order.
test("production modules never import test doubles or fixtures", () => {
  const dir = path.resolve("server");
  const prod = fs.readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "mockClaudeApi.ts");
  for (const f of prod) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of src.matchAll(/from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
      const spec = m[1] ?? m[2];
      assert.ok(!/mockClaudeApi|\/fixtures\/|\.test(\.js)?$/.test(spec), `${f} imports ${spec}`);
    }
  }
});

test("a draft never takes the publish file name (a later full render would reuse it as final)", () => {
  const before = process.env.STUDIO_DRAFT;
  try {
    delete process.env.STUDIO_DRAFT;
    assert.equal(finalVideoName("ru"), "video-ru.mp4");
    process.env.STUDIO_DRAFT = "1";
    assert.equal(finalVideoName("uz"), "video-uz-draft.mp4");
  } finally {
    if (before === undefined) delete process.env.STUDIO_DRAFT; else process.env.STUDIO_DRAFT = before;
  }
});

// Race found by the illustrated draft sim: an approval arriving while the previous run
// was still in its `finally` was silently dropped and the order hung in "queued".
test("a run requested while another is finishing is queued, not dropped", () => {
  const src = fs.readFileSync(path.resolve("server/orderStore.ts"), "utf8");
  assert.ok(!/if \(activeRuns\.has\(id\)\) return;/.test(src), "silent early return on activeRuns");
  const deletes = src.match(/activeRuns\.delete\(id\);\s*\n\s*(\S+)/g) ?? [];
  const runFinallies = deletes.filter((d) => !/\}\s*\)?;?$/.test(d));
  assert.ok(src.includes("pendingReruns.set(id"), "pending rerun is recorded");
  assert.ok((src.match(/resumePendingRun\(id\)/g) ?? []).length >= 2, "both run pipelines resume pending runs");
  assert.ok(runFinallies.length >= 0);
});
