// Host model routing as a first-class provider (#56): detection contracts and
// registry registration, including skip-if-unchanged, credential safety across
// endpoints, and the missing-key limitation.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectHostRelay, ensureHostProvider } from "../plugins/deepseek-host.mjs";
import { loadUserProviders, saveUserProviders, upsertProvider } from "../runtime/lib/userProviders.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "atl-host-provider-"));
process.env.ATL_HOME = path.join(scratch, "home");
const host = { call: async () => { throw new Error("registration must not spawn a CLI"); } };

try {
  // Detection: ctx surface first, env fallback, none.
  assert.deepEqual(
    detectHostRelay({ modelRouting: { list: () => ({ endpoint: "http://127.0.0.1:9/v1", models: ["m1", "m2"] }) } }),
    { endpoint: "http://127.0.0.1:9/v1", models: ["m1", "m2"], key: "", source: "host" },
    "a ctx.modelRouting surface with an endpoint is detected",
  );
  assert.deepEqual(
    detectHostRelay({}, { ATL_HOST_RELAY_URL: " http://relay/v1 ", ATL_HOST_RELAY_MODELS: "a, b,,c" }),
    { endpoint: "http://relay/v1", models: ["a", "b", "c"], key: "", source: "env" },
    "the env contract is the fallback and parses the model list",
  );
  assert.equal(detectHostRelay({}, {}), null, "no surface and no env means no relay");
  assert.equal(detectHostRelay({ modelRouting: { list: () => { throw new Error("boom"); } } }, {}), null, "a throwing ctx surface falls through to env");

  // Registration writes the registry, never argv.
  const report = await ensureHostProvider({}, host, { env: { ATL_HOST_RELAY_URL: "https://relay.example/v1", ATL_HOST_RELAY_KEY: "host-secret", ATL_HOST_RELAY_MODELS: "glm-5.3" } });
  assert.equal(report.hostProvider, "registered");
  const entry = loadUserProviders().providers.host;
  assert.deepEqual(
    { worker: entry.worker, protocol: entry.protocol, wire: entry.wire, base_url: entry.base_url, model: entry.model, models: entry.models },
    { worker: "openai-http", protocol: "openai", wire: "chat-completions", base_url: "https://relay.example/v1", model: "glm-5.3", models: ["glm-5.3"] },
  );
  assert.equal(entry.api_key, "host-secret", "the key is stored in the 0600 registry, not in argv");

  // Unchanged relay: registry is not rewritten (mtime preserved).
  const before = fs.statSync(path.join(process.env.ATL_HOME, "providers.json")).mtimeMs;
  await new Promise(resolve => setTimeout(resolve, 15));
  const again = await ensureHostProvider({}, host, { env: { ATL_HOST_RELAY_URL: "https://relay.example/v1", ATL_HOST_RELAY_KEY: "host-secret", ATL_HOST_RELAY_MODELS: "glm-5.3" } });
  assert.equal(again.hostProvider, "registered");
  assert.equal(fs.statSync(path.join(process.env.ATL_HOME, "providers.json")).mtimeMs, before, "an unchanged relay is a no-op");

  // A changed endpoint never inherits the previous credential.
  const changed = await ensureHostProvider({}, host, { env: { ATL_HOST_RELAY_URL: "https://other.example/v1", ATL_HOST_RELAY_MODELS: "m2" } });
  assert.match(changed.hostProvider, /^unavailable/);
  assert.equal(loadUserProviders().providers.host.base_url, "https://relay.example/v1", "the old registration is untouched");
  assert.equal(loadUserProviders().providers.host.api_key, "host-secret", "the old credential stays with the old endpoint");

  // Loopback without a key uses the documented placeholder and stays local.
  const loopback = await ensureHostProvider({}, host, { env: { ATL_HOST_RELAY_URL: "http://127.0.0.1:4999/v1" } });
  assert.equal(loopback.hostProvider, "registered");
  assert.equal(loadUserProviders().providers.host.api_key, "host-loopback");

  // A non-loopback env URL without a key names the missing variable.
  const noKey = await ensureHostProvider({}, host, { env: { ATL_HOST_RELAY_URL: "https://third.example/v1" } });
  assert.match(noKey.hostProvider, /ATL_HOST_RELAY_KEY/);

  // A host surface key is used directly.
  const surface = await ensureHostProvider({ modelRouting: { list: () => ({ endpoint: "https://surface.example/v1", models: ["s1"], key: "surface-secret" }) } }, host);
  assert.equal(surface.hostProvider, "registered");
  assert.equal(loadUserProviders().providers.host.api_key, "surface-secret");

  // No relay at all is reported, not thrown.
  const none = await ensureHostProvider({}, host, { env: {} });
  assert.match(none.hostProvider, /unavailable/);

  console.log("PASS: host relay detection, registry registration, credential safety, skip-if-unchanged and limitation reporting");
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
