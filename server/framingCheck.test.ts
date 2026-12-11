import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkFraming,
  compareFraming,
  detectionPrompt,
  expectedFromLayout,
  parseDetection,
  type BlockoutLayout,
  type Detection,
} from "./framingCheck";

// Boxes from the 2026-12-11 live test (shot 2: boy should walk from far left to grandfather).
const layout: BlockoutLayout = {
  frames: [
    { frame: 1, actors: {
      ANVAR: { in_frame_share: 1, box: [0.789, 0.335, 0.968, 0.635], height_share: 0.3 },
      AZIZ: { in_frame_share: 1, box: [0.011, 0.288, 0.153, 0.584], height_share: 0.296 },
    } },
    { frame: 120, actors: {
      ANVAR: { in_frame_share: 1, box: [0.6, 0.31, 0.76, 0.65], height_share: 0.34 },
      AZIZ: { in_frame_share: 1, box: [0.31, 0.3, 0.45, 0.57], height_share: 0.27 },
    } },
  ],
};
const cast = [
  { name: "ANVAR", look: "old man in a purple robe" },
  { name: "AZIZ", look: "boy in a white shirt" },
];

test("layout boxes turn into top-left boxes for the right frame", () => {
  const first = expectedFromLayout(layout, "first");
  const aziz = first.find((e) => e.name === "AZIZ")!;
  assert.deepEqual(aziz.box.map((v) => +v.toFixed(3)), [0.011, 0.416, 0.153, 0.712]);
  const last = expectedFromLayout(layout, "last");
  assert.ok(Math.abs((last[1].box[0] + last[1].box[2]) / 2 - 0.38) < 0.01);
});

test("boy drawn next to grandfather instead of far left is a defect with a fix hint", () => {
  const det: Detection = {
    figures: [
      { name: "ANVAR", box: [0.54, 0.32, 0.86, 0.87] },
      { name: "AZIZ", box: [0.1, 0.38, 0.36, 0.88] },
    ],
    extraPeople: 0,
  };
  const v = compareFraming(expectedFromLayout(layout, "first"), det);
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((i) => i.includes("расстояние")));
  assert.match(v.fixHint, /Aziz must be at the left of the frame/);
  assert.doesNotMatch(v.fixHint, /[а-яё]/i, "hint for the image model must be English");
});

test("uniform zoom-in keeps placement and is only a warning", () => {
  const exp = expectedFromLayout(layout, "first");
  const det: Detection = {
    figures: exp.map((e) => {
      const c = (e.box[0] + e.box[2]) / 2, h = (e.box[3] - e.box[1]) * 1.8, w = (e.box[2] - e.box[0]) * 1.2;
      return { name: e.name, box: [c - w / 2, 0.3, c + w / 2, 0.3 + h] as [number, number, number, number] };
    }),
    extraPeople: 0,
  };
  const v = compareFraming(exp, det);
  assert.equal(v.ok, true, v.issues.join("; "));
  assert.ok(v.warnings.length > 0);
  assert.equal(v.fixHint, "");
});

test("swapped order, missing figure and foreground strangers are defects", () => {
  const exp = expectedFromLayout(layout, "first");
  const swapped = compareFraming(exp, {
    figures: [
      { name: "ANVAR", box: [0.05, 0.4, 0.2, 0.7] },
      { name: "AZIZ", box: [0.8, 0.4, 0.95, 0.7] },
    ],
    extraPeople: 0,
  });
  assert.ok(swapped.issues.some((i) => i.includes("поменялись")));
  const missing = compareFraming(exp, { figures: [{ name: "ANVAR", box: exp[0].box }, { name: "AZIZ", box: null }], extraPeople: 1 });
  assert.ok(missing.issues.some((i) => i.startsWith("AZIZ: нет")));
  assert.ok(missing.issues.some((i) => i.includes("лишние")));
});

test("a figure half out of frame in the blockout is not checked for centre or gaps", () => {
  const exp = [
    { name: "A", box: [0.1, 0.4, 0.3, 0.8] as [number, number, number, number], inFrameShare: 1 },
    { name: "K", box: [0.88, 0.3, 1, 0.9] as [number, number, number, number], inFrameShare: 0.4 },
  ];
  const v = compareFraming(exp, { figures: [{ name: "A", box: [0.1, 0.4, 0.3, 0.8] }, { name: "K", box: [0.65, 0.25, 1, 1] }], extraPeople: 0 });
  assert.equal(v.ok, true, v.issues.join("; "));
});

