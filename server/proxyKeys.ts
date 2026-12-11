// Keys in a Claude Code cloud session live in the session's network proxy,
// not in the process: the proxy adds the real key to every request to
// api.wavespeed.ai, generativelanguage.googleapis.com and the Azure speech
// host. The studio decides whether a service is there by its variable, so
// without a stand-in it thinks Gemini, WaveSpeed or Azure are missing.
//
// In a cloud session (CCR_AGENT_PROXY_ENABLED) this happens by itself; also
// STUDIO_PROXY_KEYS=1 or --proxy-keys; STUDIO_PROXY_KEYS=off turns it off.
// A stand-in goes into each missing variable; the proxy replaces it on the way out.
// One place for the server and every tool (each tool used to copy this).
// Elsewhere (a laptop, Codespaces) real keys are set and nothing changes.
export const PROXY_KEY_NAMES = ["WAVESPEED_API_KEY", "GEMINI_API_KEY", "AZURE_SPEECH_KEY"] as const;
export const PROXY_KEY_STANDIN = "proxy-injected";

/** A Claude Code cloud session: its agent proxy holds the keys. */
export function inCloudProxySession(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(1|true)$/i.test(env.CCR_AGENT_PROXY_ENABLED?.trim() ?? "") && Boolean(env.HTTPS_PROXY || env.https_proxy);
}

export function proxyKeysWanted(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv): boolean {
  if (/^(0|off|false|no)$/i.test(env.STUDIO_PROXY_KEYS?.trim() ?? "")) return false;
  return argv.includes("--proxy-keys") || /^(1|on|true|yes)$/i.test(env.STUDIO_PROXY_KEYS?.trim() ?? "") || inCloudProxySession(env);
}

/**
 * Node's fetch goes through HTTPS_PROXY only when NODE_USE_ENV_PROXY=1 is set
 * at start; without it the proxy never sees the request and adds no key
 * (Gemini answers 400). In a cloud session the process starts itself again
 * with it. Returns true when the caller should stop: the child runs instead.
 */
export async function ensureProxyRuntime(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!inCloudProxySession(env) || env.NODE_USE_ENV_PROXY === "1" || env.STUDIO_PROXY_KEYS === "off") return false;
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit", env: { ...env, NODE_USE_ENV_PROXY: "1" } });
  // Stopping the parent stops the studio too (no orphan holding port 3000).
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => child.kill(sig));
  const code: number = await new Promise((resolve) => child.on("exit", (c, sig) => resolve(c ?? (sig ? 1 : 0))));
  process.exit(code);
}

/** Fills the missing key variables with the stand-in; returns their names (never values). */
export function applyProxyKeys(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv): string[] {
  if (!proxyKeysWanted(env, argv)) return [];
  const set: string[] = [];
  for (const name of PROXY_KEY_NAMES) {
    if (!env[name]?.trim()) {
      env[name] = PROXY_KEY_STANDIN;
      set.push(name);
    }
  }
  // The Azure key is useless without its region; the studio's resource is in switzerlandwest.
  if (set.includes("AZURE_SPEECH_KEY") && !env.AZURE_SPEECH_REGION?.trim()) env.AZURE_SPEECH_REGION = "switzerlandwest";
  return set;
}
