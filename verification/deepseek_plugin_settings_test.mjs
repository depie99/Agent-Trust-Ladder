// depie99/atl-marketplace#13: the default workspace is chosen on the host's
// bundle page from the host registry, stored beside the ATL home, applied on
// the next open, and never written to the retired ~/.atl/workspace.json.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { registerDeepSeekPanel } from "../plugins/deepseek-panel.mjs";
import { ensureHostProvider } from "../plugins/deepseek-host.mjs";
import { loadUserProviders } from "../runtime/lib/userProviders.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "atl-dsh-settings-"));
process.env.ATL_HOME = path.join(scratch, "home");
const projectA = path.join(scratch, "repo-a");
const projectB = path.join(scratch, "repo-b");
fs.mkdirSync(projectA, { recursive: true });
fs.mkdirSync(projectB, { recursive: true });

const routes = new Map();
const opened = [];
const integrationReport = {};
const registry = {
  list: async () => [{ path: projectA, title: "Repo A" }, { path: projectB, title: "Repo B" }],
  resolveByPath: async value => [projectA, projectB].includes(value) ? { path: value } : null,
};
const ctx = {
  effect: () => {},
  connection: { fetch: { register: ({ path: route, methods, fetch }) => routes.set(`${methods.join(",")} ${route}`, { methods, fetch }) } },
  workspaceRegistry: registry,
  modelRouting: { list: () => ({ endpoint: "http://127.0.0.1:4999/v1", models: ["host-model"], key: "relay-key" }) },
};
const server = createServer((request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "atl_owner=test; Path=/" });
  response.end("<!doctype html><title>ATL</title>");
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const host = {
  serverGeneration: 1,
  async openPanel(project) { opened.push(project); return { project, url: `${origin}/`, origin }; },
  async call() { return { status: "completed", stdout: "ok" }; },
};

function route(method, urlPath) {
  for (const [key, entry] of routes) {
    const [methods, pathName] = key.split(" ");
    if (pathName === urlPath && methods.split(",").includes(method)) return entry.fetch;
  }
  assert.fail(`route ${method} ${urlPath} must be registered`);
}
const get = urlPath => route("GET", urlPath)(new Request(`http://host${urlPath}`, { method: "GET" }));
const post = (urlPath, body = {}) => route("POST", urlPath)(new Request(`http://host${urlPath}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

try {
  registerDeepSeekPanel(ctx, host, ctx, integrationReport);

  // 1. The config page sees the host registry, and every optional surface is off.
  const initial = await (await get("/api/atl/settings")).json();
  assert.deepEqual(initial.workspaces.map(row => row.path).sort(), [projectA, projectB].sort());
  assert.equal(initial.defaultWorkspace, "");
  assert.deepEqual(initial.surfaces, { controlPlane: false, tasksTab: false, sendToAtl: false, approvalCard: false }, "no ATL surface is on by default");

  // 2. Only a registered workspace can be saved.
  const bad = await post("/api/atl/settings", { defaultWorkspace: path.join(scratch, "nope") });
  assert.equal(bad.status, 400, "an unregistered workspace is refused");

  // 3. The setting persists beside the ATL home, not in workspace.json.
  const saved = await post("/api/atl/settings", { defaultWorkspace: projectB });
  assert.equal(saved.status, 200);
  const stored = JSON.parse(fs.readFileSync(path.join(process.env.ATL_HOME, "dsh-plugin.json"), "utf8"));
  assert.equal(stored.defaultWorkspace, projectB);
  assert.equal(fs.existsSync(path.join(process.env.ATL_HOME, "workspace.json")), false, "the retired workspace record must not be written");

  // 3b. Surfaces are opt-in, sanitized, and a workspace save does not wipe them.
  const enabled = await post("/api/atl/settings", { surfaces: { controlPlane: true, bogus: true } });
  assert.equal(enabled.status, 200);
  const enabledSurfaces = (await (await get("/api/atl/settings")).json()).surfaces;
  assert.deepEqual(enabledSurfaces, { controlPlane: true, tasksTab: false, sendToAtl: false, approvalCard: false }, "only known surfaces persist and only explicit true enables one");
  const afterWorkspaceSave = await post("/api/atl/settings", { defaultWorkspace: projectB });
  assert.equal(afterWorkspaceSave.status, 200);
  const surfacesKept = (await (await get("/api/atl/settings")).json()).surfaces;
  assert.equal(surfacesKept.controlPlane, true, "saving the workspace keeps the surface choices");
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.ATL_HOME, "dsh-plugin.json"), "utf8")).surfaces.controlPlane, true, "surfaces are stored beside the ATL home");

  // 4. The next open uses it even though the registry lists another first.
  const openedResponse = await (await post("/api/atl/open", {})).json();
  assert.equal(openedResponse.project, projectB);
  assert.deepEqual(opened, [projectB]);

  // 5. A workspace deleted after saving degrades to the host registry.
  fs.rmSync(projectB, { recursive: true, force: true });
  assert.equal(await (await get("/api/atl/settings")).json().then(body => body.defaultWorkspace), projectB);

  // 6. The host relay registers as a planning provider through the registry.
  const report = await ensureHostProvider({ ...ctx, modelRouting: { list: () => ({ endpoint: "http://127.0.0.1:4999/v1", models: ["host-model"], key: "relay-key" }) } });
  assert.equal(report.hostProvider, "registered");
  const hostProvider = loadUserProviders().providers.host;
  assert.equal(hostProvider.worker, "openai-http");
  assert.equal(hostProvider.wire, "chat-completions");
  assert.equal(hostProvider.api_key, "relay-key");
  assert.equal(hostProvider.model, "host-model");

  console.log("PASS: plugin settings — host-registry workspace, atomic setting, no workspace.json, host provider registration");
} finally {
  server.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
