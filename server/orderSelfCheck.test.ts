import { test } from "node:test";
import assert from "node:assert/strict";
import { selfCheckOrder } from "./orderSelfCheck";
import type { VideoOrder } from "./types";

const scene = (i: number, assets: Record<string, unknown>) => ({ index: i, visualAssets: assets }) as unknown as VideoOrder["scenes"][number];
const rec = { localPath: "x" };

test("self-check of a finished order: missing blockout, unchecked layout, missing clip, overspend; a clean order passes", () => {
  const clean = selfCheckOrder(
    {
      visualProvider: "wavespeed",
      status: "completed",
      outputs: { ru: { ready: true }, uz: { ready: true } } as VideoOrder["outputs"],
      costEstimate: { baseUsd: 1.7, withReserveUsd: 2.3, provider: "wavespeed", shots: 2, note: "" },
      scenes: [scene(0, { startFrame: rec, previs: {}, clip: rec }), scene(1, { startFrame: rec, previs: {}, clip: rec })],
      episodeVisualBible: { locationId: "yard", masterAsset: rec, previsMaster: {} } as unknown as VideoOrder["episodeVisualBible"],
    },
    { previsOn: true, spentUsd: 1.9, final: true }
  );
  assert.deepEqual(clean, []);

  const bad = selfCheckOrder(
    {
      visualProvider: "wavespeed",
      status: "completed",
      outputs: { ru: { ready: true }, uz: { ready: false } } as VideoOrder["outputs"],
      costEstimate: { baseUsd: 1.7, withReserveUsd: 2.3, provider: "wavespeed", shots: 2, note: "" },
      scenes: [scene(0, { startFrame: rec, clip: rec }), scene(1, { startFrame: rec, previs: {}, previsCheckSkipped: "no GEMINI_API_KEY" })],
      episodeVisualBible: { locationId: "yard", masterAsset: rec } as unknown as VideoOrder["episodeVisualBible"],
    },
    { previsOn: true, spentUsd: 3.1, final: true }
  );
  assert.deepEqual(bad.map((f) => f.kind).sort(), ["clip", "outputs", "overspend", "previs", "previs_master", "previs_unchecked"]);
  // Without Blender the blockout is not expected.
  assert.deepEqual(selfCheckOrder({ visualProvider: "wavespeed", scenes: [scene(0, { startFrame: rec, clip: rec })], status: "rendering" } as never, { previsOn: false, final: false }), []);
});
