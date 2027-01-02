// Tests for the ATL engine (P2): classify, earnedRung, the gate waterfall
// decisions (S1 allow-without-card, S2 ask), recheck jobs, fail-quiet, and the
// deps.runRecheck / options.verify seams the conformance harness uses.
//
// node --test Agent-Trust-Ladder/dsh/test/engine_test.mjs   (Node 22, no deps)

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { EVIDENCE_QUESTIONS, openLedger } from "../lib/ledger.mjs";
import {
  JOB_KIND,
  classify,
  earnedRung,
  evaluateGate,
  openSessionLedger,
  recordSelection,
  recheckLabel,
  runRecheck,
  startRecheck,
} from "../lib/engine.mjs";
import { computeSnapshot } from "../lib/store.mjs";
import { policy } from "../lib/engine.mjs";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 4, 12, 0, 0);

function mkRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "atl-p2-engine-"));
}

function cleanup(root) {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (error) { /* best effort */ }
}

async function seed(options) {
  const opts = options && typeof options === "object" ? options : {};
  const root = opts.root;
  const now = Number.isFinite(opts.now) ? opts.now : T0;
  const ledger = openLedger({ root: root, now: function () { return now; }, ttlMs: 7 * DAY });
  const item = opts.item || "T-002";
  await ledger.setRung({
    item: item,
    rung: opts.rung === undefined ? "L3" : opts.rung,
    by: opts.by || "Rowan",
    title: opts.title || "runtime/forms/**",
  });
  const answers = Number.isInteger(opts.answers) ? opts.answers : EVIDENCE_QUESTIONS.length;
  for (let i = 0; i < answers; i += 1) {
    await ledger.recordEvidence({
      item: item,
      question: EVIDENCE_QUESTIONS[i],
      answer: "evidence answer " + i,
      artifact: ["evidence/" + i + ".md"],
      treeHash: null,
    });
  }
  return ledger;
}

function fakeJobs() {
  const specs = [];
  return {
    specs: specs,
    start: function (spec) {
      const row = { spec: spec, id: "job-" + String(specs.length + 1), progress: [], hooks: null };
      specs.push(row);
      const job = {
        id: row.id,
        append: function () {},
        updateProgress: function (line) { row.progress.push(line); },
      };
      row.hooks = spec.run(job);
      return row.id;
    },
    wait: async function (id) {
      const row = specs.find(function (candidate) { return candidate.id === id; });
      const outcome = await row.hooks.done;
      return { id: id, status: outcome.status, progress: row.progress[row.progress.length - 1] };
    },
    get: function (id) {
      const row = specs.find(function (candidate) { return candidate.id === id; });
      if (!row) return undefined;
      return { id: id, status: "running", progress: row.progress[row.progress.length - 1] };
    },
    list: function () { return specs.map(function (row) { return { id: row.id, status: "running" }; }); },
  };
}

