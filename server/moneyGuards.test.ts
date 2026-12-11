import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { budgetShortfall, ledgerPathNow } from "./waveSpeed";
import { studioDataDir } from "./libraryRoot";

test("an episode that the money left cannot finish is stopped before the first paid call", () => {
  // Hard simulation: with $2 left an episode of ~$5 paid its frames and clips, then stopped.
  assert.deepEqual(budgetShortfall({ estimateUsd: 5.2, spentByOrderUsd: 0, leftUsd: 2 }), { needUsd: 5.2, leftUsd: 2 });
  // After a crash: what the order already paid is not needed again.
  assert.equal(budgetShortfall({ estimateUsd: 5.2, spentByOrderUsd: 3.5, leftUsd: 2 }), undefined);
  assert.equal(budgetShortfall({ estimateUsd: 5.2, spentByOrderUsd: 0, leftUsd: undefined }), undefined, "no budget set: nothing to compare");
  assert.deepEqual(budgetShortfall({ estimateUsd: 1, spentByOrderUsd: 0, leftUsd: -0.5 }), { needUsd: 1, leftUsd: 0 });
});

test("the ledger and orders follow STUDIO_DATA_DIR at use, not at import", () => {
  // The simulator imported the WaveSpeed module before setting the folder,
  // and its fake spend went into the real ledger.
  const before = process.env.STUDIO_DATA_DIR;
  try {
    process.env.STUDIO_DATA_DIR = "/tmp/sim-data";
    assert.equal(studioDataDir(), "/tmp/sim-data");
    assert.equal(ledgerPathNow(), path.join("/tmp/sim-data", "wavespeed-ledger.json"));
    delete process.env.STUDIO_DATA_DIR;
    assert.equal(ledgerPathNow(), path.resolve("data", "wavespeed-ledger.json"));
  } finally {
    if (before === undefined) delete process.env.STUDIO_DATA_DIR;
    else process.env.STUDIO_DATA_DIR = before;
  }
});
