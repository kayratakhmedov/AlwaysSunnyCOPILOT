import { test } from "node:test";
import assert from "node:assert/strict";
import { describeMove, expectedMove, judgeBackground, type CameraMove, type Gray } from "./backgroundCheck";
import type { Box } from "./framingCheck";

// A synthetic courtyard: sky, ochre wall with a green door, sandy ground, a
// red topchan on the right. Pictures are drawn from a scene function, so a
// camera move is exact.
type Scene = (u: number, v: number) => [number, number, number];
const inBox = (u: number, v: number, b: Box) => u >= b[0] && u < b[2] && v >= b[1] && v < b[3];
const courtyard = (extra: Box[] = []): Scene => (u, v) => {
  if (extra.some((b) => inBox(u, v, b))) return [0.2, 0.6, 0.2];
  if (inBox(u, v, [0.68, 0.5, 0.95, 0.62])) return [0.75, 0.15, 0.15]; // topchan
  if (inBox(u, v, [0.15, 0.25, 0.35, 0.5])) return [0.2, 0.5, 0.32]; // door
  if (v < 0.15) return [0.6, 0.8, 0.95];
  if (v < 0.5) return [0.86, 0.6, 0.32];
  return [0.8, 0.7, 0.52 - 0.2 * (v - 0.5)];
};
function render(scene: Scene, mv: CameraMove = { scale: 1, dx: 0, dy: 0 }, people: { box: Box; rgb: [number, number, number] }[] = [], w = 54, h = 96): Gray {
  const rgb = new Float32Array(w * h * 3), px = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const qu = (x + 0.5) / w, qv = (y + 0.5) / h;
      const person = people.find((p) => inBox(qu, qv, p.box));
      const c = person ? person.rgb : scene((qu - 0.5 - mv.dx) / mv.scale + 0.5, (qv - 0.5 - mv.dy) / mv.scale + 0.5);
      const i = y * w + x;
      rgb.set(c, i * 3);
      px[i] = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    }
  return { w, h, px, rgb };
}
const boy = (b: Box) => ({ box: b, rgb: [0.95, 0.95, 0.95] as [number, number, number] });
const grandpa = (b: Box) => ({ box: b, rgb: [0.45, 0.3, 0.6] as [number, number, number] });

test("same set, people moved: passes", () => {
  const a = render(courtyard(), undefined, [boy([0.05, 0.4, 0.2, 0.9]), grandpa([0.55, 0.35, 0.75, 0.9])]);
  const b = render(courtyard(), undefined, [boy([0.35, 0.4, 0.5, 0.9]), grandpa([0.55, 0.35, 0.75, 0.9])]);
  const v = judgeBackground(a, b, [[0.05, 0.4, 0.2, 0.9], [0.55, 0.35, 0.75, 0.9]], [[0.35, 0.4, 0.5, 0.9], [0.55, 0.35, 0.75, 0.9]], { scale: 1, dx: 0, dy: 0 });
  assert.equal(v.ok, true, v.issues.join("; "));
  assert.equal(v.changedCells, 0);
});

test("a second topchan and a bush appear: defect with where and an English hint", () => {
  const a = render(courtyard());
  const b = render(courtyard([[0.05, 0.55, 0.3, 0.68], [0.4, 0.75, 0.6, 0.95]]));
  const v = judgeBackground(a, b, [], [], null);
  assert.equal(v.ok, false);
  assert.ok(v.issues[0].startsWith("фон изменился"));
  assert.ok(v.where.length > 0);
  assert.match(v.fixHint, /Keep every prop/);
  assert.doesNotMatch(v.fixHint, /[а-яё]/i);
});

test("camera push-in is found and matches the blockout", () => {
  const mv = { scale: 1.1, dx: -0.04, dy: 0.01 };
  const v = judgeBackground(render(courtyard()), render(courtyard(), mv), [], [], mv);
  assert.equal(v.ok, true, v.issues.join("; "));
  assert.ok(Math.abs(v.found.scale - 1.1) < 0.03, JSON.stringify(v.found));
});

test("blockout camera moves but the frames do not: defect (furniture would slide)", () => {
  const v = judgeBackground(render(courtyard()), render(courtyard()), [], [], { scale: 1, dx: -0.12, dy: 0 });
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((i) => i.startsWith("камера")));
  assert.match(v.fixHint, /shifts 12% of the width to the left/);
});

test("people covering almost everything: nothing to judge, not a defect", () => {
  const all: Box = [0, 0, 1, 1];
  const v = judgeBackground(render(courtyard()), render(courtyard([[0, 0, 1, 1]])), [all], [all], null);
  assert.equal(v.ok, true);
});

test("expected camera move from prop boxes of the blockout", () => {
  const layout = {
    frames: [
      { props: { door: { in_frame_share: 1, box: [0.2, 0.4, 0.4, 0.7] }, wall: { in_frame_share: 0.5, box: [-1, 0.3, 2, 1] } } },
      { props: { door: { in_frame_share: 1, box: [0.12, 0.38, 0.34, 0.71] }, wall: { in_frame_share: 0.5, box: [-1, 0.3, 2, 1] } } },
    ],
  };
  const mv = expectedMove(layout)!;
  assert.ok(Math.abs(mv.scale - 1.1) < 0.01);
  assert.ok(mv.dx < -0.04);
  assert.equal(expectedMove({ frames: [{}, {}], meta: { camera_moves: false } })?.scale, 1);
  assert.equal(describeMove({ scale: 1, dx: 0, dy: 0 }), "the camera does not move");
});

test("featureless identical frames: a still camera is not mistaken for a zoom", () => {
  const w = 54, h = 96;
  const flat = (): Gray => ({ w, h, px: new Float32Array(w * h).fill(0.4), rgb: new Float32Array(w * h * 3).fill(0.4) });
  const v = judgeBackground(flat(), flat(), [[0.3, 0.3, 0.6, 0.9]], [[0.3, 0.3, 0.6, 0.9]], null);
  assert.equal(v.ok, true, v.issues.join("; "));
  assert.equal(v.found.scale, 1);
  const push: CameraMove = { scale: 1.25, dx: 0, dy: 0 };
  assert.equal(judgeBackground(flat(), flat(), [], [], push).ok, true);
});