test("classify maps write/edit tools to an editable action that needs L3", function () {
  const write = classify({ toolName: "write", args: { file_path: "src/app.js" } });
  assert.equal(write.action, "edit");
  assert.equal(write.requiredLevel, 3);
  assert.equal(write.path, "src/app.js");
  assert.equal(write.taskClass, "feature_work");

  const edit = classify({ toolName: "edit", args: { path: "docs/readme.md" } });
  assert.equal(edit.action, "edit");
  assert.equal(edit.taskClass, "docs_and_examples");

  const read = classify({ toolName: "read", args: { file_path: "src/app.js" } });
  assert.equal(read.action, "read");
  assert.equal(read.requiredLevel, 0);

  const bash = classify({ toolName: "bash", args: { command: "node --test" } });
  assert.equal(bash.action, "command");
  assert.equal(bash.requiredLevel, 2);

  const migrations = classify({ toolName: "write", args: { file_path: "db/migrations/001.sql" } });
  assert.equal(migrations.taskClass, "migrations");
  const auth = classify({ toolName: "write", args: { file_path: "src/auth/login.js" } });
  assert.equal(auth.taskClass, "auth_payments_privacy");

  const destructive = classify({ toolName: "bash", args: { command: "git push --force origin main" } });
  assert.equal(destructive.irreversible, true);

  // Hosts that apply patches pass the change as text: the gate must name the
  // file (not "the workspace") and classify it by that path.
  const patch = classify({
    toolName: "apply_patch",
    args: { input: "*** Begin Patch\n*** Update File: src/slug.mjs\n@@\n-x\n+y\n*** End Patch" },
  });
  assert.equal(patch.action, "edit");
  assert.equal(patch.path, "src/slug.mjs");
  assert.equal(patch.taskClass, "feature_work");

  const unified = classify({
    toolName: "apply_patch",
    args: { patch: "diff --git a/db/migrations/001.sql b/db/migrations/001.sql\n--- a/db/migrations/001.sql\n+++ b/db/migrations/001.sql" },
  });
  assert.equal(unified.path, "db/migrations/001.sql");
  assert.equal(unified.taskClass, "migrations");
});

test("policy rungFor caps stale evidence at L2 (freshness) and keeps fresh L3", function () {
  const fresh = policy.rungFor({ record: { rung: "L3" }, status: "verified" });
  assert.equal(fresh.level, 3);
  assert.equal(fresh.cap, "class");
  assert.equal(fresh.label, "L3");

  const stale = policy.rungFor({ record: { rung: "L3" }, status: "stale" });
  assert.equal(stale.level, 2);
  assert.equal(stale.cap, "freshness");
  assert.match(stale.boundBy, /freshness/);

  const failed = policy.rungFor({ record: { rung: "L3" }, status: "failed" });
  assert.equal(failed.level, 2);
  assert.equal(failed.cap, "freshness");

  const none = policy.rungFor({ record: null, status: "none" });
  assert.equal(none.level, 0);

  const irreversible = policy.rungFor({ record: { rung: "L3" }, status: "verified", irreversible: true });
  assert.equal(irreversible.level, 1);
  assert.equal(irreversible.cap, "irreversibility");

  const selfAttested = policy.rungFor({ record: { rung: "L3" }, status: "verified", selfAttested: true });
  assert.equal(selfAttested.level, 2);
  assert.equal(selfAttested.cap, "self-attested");
  assert.match(selfAttested.boundBy, /self-attested/);

  const backed = policy.rungFor({ record: { rung: "L3" }, status: "verified" });
  assert.equal(backed.level, 3, "without the flag the verified evidence keeps the class ceiling");
});

test("earnedRung(item, snapshot) uses the ledger assessment and the freshness cap", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: T0 + 8 * DAY });
    const ledger = openLedger({ root: root, now: function () { return T0; }, ttlMs: 7 * DAY });
    const record = ledger.read().state.items["T-002"];
    const rung = earnedRung(record, snapshot);
    assert.equal(rung.level, 2);
    assert.equal(rung.cap, "freshness");
    assert.match(rung.boundBy, /stale evidence/);
  } finally {
    cleanup(root);
  }
});

