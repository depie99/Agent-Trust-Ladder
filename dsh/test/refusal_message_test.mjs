// Regression tests for the #174 task-class ceiling refusal message: a refusal
// backed by a real ceiling comparison must name the binding task class, its
// ceiling, and the required level, while guardDenial keeps the AtlPolicyError
// shape and preserves explicit alternate codes.
//
// The fixtures are synthetic class names and unequal levels on purpose: the
// formatter is a pure message builder, and unequal levels catch swapped
// labels while the distinct names catch hard-coded classes or levels.
//
// The last two tests drive the real apply()-registered guard callback over
// real policy classes: the generic branch must name the action's class when
// it caps lower, and an unsupported declared class — whose fallback ceiling
// could not support a ceiling message — must keep its own honest reason.
//
// Ported upstream from depie99/atl-marketplace#37 per decision #41 (map #38).
//
// node --test dsh/test/refusal_message_test.mjs   (Node 22, no deps)

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { apply, guardDenial, ceilingRefusalMessage } from "../../plugins/atl-trust-host.mjs";

test("TC-RM-001: the per-path ceiling refusal names the class and both levels", () => {
  const denial = guardDenial(ceilingRefusalMessage("fixture_path", 1, 2));
  assert.equal(denial.reason,
    "ATL's fixture_path ceiling L1 does not delegate this action. This action requires L2.");
  assert.deepEqual(denial.info, { name: "AtlPolicyError", code: "ATL_TOOL_CEILING" });
});

test("TC-RM-002: the generic ceiling refusal names the class and both levels", () => {
  const denial = guardDenial(ceilingRefusalMessage("fixture_general", 0, 1));
  assert.equal(denial.reason,
    "ATL's fixture_general ceiling L0 does not delegate this action. This action requires L1.");
  assert.deepEqual(denial.info, { name: "AtlPolicyError", code: "ATL_TOOL_CEILING" });
});

test("TC-RM-003: a different class stays in the message instead of a hard-coded one", () => {
  const denial = guardDenial(ceilingRefusalMessage("fixture_other", 1, 2));
  assert.equal(denial.reason,
    "ATL's fixture_other ceiling L1 does not delegate this action. This action requires L2.");
  assert.deepEqual(denial.info, { name: "AtlPolicyError", code: "ATL_TOOL_CEILING" });
});

test("TC-RM-004: an explicit alternate code preserves the supplied reason and code", () => {
  const denial = guardDenial("Fixture message.", "FIXTURE_OTHER_CODE");
  assert.equal(denial.reason, "Fixture message.");
  assert.deepEqual(denial.info, { name: "AtlPolicyError", code: "FIXTURE_OTHER_CODE" });
});

// Minimal host-shaped context: the guard callback is captured exactly as the
// host captures it at dispatch time; everything else is inert registration.
function guardCtx() {
  const ctx = {
    listeners: [],
    on(event, handler) { ctx.listeners.push({ event, handler }); return () => {}; },
    commands: { register() { return () => {}; } },
    tools: {
      register() { return () => {}; },
      guard(fn) { ctx.guard = fn; },
    },
    connection: { fetch: { register() { return () => {}; } } },
    effect(fn) { try { return fn(); } catch { return () => {}; } },
    jobs: { start() { return "j1"; }, wait: async () => ({}), get: () => undefined, list: () => [] },
  };
  return ctx;
}

function withWorkspace(config, run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "atl-refusal-"));
  try {
    const ctx = guardCtx();
    apply(ctx, { root: root, ...config });
    assert.ok(ctx.guard, "apply must register the tools.guard callback");
    return run(ctx.guard, {
      agent: { session: { header: { origin: "user", cwd: root } } },
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("the guard names the action's class when it caps lower than the workspace's", () => {
  withWorkspace({ taskClass: "docs_and_examples" }, (guard, { agent }) => {
    const denial = guard({ name: "bash", arguments: { command: "deploy.sh --plan" }, agent });
    assert.equal(denial.reason,
      "ATL's production_ops ceiling L1 does not delegate this action. This action requires L2.");
    assert.deepEqual(denial.info, { name: "AtlPolicyError", code: "ATL_TOOL_CEILING" });
  });
});

test("an unsupported declared task class is denied with its own honest reason", () => {
  withWorkspace({ taskClass: "fixture_unknown" }, (guard, { agent }) => {
    const denial = guard({ name: "bash", arguments: { command: "node script.js" }, agent });
    assert.equal(denial.reason, "ATL does not support the workspace's declared task class fixture_unknown.");
    assert.deepEqual(denial.info, { name: "AtlPolicyError", code: "ATL_TOOL_CEILING" });
  });
});

test("a supported declared class whose ceiling admits the action is not refused", () => {
  withWorkspace({ taskClass: "feature_work" }, (guard, { agent }) => {
    const denial = guard({ name: "bash", arguments: { command: "node script.js" }, agent });
    assert.equal(denial, undefined);
  });
});
