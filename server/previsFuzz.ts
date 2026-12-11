// Every location file × typical scenes through the blockout and its audit.
// Used by the tests (and by hand: npx tsx server/previsFuzz.ts) to find rule
// or location defects without anybody looking at renders.
import { buildBlockoutShot, loadPrevisSets, placeCast, type PrevisPerson, type PrevisSet } from "./previs.js";
import { auditBlockout } from "./previsAudit.js";
import type { SceneItem, SceneMap } from "./types.js";

export const FUZZ_PEOPLE: PrevisPerson[] = [
  { id: "A", names: ["Aziz"], heightM: 1.72 },
  { id: "B", names: ["Bobur"], heightM: 1.8 },
  { id: "C", names: ["Chinora"], heightM: 1.6 },
];
const ACTIONS = [
  "Aziz stands and talks",
  "Aziz walks to Bobur",
  "Bobur walks to Aziz",
  "Aziz enters through the door",
  "Bobur enters through the door",
  "Aziz waves to Bobur. Bobur nods",
  "Chinora walks to Aziz and points",
  "Aziz turns to Chinora",
];
const SIZES = ["wide", "medium", "medium_closeup", "closeup"] as const;

export type FuzzCase = { set: string; anchors: string[]; action: string; size: string; before: string[]; left: string[]; fixed: string[] };

export function fuzzSet(set: PrevisSet): FuzzCase[] {
  const out: FuzzCase[] = [];
  const names = Object.keys(set.anchors);
  const combos: string[][] = [];
  for (const a of names) combos.push([a]);
  for (const a of names) for (const b of names) combos.push([a, b]);
  for (let i = 0; i < names.length; i++) combos.push([names[i], names[(i + 3) % names.length], names[(i + 5) % names.length]]);
  for (const anchors of combos) {
    const ids = FUZZ_PEOPLE.slice(0, anchors.length).map((p) => p.id);
    const map: SceneMap = { locationId: set.id, placements: ids.map((id, k) => ({ characterId: id, position: "", anchor: anchors[k] })) } as unknown as SceneMap;
    const positions = placeCast(set, ids, map);
    for (const action of ACTIONS) {
      if (action.includes("Bobur") && ids.length < 2) continue;
      if (action.includes("Chinora") && ids.length < 3) continue;
      if (/enters/.test(action) && !set.anchors.door) continue;
      for (const size of SIZES) {
        const scene = {
          index: 0,
          characterId: "A",
          visibleIds: ids,
          shotPlan: { observableAction: action, motionBeats: [], shotSize: size, cameraMotion: "static" },
        } as unknown as SceneItem;
        const r = buildBlockoutShot({ set, scene, positions, people: FUZZ_PEOPLE, seconds: 4 });
        out.push({ set: set.id, anchors, action, size, before: [], left: r.audit.left.map((i) => i.text), fixed: r.audit.fixed });
      }
    }
  }
  return out;
}

if (process.argv[1]?.endsWith("previsFuzz.ts")) {
  let total = 0, fixed = 0, left = 0;
  const kinds = new Map<string, number>();
  for (const set of loadPrevisSets()) {
    const cases = fuzzSet(set);
    total += cases.length;
    for (const c of cases) {
      if (c.fixed.length) fixed++;
      if (c.left.length) {
        left++;
        for (const t of c.left) {
          const k = `${set.id}: ${t.replace(/\b[ABC]\b/g, "X")}`;
          kinds.set(k, (kinds.get(k) ?? 0) + 1);
        }
      }
    }
  }
  console.log(`cases ${total}, repaired ${fixed}, left with defects ${left}`);
  for (const [k, n] of [...kinds].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(n, k);
  void auditBlockout;
}