test("S1: stale receipt, recheck passes, rung covers the edit -> allow with NO card and one job", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const jobs = fakeJobs();
    const decision = await evaluateGate({
      toolName: "write",
      args: { file_path: "src/app.js" },
      root: root,
      sessionId: "s1",
      now: T0 + 8 * DAY,
      ctx: { jobs: jobs },
      deps: { verify: async function () { return { ok: true }; } },
    });
    assert.deepEqual(decision, { kind: "allow" });
    assert.equal(jobs.specs.length, 1, "exactly one recheck job per call");
    assert.equal(jobs.specs[0].spec.kind, JOB_KIND);
    assert.equal(jobs.specs[0].spec.label, recheckLabel("T-002"));
    assert.ok(
      jobs.specs[0].progress.includes("atl verify T-002 \u00b7 61%"),
      "the JobHandle progress line is the R19 string: " + JSON.stringify(jobs.specs[0].progress),
    );
    const ledger = openLedger({ root: root, now: function () { return T0 + 8 * DAY; }, ttlMs: 7 * DAY });
    const log = await ledger.log();
    const starts = log.filter(function (event) { return event.type === "recheck-start"; });
    const ends = log.filter(function (event) { return event.type === "recheck-end"; });
    assert.equal(starts.length, 1);
    assert.equal(ends.length, 1);
    assert.equal(ends[0].payload.ok, true);
    assert.equal(ends[0].payload.verified, true, "a verifier-backed recheck stamps its receipt");
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: T0 + 8 * DAY });
    assert.equal(snapshot.verdict.status, "verified");
    assert.equal(snapshot.rung.level, 3);
  } finally {
    cleanup(root);
  }
});

test("S2: stale receipt, recheck fails (missing evidence) -> ask with localized displayReason", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root, answers: 2 });
    const jobs = fakeJobs();
    const decision = await evaluateGate({
      toolName: "write",
      args: { file_path: "src/app.js" },
      root: root,
      sessionId: "s1",
      now: T0 + 8 * DAY,
      ctx: { jobs: jobs },
    });
    assert.equal(decision.kind, "ask");
    assert.equal(typeof decision.reason, "string");
    assert.ok(decision.displayReason && typeof decision.displayReason === "object");
    assert.equal(typeof decision.displayReason.en, "string");
    assert.match(decision.displayReason.en, /Needs L3/);
    assert.match(decision.reason, /Rowan/);
    // P6: the reason names what was held, what is missing, and what unblocks it.
    assert.match(decision.reason, /^Held: /);
    assert.match(decision.reason, /Missing: /);
    assert.match(decision.reason, /Unblock: /);
    assert.match(decision.reason, /last recheck failed: missing evidence/);
    assert.match(decision.reason, /missing evidence/);
    assert.equal(jobs.specs.length, 1);
  } finally {
    cleanup(root);
  }
});

test("below/at the earned rung, and non-edit calls, return undefined (host flow unchanged)", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root }); // fresh L3 evidence
    // Self-recorded prose is self-attested: it caps at L2, so the edit asks
    // (see the self-attested tests below) while reads and non-destructive
    // commands at the L2 tier still pass through.
    const readTool = await evaluateGate({
      toolName: "read",
      args: { file_path: "src/app.js" },
      root: root,
      sessionId: "s1",
      now: T0 + 100 * DAY,
    });
    assert.equal(readTool, undefined);

    const commandTool = await evaluateGate({
      toolName: "bash",
      args: { command: "node --test" },
      root: root,
      sessionId: "s1",
      now: T0 + 100 * DAY,
    });
    assert.equal(commandTool, undefined);
  } finally {
    cleanup(root);
  }
});

test("fail quiet: missing ledger, corrupt ledger, and engine exceptions return undefined", async function () {
  const empty = mkRoot();
  const corrupt = mkRoot();
  try {
    assert.equal(await evaluateGate({
      toolName: "write",
      args: { file_path: "src/app.js" },
      root: empty,
      sessionId: "s1",
      now: T0,
    }), undefined);

    fs.mkdirSync(path.join(corrupt, ".trust", "manager"), { recursive: true });
    fs.writeFileSync(path.join(corrupt, ".trust", "manager", "state.json"), "{not json");
    assert.equal(await evaluateGate({
      toolName: "write",
      args: { file_path: "src/app.js" },
      root: corrupt,
      sessionId: "s1",
      now: T0,
    }), undefined);

    const throwingArgs = {};
    Object.defineProperty(throwingArgs, "file_path", { get: function () { throw new Error("boom"); } });
    await seed({ root: empty, now: T0 });
    assert.equal(await evaluateGate({
      toolName: "write",
      args: throwingArgs,
      root: empty,
      sessionId: "s1",
      now: T0,
    }), undefined);
  } finally {
    cleanup(empty);
    cleanup(corrupt);
  }
});

