import { test } from "node:test";
import assert from "node:assert/strict";
import { lastFrameEditPrompt, propsPrompt } from "./previsPrompt";

const layout = {
  meta: { camera_moves: false, props: { topchan: "exactly one wooden topchan with a red mattress", wall: "ochre wall", piala: "one blue piala" } },
  frames: [
    { props: { topchan: { in_frame_share: 0.9, box: [0.6, 0.35, 1.05, 0.5] }, wall: { in_frame_share: 0.4, box: [-0.6, 0.4, 1.5, 0.76] }, piala: { in_frame_share: 0, box: [1.2, 0.4, 1.3, 0.42] } } },
    { props: { topchan: { in_frame_share: 0.9, box: [0.6, 0.35, 1.05, 0.5] }, wall: { in_frame_share: 0.4, box: [-0.6, 0.4, 1.5, 0.76] }, piala: { in_frame_share: 0, box: [1.2, 0.4, 1.3, 0.42] } } },
  ],
};

test("objects list comes from the location file with places; hidden props left out", () => {
  const p = propsPrompt(layout, "first");
  assert.match(p, /exactly one wooden topchan with a red mattress \(middle right\)/);
  assert.match(p, /ochre wall \(across the whole width\)/);
  assert.doesNotMatch(p, /piala/);
});

test("last frame is an edit of the first: only people move, camera stated, English only", () => {
  const p = lastFrameEditPrompt({ layout, portraits: 2, cast: "Anvar from image 3, Aziz from image 4.", fixHint: "Fix: one topchan." });
  assert.match(p, /^Image 1 is the finished first frame/);
  assert.match(p, /move and pose only the people/);
  assert.match(p, /the camera does not move/);
  assert.match(p, /Images 3 to 4 are the character portraits/);
  assert.match(p, /image 5\./);
  assert.match(p, /Fix: one topchan\.$/);
  assert.doesNotMatch(p, /[а-яё]/i);
});