test("vision answer parsing: fences, 0..1000 yx boxes, nulls, big unknown people only", () => {
  const text = '```json\n{"figures":[{"name":"anvar","box_2d":[320,540,870,860]},{"name":"AZIZ","box_2d":null},' +
    '{"name":"passer-by","box_2d":[400,0,450,30]},{"name":"man","box_2d":[100,0,900,200]}],"extra_people":0}\n```';
  const d = parseDetection(text, cast);
  assert.deepEqual(d.figures[0].box, [0.54, 0.32, 0.86, 0.87]);
  assert.equal(d.figures[1].box, null);
  assert.equal(d.extraPeople, 1);
  assert.doesNotMatch(detectionPrompt(cast), /[а-яё]/i);
});

test("a missed figure is asked once more before it counts", async () => {
  let calls = 0;
  const detect = async (): Promise<Detection> => {
    calls++;
    return calls === 1
      ? { figures: [{ name: "ANVAR", box: null }, { name: "AZIZ", box: null }], extraPeople: 0 }
      : { figures: expectedFromLayout(layout, "first").map((e) => ({ name: e.name, box: e.box })), extraPeople: 0 };
  };
  const v = await checkFraming(Buffer.from(""), expectedFromLayout(layout, "first"), cast, detect);
  assert.equal(calls, 2);
  assert.equal(v.ok, true);
});

test("props: two topchans drawn instead of one, or a topchan in the wrong place, are defects", () => {
  const lay: BlockoutLayout = {
    meta: { props: { topchan: "exactly one wooden topchan", wall: "ochre wall" } },
    frames: [{
      frame: 1,
      actors: { ANVAR: { in_frame_share: 1, box: [0.45, 0.2, 0.6, 0.6], height_share: 0.4 } },
      props: {
        topchan: { in_frame_share: 1, box: [0.65, 0.35, 0.95, 0.5], height_share: 0.15 },
        wall: { in_frame_share: 0.4, box: [-0.5, 0.4, 1.5, 0.8], height_share: 0.4 }, // backdrop: not checked
      },
    }],
  };
  const exp = expectedFromLayout(lay, "first", { props: true });
  assert.deepEqual(exp.map((e) => e.name), ["ANVAR", "topchan"]);
  const anvar = { name: "ANVAR", box: exp[0].box };
  const two = compareFraming(exp, { figures: [anvar, { name: "topchan", box: exp[1].box, count: 2 }], extraPeople: 0 });
  assert.ok(two.issues.some((i) => i.includes("нарисовано 2")));
  assert.match(two.fixHint, /Exactly one exactly one wooden topchan|Exactly one .*topchan/);
  const moved = compareFraming(exp, { figures: [anvar, { name: "topchan", box: [0.05, 0.5, 0.35, 0.65], count: 1 }], extraPeople: 0 });
  assert.ok(moved.issues.some((i) => i.startsWith("topchan: по горизонтали")));
  const fine = compareFraming(exp, { figures: [anvar, { name: "topchan", box: [0.62, 0.48, 0.93, 0.66], count: 1 }], extraPeople: 0 });
  assert.equal(fine.ok, true, fine.issues.join("; "));
  assert.match(detectionPrompt([{ name: "ANVAR", look: "old man" }, { name: "topchan", look: "wooden topchan", kind: "prop" }]), /one entry per copy/);
  const parsed = parseDetection('{"figures":[{"name":"topchan","box_2d":[500,600,650,900]},{"name":"topchan","box_2d":[520,50,660,300]}],"extra_people":0}', [{ name: "topchan", look: "x", kind: "prop" }]);
  assert.equal(parsed.figures[0].count, 2);
});

test("a prop the detector misses is a warning: presence is the frame check's call", () => {
  const exp = [
    { name: "ANVAR", box: [0.1, 0.2, 0.4, 0.9] as [number, number, number, number], inFrameShare: 1, kind: "person" as const },
    { name: "teapot", box: [0.0, 0.8, 0.1, 0.9] as [number, number, number, number], inFrameShare: 1, kind: "prop" as const, look: "white teapot" },
  ];
  const v = compareFraming(exp, { figures: [{ name: "ANVAR", box: exp[0].box }, { name: "teapot", box: null }], extraPeople: 0 });
  assert.equal(v.issues.length, 0, v.issues.join("; "));
  assert.ok(v.warnings.some((w) => w.startsWith("teapot")));
});

test("a detector that finds nobody of the blockout is blind, not the frame: a warning, the frame check decides", () => {
  const exp = expectedFromLayout(layout, "first");
  const blind = compareFraming(exp, { figures: [{ name: "ANVAR", box: null }, { name: "AZIZ", box: null }], extraPeople: 0 });
  assert.equal(blind.issues.length, 0, blind.issues.join("; "));
  assert.ok(blind.warnings.some((w) => w.includes("ни одного героя")));
  // one person found and another missing is still a defect
  const one = compareFraming(exp, { figures: [{ name: "ANVAR", box: exp[0].box }, { name: "AZIZ", box: null }], extraPeople: 0 });
  assert.ok(one.issues.some((i) => i.startsWith("AZIZ: нет")));
});