test("deps.runRecheck seam replaces the recheck and can return a verdict or a decision", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const calls = [];
    const allow = await evaluateGate({
      toolName: "edit",
      args: { file_path: "src/app.js" },
      root: root,
      sessionId: "s1",
      now: T0 + 8 * DAY,
      deps: {
        runRecheck: async function (request) {
          calls.push(request);
          return { ok: true, treeHash: "a".repeat(40), earnedLevel: 3 };
        },
      },
    });
    assert.deepEqual(allow, { kind: "allow" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].itemId, "T-002");

    const askDecision = { kind: "ask", reason: "injected", displayReason: { en: "injected" } };
    const passthrough = await evaluateGate({
      toolName: "edit",
      args: { file_path: "src/app.js" },
      root: root,
      sessionId: "s1",
      now: T0 + 8 * DAY,
      deps: { runRecheck: async function () { return askDecision; } },
    });
    assert.equal(passthrough, askDecision);
  } finally {
    cleanup(root);
  }
});

test("options.verify seam can force a failing recheck with a product-shaped detail", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const verdict = await runRecheck("T-002", {
      root: root,
      now: function () { return T0 + 8 * DAY; },
      verify: async function () {
        return { ok: false, detail: "checkout/api/legacy.ts:88 expects a throw" };
      },
    });
    assert.equal(verdict.ok, false);
    assert.match(verdict.detail, /legacy\.ts:88/);
    const ledger = openSessionLedger({ root: root, now: function () { return T0 + 8 * DAY; } });
    const log = await ledger.log();
    const end = log.filter(function (event) { return event.type === "recheck-end"; }).pop();
    assert.equal(end.payload.ok, false);
    assert.match(end.payload.detail, /legacy\.ts:88/);
  } finally {
    cleanup(root);
  }
});

test("startRecheck returns a job id synchronously and runRecheck awaits the same verdict", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const jobs = fakeJobs();
    const started = startRecheck("T-002", { root: root, now: T0 + 8 * DAY, ctx: { jobs: jobs }, verify: async function () { return { ok: true }; } });
    assert.equal(started.jobId, "job-1");
    assert.equal(jobs.specs[0].spec.owner, undefined, "an owned job would inject a completion notice into the agent turn");
    assert.equal(started.label, "atl verify T-002");
    const verdict = await started.done;
    assert.equal(verdict.ok, true);
    assert.equal(verdict.passed, 5);
    assert.equal(jobs.specs.length, 1);
    const ledger = openSessionLedger({ root: root, now: function () { return T0 + 8 * DAY; } });
    const evidence = ledger.evidence("T-002");
    assert.equal(evidence.length, 5);
    assert.ok(evidence.every(function (entry) { return entry.stale === false; }));
  } finally {
    cleanup(root);
  }
});

test("a stale recheck without a verifier fails and does not promote", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root, rung: "L2" });
    const verdict = await runRecheck("T-002", { root: root, now: T0 + 8 * DAY });
    assert.equal(verdict.ok, false, "stale evidence must not pass a recheck that ran no checks");
    assert.match(verdict.detail, /stale evidence/);
    assert.match(verdict.detail, /verifyCommand/);
    const ledger = openLedger({ root: root, now: function () { return T0 + 8 * DAY; }, ttlMs: 7 * DAY });
    assert.equal(ledger.read().state.items["T-002"].rung, "L2", "the rung stays where it was");
  } finally {
    cleanup(root);
  }
});

