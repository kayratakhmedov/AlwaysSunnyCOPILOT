import { test } from "node:test";
import assert from "node:assert/strict";
import { applyProxyKeys, PROXY_KEY_STANDIN } from "./proxyKeys";

test("proxy keys: stand-ins only when asked and only for missing keys; a real key is never replaced", () => {
  const off: NodeJS.ProcessEnv = {};
  assert.deepEqual(applyProxyKeys(off, []), []);
  assert.equal(off.GEMINI_API_KEY, undefined);

  const env: NodeJS.ProcessEnv = { STUDIO_PROXY_KEYS: "1", WAVESPEED_API_KEY: "real" };
  assert.deepEqual(applyProxyKeys(env, []), ["GEMINI_API_KEY", "AZURE_SPEECH_KEY"]);
  assert.equal(env.WAVESPEED_API_KEY, "real");
  assert.equal(env.GEMINI_API_KEY, PROXY_KEY_STANDIN);
  assert.equal(env.AZURE_SPEECH_REGION, "switzerlandwest");

  const tool: NodeJS.ProcessEnv = {};
  assert.deepEqual(applyProxyKeys(tool, ["node", "x", "--proxy-keys"]), ["WAVESPEED_API_KEY", "GEMINI_API_KEY", "AZURE_SPEECH_KEY"]);
});

test("proxy keys: a Claude Code cloud session turns them on by itself; off wins", () => {
  const cloud: NodeJS.ProcessEnv = { CCR_AGENT_PROXY_ENABLED: "1", HTTPS_PROXY: "http://127.0.0.1:1" };
  assert.deepEqual(applyProxyKeys(cloud, []), ["WAVESPEED_API_KEY", "GEMINI_API_KEY", "AZURE_SPEECH_KEY"]);
  const off: NodeJS.ProcessEnv = { CCR_AGENT_PROXY_ENABLED: "1", HTTPS_PROXY: "http://127.0.0.1:1", STUDIO_PROXY_KEYS: "off" };
  assert.deepEqual(applyProxyKeys(off, []), []);
});
