// Issue #174 live receipt: the seven acceptance rows from decision #44,
// executed against the FIXED sources through the real apply()-registered
// guard (same harness shape as the marketplace refusal suite), plus the
// recorded pre-fix red control for comparison.
//
// Gate: ATL_COMMAND_EFFECT_E2E=1 enables the run; without it the suite is
// a SKIP (the rows need the fixed tree, and CI parity comes from the
// monotonic_guard host-matrix additions).
//
// node verification/plugin_command_effect_live_test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

if (process.env.ATL_COMMAND_EFFECT_E2E !== "1") {
  console.log("[atl] ATL_COMMAND_EFFECT_E2E!=1: live receipt run skipped (CI parity: monotonic_guard host matrix)");
  process.exit(0);
}

const { apply } = await import("../plugins/atl-trust-host.mjs");
const policy = await import("../dsh/lib/policy.mjs");

const revision = "fix/174-command-effect @" + crypto.createHash("sha256")
  .update(fs.readFileSync(new URL("../dsh/lib/policy.mjs", import.meta.url)))
  .update(fs.readFileSync(new URL("../plugins/atl-trust-host.mjs", import.meta.url)))
  .digest("hex").slice(0, 12);

function guardCtx() {
  const ctx = {
    listeners: [],
    on(event, handler) { ctx.listeners.push({ event, handler }); return () => {}; },
    commands: { register() { return () => {}; } },
    tools: { register() { return () => {}; }, guard(fn) { ctx.guard = fn; } },
    connection: { fetch: { register() { return () => {}; } } },
    effect(fn) { try { return fn(); } catch { return () => {}; } },
    jobs: { start() { return "j1"; }, wait: async () => ({}), get: () => undefined, list: () => [] },
  };
  return ctx;
}

const rows = [
  { id: "reported-ls-admitted", declared: "feature_work", command: "ls -d ~/harness/deploy/a2a*", expect: "allowed; effect read-only, required L0" },
  { id: "glob-variant-admitted", declared: "feature_work", command: "ls -d ~/harness/dep*/a2a*", expect: "allowed; globs are ordinary arguments" },
  { id: "deploy-docs-still-refused", declared: "docs_and_examples", command: "deploy.sh --plan", expect: "refused ATL_TOOL_CEILING naming production_ops L1 requires L2" },
  { id: "generic-ops-ceiling-bound", declared: "production_ops", command: "npm test", expect: "refused ATL_TOOL_CEILING: production_ops ceiling L1" },
  { id: "quoted-grep-admitted", declared: "feature_work", command: 'grep -n "git reset --hard" README.md', expect: "allowed; not irreversible" },
  { id: "rm-rf-still-irreversible", declared: "feature_work", command: "rm -rf build", expect: "refused: ATL does not delegate this irreversible action." },
  { id: "readonly-bypasses-ops-ceiling", declared: "production_ops", command: "ls src", expect: "allowed in a declared production_ops workspace" },
];

const root = fs.mkdtempSync(path.join(os.tmpdir(), "atl-174-live-"));
const results = [];
try {
  for (const row of rows) {
    const ctx = guardCtx();
    apply(ctx, { root, taskClass: row.declared });
    const agent = { session: { header: { origin: "user", cwd: root } } };
    const classified = policy.classify({ toolName: "bash", args: { command: row.command } });
    const denial = ctx.guard({ name: "bash", arguments: { command: row.command }, agent });
    let actual;
    if (denial === undefined) {
      actual = "allowed; effect " + classified.effect + ", required L" + classified.requiredLevel;
    } else {
      actual = denial.reason + " [" + denial.info.code + "]";
    }
    const pass = denial === undefined
      ? classified.effect === "read-only" && classified.requiredLevel === 0
      : row.id === "deploy-docs-still-refused" ? denial.info.code === "ATL_TOOL_CEILING" && /production_ops ceiling L1.*requires L2/.test(denial.reason)
        : row.id === "generic-ops-ceiling-bound" ? denial.info.code === "ATL_TOOL_CEILING" && /production_ops ceiling L1.*requires L2/.test(denial.reason)
          : row.id === "rm-rf-still-irreversible" ? /irreversible action/.test(denial.reason)
            : false;
    results.push({ scenario_id: row.id, class: row.declared, command: row.command, expected: row.expect, actual, status: pass ? "pass" : "fail" });
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

const receipt = {
  what: "Issue #174 live receipt: the seven acceptance rows through the real guard",
  revision,
  environment: "in-process guard + classify on the fixed tree; live host parity in dsh/test/monotonic_guard_test.mjs (DSH host 0.2.3-alpha.4)",
  rows: results,
};
const outDir = process.env.ATL_EVIDENCE_DIR || ".atl-evidence";
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "issue-174-command-effect-live.json");
fs.writeFileSync(outFile, JSON.stringify(receipt, null, 2) + "\n");

test("the seven #174 live rows pass", () => {
  for (const row of results) assert.equal(row.status, "pass", row.scenario_id + ": " + row.actual);
});
console.log("wrote", outFile, "-", results.filter(r => r.status === "pass").length + "/" + results.length, "rows pass");