test("a passing recheck promotes a stale L2 receipt to L3 and persists it", async function () {
  // The vision's central loop: record L2, let the tree/clock go stale, recheck,
  // and the same edit must be allowed now — and the rung must stick, or every
  // following edit re-asks.
  const root = mkRoot();
  try {
    await seed({ root: root, rung: "L2" });
    const jobs = fakeJobs();
    const first = await evaluateGate({
      toolName: "write",
      args: { file_path: "src/app.js" },
      root: root,
      sessionId: "s1",
      now: T0 + 8 * DAY,
      ctx: { jobs: jobs },
      deps: { verify: async function () { return { ok: true }; } },
    });
    assert.deepEqual(first, { kind: "allow" });
    assert.equal(jobs.specs.length, 1);
    const ledger = openLedger({ root: root, now: function () { return T0 + 8 * DAY; }, ttlMs: 7 * DAY });
    assert.equal(ledger.read().state.items["T-002"].rung, 3, "the promoted rung is stored");
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: T0 + 8 * DAY });
    assert.equal(snapshot.verdict.status, "verified");
    assert.equal(snapshot.rung.level, 3);

    const second = await evaluateGate({
      toolName: "write",
      args: { file_path: "src/app.js" },
      root: root,
      sessionId: "s1",
      now: T0 + 8 * DAY,
      ctx: { jobs: jobs },
    });
    assert.equal(second, undefined, "the promoted rung covers the next edit without another recheck");
    assert.equal(jobs.specs.length, 1, "no second recheck was started");
  } finally {
    cleanup(root);
  }
});

test("a passing recheck still asks when the task-class ceiling holds it below the edit rung", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root, rung: "L2" });
    const decision = await evaluateGate({
      toolName: "write",
      args: { file_path: "db/migrations/001.sql" },
      root: root,
      sessionId: "s1",
      now: T0 + 8 * DAY,
      deps: { verify: async function () { return { ok: true }; } },
    });
    assert.equal(decision.kind, "ask");
    assert.match(decision.reason, /ceiling holds this work at L2/);
    assert.doesNotMatch(decision.reason, /no evidence covers this change/, "the answers are verified; the cap is the reason");
  } finally {
    cleanup(root);
  }
});

test("the gate preview carries the proposed lines for the approval card", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root, rung: "L2", answers: 2 });
    const decision = await evaluateGate({
      toolName: "edit",
      args: { file_path: "src/slug.mjs", old_string: "return raw;", new_string: "return raw.toLowerCase();" },
      root: root,
      sessionId: "s1",
      now: T0 + 8 * DAY,
    });
    assert.equal(decision.kind, "ask");
    assert.doesNotMatch(decision.reason, /Proposed change:/, "the host already shows the edit; a pasted diff collapses into an unreadable paragraph");
    assert.equal(typeof decision.preview, "string");
    assert.match(decision.preview, /- return raw;/);
    assert.match(decision.preview, /\+ return raw\.toLowerCase\(\);/);
  } finally {
    cleanup(root);
  }
});

test("self-recorded evidence holds an edit at L2; a passing verifier releases it", async function () {
  // Five prose answers recorded by the agent are self-attested: they cover
  // commands (L2) but never the edit rung. Only a verifier-backed recheck
  // earns L3.
  const root = mkRoot();
  try {
    await seed({ root: root, rung: "L2" });
    const jobs = fakeJobs();
    const held = await evaluateGate({
      toolName: "write",
      args: { file_path: "src/app.js" },
      root: root,
      sessionId: "s1",
      now: T0,
      ctx: { jobs: jobs },
    });
    assert.equal(held.kind, "ask", "self-attested evidence cannot cover the edit rung");
    assert.match(held.reason, /self-attested cap holds this work at L2/);
    assert.match(held.reason, /Unblock: .*verifyCommand/);
    assert.equal(jobs.specs.length, 0, "no recheck runs for fresh self-attested evidence");

    const verdict = await runRecheck("T-002", { root: root, now: T0, verify: async function () { return { ok: true }; } });
    assert.equal(verdict.ok, true);
    assert.equal(verdict.verified, true);
    const released = await evaluateGate({
      toolName: "write",
      args: { file_path: "src/app.js" },
      root: root,
      sessionId: "s1",
      now: T0,
      ctx: { jobs: jobs },
    });
    assert.equal(released, undefined, "verifier-backed evidence covers the edit");
    const ledger = openLedger({ root: root, now: T0, ttlMs: 7 * DAY });
    assert.equal(ledger.read().state.items["T-002"].rung, 3, "the stored rung was promoted by the recheck");
  } finally {
    cleanup(root);
  }
});

