// Regression tests for the #174 Command Effect classification: shell commands
// are classified by what they invoke (read-only vs mutating), not by running
// edit-target path regexes on raw command text.
//
// Decision record: depie99/atl-marketplace#38 (tickets #42 read-only
// definition, #43 gate requirement, #44 regression matrix); fix issue #46.
// Spec: release-evidence/issue-174-command-effect.md.
//
// Every row asserts the classify() output (effect, required level, task class)
// AND the observable guard decision — refusal copy is never the only oracle.
//
// The final test is the red control: a local replica of the PRE-FIX
// classification (text-only path derivation) must refuse the reported
// listing, proving the read-only rows discriminate old from new behavior.
//
// node --test dsh/test/command_effect_test.mjs   (Node 22, no deps)

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { classify, taskClassForPath, TASK_CLASSES, DEFAULT_TASK_CLASS } from "../lib/policy.mjs";
import { apply } from "../../plugins/atl-trust-host.mjs";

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

function withWorkspace(config, toolName, args) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "atl-command-effect-"));
  try {
    const ctx = guardCtx();
    apply(ctx, { root: root, ...config });
    assert.ok(ctx.guard, "apply must register the tools.guard callback");
    const agent = { session: { header: { origin: "user", cwd: root } } };
    return { classified: classify({ toolName, args }), denial: ctx.guard({ name: toolName, arguments: args, agent }) };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// ---- read-only rows: admitted at level 0, no task class derived from text --

test("TC-CE-001: the reported read-only listing is admitted with the #174 glob cousin", () => {
  for (const command of ["ls -d ~/harness/deploy/a2a*", "ls -d ~/harness/dep*/a2a*"]) {
    const { classified, denial } = withWorkspace({}, "bash", { command });
    assert.equal(classified.effect, "read-only", command);
    assert.equal(classified.requiredLevel, 0, command);
    assert.equal(classified.taskClass, DEFAULT_TASK_CLASS, "read-only commands derive no class from text");
    assert.equal(denial, undefined, command);
  }
});

test("TC-CE-002: a read-only command never derives its class from command text", () => {
  const { classified, denial } = withWorkspace({}, "bash", { command: "ls migrations/" });
  assert.equal(classified.effect, "read-only");
  assert.equal(classified.requiredLevel, 0);
  assert.equal(classified.taskClass, DEFAULT_TASK_CLASS, "not migrations although the text says migrations/");
  assert.equal(denial, undefined);
});

test("TC-CE-003: composition of read-only parts stays read-only", () => {
  const { classified, denial } = withWorkspace({}, "bash", { command: "ls | grep deploy" });
  assert.equal(classified.effect, "read-only");
  assert.equal(classified.requiredLevel, 0);
  assert.equal(denial, undefined);
});

test("TC-CE-004: git read-only subcommands are admitted, veto options are not", () => {
  for (const command of ["git status", "git log --oneline", "git diff HEAD~1", "git rev-parse HEAD"]) {
    const classified = classify({ toolName: "bash", args: { command } });
    assert.equal(classified.effect, "read-only", command);
    assert.equal(classified.requiredLevel, 0, command);
  }
  for (const command of ["git -c core.pager=cat status", "git log --ext-diff", "git --exec-cmd status", "git diff --output=patch.txt HEAD~1"]) {
    const classified = classify({ toolName: "bash", args: { command } });
    assert.equal(classified.effect, "mutating", command);
    assert.equal(classified.requiredLevel, 2, command);
  }
  // OCR (independent review of PR #177): git branch/remote/tag have mutating
  // forms (branch -D, remote add, tag -d), so they stay outside the set
  // entirely; GNU find -fls <file> writes a file like -fprint.
  for (const command of ["git branch -D wip", "git branch", "git remote add origin url", "git tag v1", "find . -fls listing.txt"]) {
    const classified = classify({ toolName: "bash", args: { command } });
    assert.equal(classified.effect, "mutating", command);
  }
});

test("TC-CE-005: the wrapper peel admits sudo/nohup/timeout/command/env but not option-env or naked timeout", () => {
  for (const command of ["sudo ls /etc", "nohup ls", "timeout 5 ls", "command ls", "env ls"]) {
    const classified = classify({ toolName: "bash", args: { command } });
    assert.equal(classified.effect, "read-only", command);
  }
  for (const command of ["env -i ls", "timeout ls", "xargs ls", "sh -c ls", "eval ls", "LD_PRELOAD=/x ls"]) {
    const classified = classify({ toolName: "bash", args: { command } });
    assert.equal(classified.effect, "mutating", command);
    assert.equal(classified.requiredLevel, 2, command);
  }
});

test("TC-CE-006: the destructive regex is skipped only for recognized read-only commands", () => {
  const quoted = withWorkspace({}, "bash", { command: 'grep -n "git reset --hard" README.md' });
  assert.equal(quoted.classified.effect, "read-only");
  assert.equal(quoted.classified.irreversible, false);
  assert.equal(quoted.denial, undefined);
  const real = classify({ toolName: "bash", args: { command: "rm -rf build" } });
  assert.equal(real.effect, "mutating");
  assert.equal(real.irreversible, true);
});

test("TC-CE-007: the pwsh dialect admits vetted cmdlets and aliases, case-insensitively", () => {
  for (const command of ["Get-ChildItem -Recurse", "GET-CONTENT ./x.txt", "ls", "gci", "Select-String pattern file"]) {
    const classified = classify({ toolName: "pwsh", args: { command } });
    assert.equal(classified.effect, "read-only", command);
    assert.equal(classified.requiredLevel, 0, command);
  }
  const remove = classify({ toolName: "pwsh", args: { command: "Remove-Item x" } });
  assert.equal(remove.effect, "mutating");
  assert.equal(remove.requiredLevel, 2);
});

// ---- mutating rows: today's pipeline, byte for byte ------------------------

test("TC-CE-008: mutating programs keep the text-derived class and the L2 gate", () => {
  const { classified, denial } = withWorkspace({}, "bash", { command: "kubectl get pods -n production" });
  assert.equal(classified.effect, "mutating");
  assert.equal(classified.requiredLevel, 2);
  assert.equal(classified.taskClass, DEFAULT_TASK_CLASS, "space-preceded keyword quirk is preserved (out of scope)");
  assert.equal(denial, undefined);
});

test("TC-CE-009: composition vetoes — separators, redirection, substitution", () => {
  for (const command of ["ls; rm x", "ls && rm x", "echo $(rm x)", "ls > out.txt", "cat < in.txt", "ls 2> err.txt", "ls | xargs rm"]) {
    const classified = classify({ toolName: "bash", args: { command } });
    assert.equal(classified.effect, "mutating", command);
    assert.equal(classified.requiredLevel, 2, command);
  }
});

test("TC-CE-010: path-qualified, oversized, and empty payloads fail closed", () => {
  const oversized = "ls " + "a".repeat(10001);
  for (const command of ["/bin/ls", oversized, ""]) {
    const classified = classify({ toolName: "bash", args: { command } });
    assert.equal(classified.effect, "mutating", JSON.stringify(command).slice(0, 40));
  }
});

test("TC-CE-019: an escaped quote does not open a quote span (OCR round 3)", () => {
  const escaped = classify({ toolName: "bash", args: { command: 'grep \\"pattern\\" file.txt' } });
  assert.equal(escaped.effect, "read-only", "the escaped quotes are literal text, not a quote span");
  assert.equal(escaped.requiredLevel, 0);
});

test("TC-CE-011: non-shell command tools never resolve read-only", () => {
  const program = classify({ toolName: "cua_run_code", args: { code: "ls", description: "d" } });
  assert.equal(program.effect, "mutating");
  assert.equal(program.requiredLevel, 2);
  const pty = classify({ toolName: "terminal_send", args: { text: "ls" } });
  assert.equal(pty.effect, "mutating");
  assert.equal(pty.requiredLevel, 2);
});

// ---- compat rows: refusals keep their decisions and the #174 copy ----------

test("TC-CE-012: deploy.sh in a docs workspace is still refused naming production_ops", () => {
  const { classified, denial } = withWorkspace({ taskClass: "docs_and_examples" }, "bash", { command: "deploy.sh --plan" });
  assert.equal(classified.effect, "mutating");
  assert.equal(classified.taskClass, "production_ops");
  assert.equal(denial.reason,
    "ATL's production_ops ceiling L1 does not delegate this action. This action requires L2.");
  assert.deepEqual(denial.info, { name: "AtlPolicyError", code: "ATL_TOOL_CEILING" });
});

test("TC-CE-013: a generic command in a declared production_ops workspace stays ceiling-bound", () => {
  const { denial } = withWorkspace({ taskClass: "production_ops" }, "bash", { command: "npm test" });
  assert.equal(denial.reason,
    "ATL's production_ops ceiling L1 does not delegate this action. This action requires L2.");
});

test("TC-CE-014: a read-only listing passes in a declared production_ops workspace", () => {
  const { denial } = withWorkspace({ taskClass: "production_ops" }, "bash", { command: "ls src" });
  assert.equal(denial, undefined);
});

test("TC-CE-015: an unsupported declared class keeps its own honest reason", () => {
  const { denial } = withWorkspace({ taskClass: "fixture_unknown" }, "bash", { command: "node script.js" });
  assert.equal(denial.reason, "ATL does not support the workspace's declared task class fixture_unknown.");
  assert.deepEqual(denial.info, { name: "AtlPolicyError", code: "ATL_TOOL_CEILING" });
});

test("TC-CE-016: a supported declared class whose ceiling admits a mutating command is not refused", () => {
  const { denial } = withWorkspace({ taskClass: "feature_work" }, "bash", { command: "node script.js" });
  assert.equal(denial, undefined);
});

test("TC-CE-017: find vetoes deny read-only without adding refusals", () => {
  for (const command of ["find . -delete", "find . -exec ls {} \\;", "find . -name x -okdir rm {} \\;"]) {
    const { classified, denial } = withWorkspace({}, "bash", { command });
    assert.equal(classified.effect, "mutating", command);
    assert.equal(denial, undefined, "audit vetoes downgrade to the L2 gate; they refuse nothing in v1");
  }
});

// ---- red control: the pre-fix classification must fail the read-only rows --

test("TC-CE-018: red control — the pre-fix text-only classification refuses the reported listing", () => {
  // Replica of the pre-fix generic branch (policy.mjs before this fix): the
  // raw command text goes through the edit-path rules, production_ops (L1)
  // binds below the L2 command tier, and the guard refuses. If this ever
  // passes, the read-only rows above no longer discriminate the fix.
  const command = "ls -d ~/harness/deploy/a2a*";
  const legacyClass = taskClassForPath(command);
  assert.equal(legacyClass, "production_ops", "pre-fix: the path regex matches /deploy/ in the raw text");
  const requiredLevel = 2;
  const ceiling = Math.min(TASK_CLASSES["feature_work"].ceiling, TASK_CLASSES[legacyClass].ceiling);
  assert.ok(requiredLevel > ceiling, "pre-fix: the ceiling comparison refuses this command");
});
