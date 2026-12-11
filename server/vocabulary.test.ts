import { test } from "node:test";
import assert from "node:assert/strict";
import { AMBIENCE_VOCABULARY, normalizeAmbience } from "./soundDesign";
import { SCRIPT_SCHEMA } from "./writersRoom";

test("ambience: a looser place name maps to the nearest tag instead of silence", () => {
  // Simulation «Мастер волчков»: "courtyard_morning" became "none" and the yard sounded like a vacuum.
  assert.equal(normalizeAmbience("courtyard_morning"), "courtyard");
  assert.equal(normalizeAmbience("Bazaar evening"), "bazaar");
  assert.equal(normalizeAmbience("kitchen"), "home");
  assert.equal(normalizeAmbience("old carpentry workshop"), "workshop");
  assert.equal(normalizeAmbience("toy shop"), "shop");
  assert.equal(normalizeAmbience("двор махалли"), "courtyard");
  assert.equal(normalizeAmbience(""), "none");
  assert.equal(normalizeAmbience("outer space"), "none");
});

test("closed vocabularies are enums in the script schema, so the writer cannot invent a word", () => {
  const props = (SCRIPT_SCHEMA as { properties: Record<string, any> }).properties;
  assert.deepEqual(props.ambience.enum, [...AMBIENCE_VOCABULARY]);
  const scene = props.scenes.items.properties;
  for (const key of ["speechType", "settingSheet", "cutReason"]) {
    assert.ok(Array.isArray(scene[key]?.enum) && scene[key].enum.length > 1, key);
  }
  for (const key of ["shotSize", "recommendedWanMode"]) {
    assert.ok(Array.isArray(scene.shotPlan?.properties?.[key]?.enum), `shotPlan.${key}`);
  }
  assert.ok(Array.isArray(scene.sfxCues.items.properties.tag.enum));
  assert.ok(Array.isArray(props.sceneMaps.items.properties.ambience.enum));
});