test("a freshness-only recheck never earns L3: the rung caps at L2", async function () {
  // The default verifier reads ledger bytes only. Five fresh self-recorded
  // answers pass it, but promotion without a verifier stops at L2 (commands)
  // and never reaches the edit rung — the agent cannot certify its own work.
  const root = mkRoot();
  try {
    await seed({ root: root, rung: "L0" });
    const verdict = await runRecheck("T-002", { root: root, now: T0 });
    assert.equal(verdict.ok, true, "fresh complete answers still pass the evidence-only check");
    assert.equal(verdict.verified, false, "the verdict must disclose that no verifier ran");
    const ledger = openLedger({ root: root, now: T0, ttlMs: 7 * DAY });
    assert.equal(policy.parseLevel(ledger.read().state.items["T-002"].rung), 2, "the stored rung caps at L2");
    const log = await ledger.log();
    const end = log.filter(function (event) { return event.type === "recheck-end"; }).pop();
    assert.equal(end.payload.verified, false, "the receipt stamps the self-attested state");
    assert.equal(end.payload.earnedLabel, "L2", "the receipt must not claim the uncapped rung on a self-attested recheck");
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: T0 });
    assert.equal(snapshot.verdict.verified, false, "the projection discloses self-attested evidence");
    assert.equal(snapshot.rung.level, 2);
    const edit = await evaluateGate({
      toolName: "write",
      args: { file_path: "src/app.js" },
      root: root,
      sessionId: "s1",
      now: T0,
    });
    assert.equal(edit.kind, "ask", "L2 still holds below the edit rung");
  } finally {
    cleanup(root);
  }
});

test("the gate holds destructive commands and names them; safe commands pass at L2", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root, rung: "L2" }); // fresh self-attested evidence: effective L2
    const wipe = await evaluateGate({
      toolName: "bash",
      args: { command: "rm -rf /tmp/x" },
      root: root,
      sessionId: "s1",
      now: T0,
    });
    assert.equal(wipe.kind, "ask", "the irreversibility cap holds every destructive command at L1");
    assert.match(wipe.reason, /needs L2 to run rm -rf \/tmp\/x/);
    assert.match(wipe.reason, /irreversibility cap holds this work at L1/);
    assert.match(wipe.reason, /approval card/);
    assert.equal(wipe.preview, "rm -rf /tmp/x");

    const reset = await evaluateGate({
      toolName: "bash",
      args: { command: "git reset --hard HEAD~1" },
      root: root,
      sessionId: "s1",
      now: T0,
    });
    assert.equal(reset.kind, "ask", "git reset --hard is classified irreversible");

    const safe = await evaluateGate({
      toolName: "bash",
      args: { command: "npm test" },
      root: root,
      sessionId: "s1",
      now: T0,
    });
    assert.equal(safe, undefined, "a non-destructive command at the L2 tier passes through");
  } finally {
    cleanup(root);
  }
});

test("a read-only command skips the gate entirely (#174)", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root, rung: "L0", answers: 0 }); // an item exists, nothing earned
    const jobs = fakeJobs();
    const listed = await evaluateGate({
      toolName: "bash",
      args: { command: "ls -d ~/harness/deploy/a2a*" },
      root: root,
      sessionId: "s1",
      now: T0,
      ctx: { jobs: jobs },
    });
    assert.equal(listed, undefined, "a read-only listing never reaches the gate, at any earned rung");
    assert.equal(jobs.specs.length, 0, "no recheck is started for a read-only command");
    const quoted = await evaluateGate({
      toolName: "bash",
      args: { command: 'grep -n "git reset --hard" README.md' },
      root: root,
      sessionId: "s1",
      now: T0,
      ctx: { jobs: jobs },
    });
    assert.equal(quoted, undefined, "a read-only grep is not held by the destructive regex");
    assert.equal(jobs.specs.length, 0);
  } finally {
    cleanup(root);
  }
});

