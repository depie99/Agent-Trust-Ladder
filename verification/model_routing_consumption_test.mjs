// config/model-routing.json is a routing input, not display-only: a configured
// slot model is adopted when no explicit provider/model pin exists, while
// automatic model policy and explicit routes still win.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readResourceConfig, routeTask } from "../runtime/lib/resource-policy.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "atl-routing-"));
fs.mkdirSync(path.join(root, "config"), { recursive: true });
fs.writeFileSync(path.join(root, "config", "manager.json"), JSON.stringify({
  version: 1,
  providers: { default: "codex", auth: "subscription" },
}, null, 2));

try {
  // 1. A configured slot model reaches the route.
  fs.writeFileSync(path.join(root, "config", "model-routing.json"), JSON.stringify({ roles: { code: { model: "routed-model" } } }));
  assert.equal(routeTask(readResourceConfig(root), {}, "rowan").model, "routed-model", "the code slot model is adopted by the builder role");

  // 2. The placeholder is not a routing instruction.
  fs.writeFileSync(path.join(root, "config", "model-routing.json"), JSON.stringify({ roles: { code: { model: "configure-me" } } }));
  assert.notEqual(routeTask(readResourceConfig(root), {}, "rowan").model, "configure-me", "the unconfigured placeholder is ignored");

  // 3. An explicit task route wins over the static slot.
  fs.writeFileSync(path.join(root, "config", "model-routing.json"), JSON.stringify({ roles: { code: { model: "routed-model" } } }));
  assert.equal(routeTask(readResourceConfig(root), { provider_route: { model: "explicit-model" } }, "rowan").model, "explicit-model", "an explicit route is preserved");

  // 4. A missing or unreadable routing file leaves the project default alone.
  fs.rmSync(path.join(root, "config", "model-routing.json"));
  assert.ok(routeTask(readResourceConfig(root), {}, "rowan").model, "the project provider still supplies a model");

  console.log("PASS: model-routing.json is consumed by routing, ignores configure-me, and yields to explicit routes");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