test("a command below the earned rung triggers the one recheck and then asks", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root, rung: "L0", answers: 0 }); // an item exists, no evidence yet
    const jobs = fakeJobs();
    const decision = await evaluateGate({
      toolName: "bash",
      args: { command: "npm run build" },
      root: root,
      sessionId: "s1",
      now: T0,
      ctx: { jobs: jobs },
    });
    assert.equal(jobs.specs.length, 1, "exactly one recheck per call, same as edits");
    assert.equal(decision.kind, "ask");
    assert.match(decision.reason, /not recorded/);
  } finally {
    cleanup(root);
  }
});

test("a standalone passing recheck promotes the stored rung without a gate", async function () {
  // The /verify button and the dashboard run the recheck directly. Verified
  // evidence must move the rung there too, or the next edit asks again.
  const root = mkRoot();
  try {
    await seed({ root: root, rung: "L2" });
    const verdict = await runRecheck("T-002", { root: root, now: T0 + 8 * DAY, verify: async function () { return { ok: true }; } });
    assert.equal(verdict.ok, true);
    const ledger = openLedger({ root: root, now: function () { return T0 + 8 * DAY; }, ttlMs: 7 * DAY });
    assert.equal(ledger.read().state.items["T-002"].rung, 3, "the recheck stored the earned rung");
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: T0 + 8 * DAY });
    assert.equal(snapshot.rung.level, 3);
  } finally {
    cleanup(root);
  }
});

test("the frozen turn receipt uses the recheck clock, not wall time", async function () {
  const root = mkRoot();
  const past = T0 - 30 * DAY;
  try {
    await seed({ root: root, now: past });
    const verdict = await runRecheck("T-002", { root: root, now: past });
    assert.equal(verdict.ok, true);
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: past });
    assert.ok(snapshot.turnReceipt, "the recheck freezes a receipt");
    assert.equal(snapshot.turnReceipt.questions.length, 5);
    assert.ok(
      snapshot.turnReceipt.questions.every(function (row) { return row.status === "ok"; }),
      "answers just re-proved at the recheck clock are fresh even if that clock is a month old",
    );
    assert.equal(snapshot.turnReceipt.passed, 5);
  } finally {
    cleanup(root);
  }
});

test("recordSelection stores the active item in the audit trail", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root, item: "T-001" });
    await seed({ root: root, item: "T-002", now: T0 + DAY });
    await recordSelection({ root: root, itemId: "T-001", sessionId: "s1", now: T0 + 2 * DAY });
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: T0 + 2 * DAY });
    assert.equal(snapshot.verdict.itemId, "T-001");
    const other = await computeSnapshot({ root: root, sessionId: "s2", now: T0 + 2 * DAY });
    assert.equal(other.verdict.itemId, "T-002", "an unselected session falls back to the newest item");
  } finally {
    cleanup(root);
  }
});


test("a successful verifier cannot certify a tree changed by its run", async function (t) {
  const root = mkRoot();
  t.after(() => cleanup(root));
  execFileSync("git", ["init", "-q"], { cwd: root });
  fs.writeFileSync(path.join(root, "app.js"), "export const value = 1;\n");
  const ledger = await seed({ root, rung: "L1" });
  const result = await runRecheck("T-002", {
    root, ledger, now: T0,
    verify() {
      fs.writeFileSync(path.join(root, "undeclared.js"), "export const value = 2;\n");
      return { ok: true };
    },
  });
  assert.equal(result.ok, false);
  assert.match(result.detail, /changed during verification/);
  assert.equal(ledger.read().state.items["T-002"].rung, "L1");
});
