// Tests for the ATL store projection and shared text formatting (P2).
//
// The projection is the frozen shape in docs/dsh-trust-surfaces.md: computeSnapshot is the
// only store API every surface consumes; a missing/corrupt ledger is
// healthy:false with empty-safe fields so surfaces hide and approval is
// unchanged (fail quiet).
//
// node --test Agent-Trust-Ladder/dsh/test/store_test.mjs   (Node 22, no deps)

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { EVIDENCE_QUESTIONS, openLedger } from "../lib/ledger.mjs";
import {
  CONFIG_TOGGLES,
  STALE_TTL_MS,
  buildSnapshot,
  computeSnapshot,
  resolveConfig,
  selectItemId,
} from "../lib/store.mjs";
import {
  formatGatesReport,
  formatStatusLine,
  formatTrustReport,
  formatTuiField,
  formatTuiVerdict,
  formatVerifyText,
  questionLabel,
} from "../lib/format.mjs";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);
const SNAPSHOT_KEYS = [
  "config", "gates", "healthy", "jobs", "questions", "receipt", "recheck",
  "rung", "sessionId", "sessionMarker", "toast", "trustTab", "turnReceipt", "verdict", "version",
];

function mkRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "atl-p2-store-"));
}

function cleanup(root) {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (error) { /* best effort */ }
}

function evidenceRecord(question, index, ts) {
  return {
    question: question,
    answer: "answer for " + question,
    artifact: ["evidence/" + index + ".md"],
    treeHash: null,
    ts: ts,
  };
}

function record(options) {
  const opts = options && typeof options === "object" ? options : {};
  const ts = Number.isFinite(opts.ts) ? opts.ts : NOW;
  const items = EVIDENCE_QUESTIONS.map(function (question, index) {
    return evidenceRecord(question, index, ts);
  });
  return {
    id: opts.id || "T-002",
    title: opts.title || "runtime/forms/**",
    rung: opts.rung === undefined ? "L3" : opts.rung,
    cap: null,
    by: opts.by || "Rowan",
    evidence: items,
    stale: opts.stale || null,
    created_at: new Date(ts).toISOString(),
    updated_at: new Date(ts).toISOString(),
  };
}

async function seed(options) {
  const opts = options && typeof options === "object" ? options : {};
  const ledger = openLedger({ root: opts.root, now: function () { return opts.now === undefined ? NOW : opts.now; }, ttlMs: STALE_TTL_MS });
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
      answer: "answer for " + EVIDENCE_QUESTIONS[i],
      artifact: ["evidence/" + i + ".md"],
      treeHash: null,
    });
  }
  return ledger;
}

test("the amended five evidence questions are exact and ordered (conformance check)", function () {
  assert.deepEqual(Array.from(EVIDENCE_QUESTIONS), [
    "what-changed",
    "why",
    "what-could-break",
    "downstream-impact",
    "objective-achieved",
  ]);
  assert.equal(questionLabel("what-changed"), "What changed?");
  assert.equal(questionLabel("why"), "Why?");
  assert.equal(questionLabel("what-could-break"), "What could break?");
  assert.equal(questionLabel("downstream-impact"), "Downstream impact?");
  assert.equal(questionLabel("objective-achieved"), "Objective achieved?");
  assert.equal(questionLabel("boundary-contracts"), "boundary-contracts", "no sixth verdict row");
});

test("missing ledger is healthy:false with the empty-safe frozen projection", async function () {
  const root = mkRoot();
  try {
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: NOW });
    assert.equal(snapshot.healthy, false);
    assert.deepEqual(Object.keys(snapshot).sort(), SNAPSHOT_KEYS);
    assert.equal(snapshot.version, 1);
    assert.equal(snapshot.sessionId, "s1");
    assert.equal(snapshot.rung.level, 0);
    assert.equal(snapshot.verdict.status, "none");
    assert.equal(snapshot.verdict.total, 5);
    assert.deepEqual(snapshot.questions, []);
    assert.deepEqual(snapshot.gates, []);
    assert.equal(snapshot.recheck, null);
    assert.equal(snapshot.receipt, null);
    assert.deepEqual(snapshot.trustTab, null);
    assert.equal(snapshot.config.surfaces.length, 3);
    assert.equal(snapshot.config.anyStretchEnabled, false);
  } finally {
    cleanup(root);
  }
});

test("corrupt ledger is healthy:false (surfaces hide, never a fake verdict)", async function () {
  const root = mkRoot();
  try {
    fs.mkdirSync(path.join(root, ".trust", "manager"), { recursive: true });
    fs.writeFileSync(path.join(root, ".trust", "manager", "state.json"), "{this is not json");
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: NOW });
    assert.equal(snapshot.healthy, false);
    assert.equal(snapshot.verdict.itemId, null);
    assert.equal(snapshot.verdict.status, "none");
  } finally {
    cleanup(root);
  }
});

test("a healthy ledger projects rung, verdict, five questions, trust tab, receipt and config", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: NOW });
    assert.equal(snapshot.healthy, true);
    assert.deepEqual(Object.keys(snapshot).sort(), SNAPSHOT_KEYS);
    assert.equal(snapshot.version, 1);
    assert.equal(snapshot.sessionId, "s1");

    assert.deepEqual(snapshot.rung, {
      level: 2,
      cap: "self-attested",
      ceiling: 3,
      label: "L2",
      boundBy: snapshot.rung.boundBy,
    });
    assert.match(snapshot.rung.boundBy, /self-attested/);
    assert.equal(snapshot.verdict.verified, false, "self-recorded answers are disclosed as not verifier-backed");

    assert.equal(snapshot.verdict.itemId, "T-002");
    assert.equal(snapshot.verdict.title, "runtime/forms/**");
    assert.equal(snapshot.verdict.status, "verified");
    assert.equal(snapshot.verdict.passed, 5);
    assert.equal(snapshot.verdict.total, 5);
    assert.equal(snapshot.verdict.ageDays, 0);

    assert.equal(snapshot.questions.length, 5);
    assert.deepEqual(snapshot.questions.map(function (q) { return q.key; }), Array.from(EVIDENCE_QUESTIONS));
    assert.ok(snapshot.questions.every(function (q) { return q.status === "ok"; }));
    assert.equal(snapshot.questions[3].label, "Downstream impact?");

    assert.equal(snapshot.receipt.itemId, "T-002");
    assert.match(snapshot.receipt.href, /^\/api\/atl\/trust\/receipt\?item=T-002$/);
    assert.equal(snapshot.trustTab.itemId, "T-002");
    assert.equal(snapshot.trustTab.ladder.length, 6);
    assert.equal(snapshot.trustTab.ladder[0].label, "L5");
    assert.equal(snapshot.trustTab.ladder[5].label, "L0");
    assert.deepEqual(snapshot.trustTab.ladder[5].earned, true);
    assert.deepEqual(snapshot.trustTab.ladder[0].earned, false);
    assert.equal(snapshot.trustTab.receipts.length, 1);
    assert.equal(snapshot.trustTab.receipts[0].itemId, "T-002");
    assert.equal(snapshot.trustTab.receipts[0].ok, true);
    // Nothing is missing; the next rung L3 is held by self-attested evidence
    // (no verifier has run), and the why-not list says exactly that.
    assert.deepEqual(snapshot.trustTab.whyNot, [{ status: "held", text: "Held: self-attested cap at L2" }]);

    assert.equal(snapshot.config.surfaces.length, 3);
    assert.deepEqual(snapshot.config.surfaces.map(function (surface) { return surface.id; }),
      ["verdict", "gate", "panel"]);
    assert.equal(snapshot.config.anyStretchEnabled, false);
    assert.equal(snapshot.sessionMarker.pendingGate, false);
    assert.equal(snapshot.sessionMarker.idle, true);
    assert.deepEqual(snapshot.jobs, []);
    assert.equal(snapshot.toast, null);
  } finally {
    cleanup(root);
  }
});

test("stale evidence caps the rung at L2 (freshness) and marks every question stale", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: NOW + 8 * DAY });
    assert.equal(snapshot.verdict.status, "stale");
    assert.equal(snapshot.verdict.passed, 0);
    assert.equal(snapshot.verdict.ageDays, 8);
    assert.equal(snapshot.rung.level, 2);
    assert.equal(snapshot.rung.cap, "freshness");
    assert.ok(snapshot.questions.every(function (q) { return q.status === "stale"; }));
    assert.equal(snapshot.trustTab.whyNot.length, 1, "one deduplicated reason row");
    assert.equal(snapshot.trustTab.whyNot[0].status, "stale");
    assert.match(snapshot.trustTab.whyNot[0].text, /Lapsed: 5 answers/);
    assert.equal(snapshot.trustTab.ladder[2].why, "next \u00b7 5 stale");
  } finally {
    cleanup(root);
  }
});

test("selection is session-scoped; a sessionless read may use any selection", function () {
  const state = { items: { "T-001": record({ id: "T-001", ts: NOW }), "T-002": record({ id: "T-002", ts: NOW + 1 }) } };
  const events = [{ type: "select", item: "T-001", payload: { session: "s1" } }];
  assert.equal(selectItemId(state, events, "s1"), "T-001");
  assert.equal(selectItemId(state, events, "s2"), "T-002");
  assert.equal(selectItemId(state, events, null), "T-001");
});

test("a running recheck projects its job id, label, percent and the R19 progress line", async function () {
  const root = mkRoot();
  try {
    const ledger = await seed({ root: root });
    await ledger.append({ type: "recheck-start", item: "T-002", payload: { jobId: "job-9", label: "atl verify T-002" } });
    await ledger.append({ type: "recheck-progress", item: "T-002", payload: { jobId: "job-9", percent: 61 } });
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: NOW });
    assert.equal(snapshot.recheck.running, true);
    assert.equal(snapshot.recheck.jobId, "job-9");
    assert.equal(snapshot.recheck.percent, 61);
    assert.equal(snapshot.jobs.length, 1);
    assert.equal(snapshot.jobs[0].progressLine, "atl verify T-002 \u00b7 61%");
    assert.equal(snapshot.sessionMarker.idle, false);
    assert.equal(formatStatusLine(snapshot), "atl: L2 \u00b7 verifying 61%");
  } finally {
    cleanup(root);
  }
});

test("toast appears for the recheck window only and carries the SPEC copy", async function () {
  const root = mkRoot();
  try {
    const ledger = await seed({ root: root });
    const passed = await ledger.append({
      type: "recheck-end",
      item: "T-002",
      payload: { jobId: "job-9", ok: true, detail: null, treeHash: "b81f3a4f00", by: "Rowan", earnedLabel: "L3", scope: "runtime/forms/**" },
    });
    assert.ok(passed.seq > 0);
    const inside = await computeSnapshot({ root: root, sessionId: "s1", now: NOW + 1000 });
    assert.equal(inside.toast.tone, "success");
    assert.equal(inside.toast.text, "Receipt T-002 verified on b81f3a4 \u00b7 Rowan earns L3 on runtime/forms/**");
    const outside = await computeSnapshot({ root: root, sessionId: "s1", now: NOW + 3201 });
    assert.equal(outside.toast, null);

    await ledger.append({
      type: "recheck-end",
      item: "T-002",
      payload: { jobId: "job-10", ok: false, detail: "checkout/api/legacy.ts:88 expects a throw", treeHash: "b81f3a4f00" },
    });
    const failed = await computeSnapshot({ root: root, sessionId: "s1", now: NOW + 1000 });
    assert.equal(failed.toast.tone, "error");
    assert.equal(failed.toast.text, "Receipt T-002 failed on b81f3a4 \u00b7 checkout/api/legacy.ts:88 expects a throw");
    assert.equal(failed.verdict.status, "failed");
  } finally {
    cleanup(root);
  }
});

test("a pending gate ask projects an open gate and /gates names it with the earned rung", async function () {
  const root = mkRoot();
  try {
    const ledger = await seed({ root: root });
    await ledger.append({
      type: "gate",
      item: "T-002",
      payload: { status: "pending", toolName: "write", action: "edit", path: "src/app.js", needs: 3, earned: 2, earnedLabel: "L2", itemId: "T-002", sessionId: "s1", reason: "needs more" },
    });
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: NOW });
    assert.equal(snapshot.gates.length, 1);
    assert.equal(snapshot.gates[0].kind, "gate");
    assert.equal(snapshot.gates[0].itemId, "T-002");
    assert.equal(snapshot.gates[0].title, "edit src/app.js");
    assert.equal(snapshot.gates[0].why, "needs L3");
    assert.equal(snapshot.sessionMarker.pendingGate, true);
    assert.equal(snapshot.sessionMarker.idle, false);
    assert.equal(formatGatesReport(snapshot), "1 open gate: edit src/app.js (needs L3).");
  } finally {
    cleanup(root);
  }
});

test("open gates are ordered by time, not by item id", function () {
  const events = [
    { type: "gate", item: "T-010", ts: NOW - 500, payload: { status: "pending", action: "edit", path: "a.js", needs: 3 } },
    { type: "gate", item: "T-002", ts: NOW - 100, payload: { status: "pending", action: "edit", path: "b.js", needs: 3 } },
  ];
  const snapshot = buildSnapshot({ state: { items: {} }, events: events, now: NOW, sessionId: "s1", treeHash: null, healthy: true, root: "/repo" });
  assert.deepEqual(snapshot.gates.map((gate) => gate.itemId), ["T-010", "T-002"]);
  assert.deepEqual(snapshot.gates.map((gate) => gate.ts), [NOW - 500, NOW - 100]);
});

test("evidence gates name the missing and stale question keys", function () {
  const state = { items: { "T-002": record({ ts: NOW - 8 * DAY }) } };
  const snapshot = buildSnapshot({ state: state, events: [], now: NOW, sessionId: "s1", treeHash: null, healthy: true, root: "/repo" });
  assert.equal(snapshot.verdict.status, "stale");
  assert.equal(snapshot.gates.length, 1);
  assert.equal(snapshot.gates[0].kind, "evidence");
  assert.deepEqual(snapshot.gates[0].stale, Array.from(EVIDENCE_QUESTIONS));
  const text = formatGatesReport(snapshot);
  assert.match(text, /stale evidence: what-changed, why, what-could-break, downstream-impact, objective-achieved/);

  const partial = { items: { "T-002": { id: "T-002", title: "x", rung: "L2", by: "Rowan", evidence: [evidenceRecord("what-changed", 0, NOW)], stale: null, updated_at: new Date(NOW).toISOString() } } };
  const incomplete = buildSnapshot({ state: partial, events: [], now: NOW, sessionId: "s1", treeHash: null, healthy: true });
  assert.equal(incomplete.verdict.status, "pending");
  assert.deepEqual(incomplete.gates[0].missing, ["why", "what-could-break", "downstream-impact", "objective-achieved"]);
  assert.match(formatGatesReport(incomplete), /missing evidence: why, what-could-break, downstream-impact, objective-achieved/);
});

test("toggle events override settings and legacy pins records are ignored", function () {
  const config = resolveConfig({ pluginConfig: { gate: false }, events: [] });
  assert.equal(config.surfaces.find(function (surface) { return surface.id === "gate"; }).enabled, false);
  assert.equal(config.anyStretchEnabled, false);
  const enabled = resolveConfig({ pluginConfig: { pins: true, panel: false }, events: [{ type: "toggle", payload: { id: "pins", enabled: true } }, { type: "toggle", payload: { id: "panel", enabled: true } }] });
  assert.equal(enabled.surfaces.find(function (surface) { return surface.id === "pins"; }), undefined);
  assert.equal(enabled.toggles.panel, true);
  assert.equal(enabled.anyStretchEnabled, false);
  const unknown = resolveConfig({ pluginConfig: {}, events: [{ type: "toggle", payload: { id: "nope", enabled: true } }] });
  assert.equal(unknown.surfaces.length, CONFIG_TOGGLES.length);
  assert.equal(unknown.anyStretchEnabled, false);
});

test("command formatting keeps the exact product strings and the cap that bound the rung", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1", now: NOW + 8 * DAY });
    const report = formatTrustReport(snapshot);
    assert.match(report.split("\n")[0], /^ATL trust - rung L[0-5]/);
    assert.doesNotMatch(report, /Ledger root/);
    const rooted = formatTrustReport(snapshot, { ledgerRoot: root });
    assert.match(rooted.split("\n")[1], /^Ledger root: /, "#114: /trust names the per-worktree root it read");
    assert.doesNotMatch(report, /Opened the Trust tab/);
    assert.match(report, /ATL trust - rung L2 - bound by freshness/);
    assert.match(report, /T-002 - stale - 0\/5 - gate: none - session s1/);
    assert.equal(formatVerifyText(snapshot, "T-002"), "Re-running receipt T-002 on the current tree as a job.");
    const withTree = buildSnapshot({
      state: { items: { "T-002": record({ ts: NOW }) } },
      events: [],
      now: NOW,
      sessionId: "s1",
      treeHash: "b81f3a4c0ffee0123456789",
      healthy: true,
    });
    assert.equal(formatVerifyText(withTree, "T-002"), "Re-running receipt T-002 on b81f3a4 as a job.");
    assert.match(formatGatesReport(snapshot), /stale evidence: what-changed, why, what-could-break, downstream-impact, objective-achieved/);

    const tui = formatTuiVerdict(snapshot);
    assert.equal(tui.title, "ATL verdict");
    assert.ok(tui.lines.length <= 100);
    assert.ok(tui.lines.some(function (line) { return line.includes("What changed?") && line.includes("What could break?") === false; }));
    assert.ok(formatTuiField(snapshot).length > 0);
  } finally {
    cleanup(root);
  }
});

test("a receipt is this session's only when this session selected it", function () {
  const state = { items: { "T-002": record({ ts: NOW }) } };
  const events = [{ type: "select", item: "T-002", ts: NOW, payload: { session: "s1" } }];
  const mine = buildSnapshot({ state: state, events: events, now: NOW, sessionId: "s1", healthy: true });
  const other = buildSnapshot({ state: state, events: events, now: NOW, sessionId: "s2", healthy: true });
  const sessionless = buildSnapshot({ state: state, events: events, now: NOW, sessionId: null, healthy: true });
  assert.equal(mine.trustTab.itemId, "T-002");
  assert.equal(mine.trustTab.selectedBySession, true);
  assert.equal(other.trustTab.itemId, "T-002", "the workspace's latest receipt is still shown");
  assert.equal(other.trustTab.selectedBySession, false, "but it is not this session's");
  assert.equal(sessionless.trustTab.selectedBySession, false);
});

test("a written toast stays in the session that wrote it", function () {
  const state = { items: { "T-002": record({ ts: NOW }) } };
  const events = [{
    type: "toast",
    item: null,
    ts: NOW,
    payload: { text: "ATL trust - rung L3", tone: "success", session: "s1" },
  }];
  const mine = buildSnapshot({ state: state, events: events, now: NOW + 10, sessionId: "s1", healthy: true });
  const other = buildSnapshot({ state: state, events: events, now: NOW + 10, sessionId: "s2", healthy: true });
  const sessionless = buildSnapshot({ state: state, events: events, now: NOW + 10, sessionId: null, healthy: true });
  assert.equal(mine.toast.text, "ATL trust - rung L3");
  assert.equal(other.toast, null, "a session-bound read does not inherit another session's toast");
  assert.equal(sessionless.toast.text, "ATL trust - rung L3", "the unbound tab still shows the latest toast");
  const expired = buildSnapshot({ state: state, events: events, now: NOW + 4000, sessionId: "s1", healthy: true });
  assert.equal(expired.toast, null, "the toast still ages out");
});

test("the top rung reports no cap holding a next rung", function () {
  const state = { items: { "T-500": record({ id: "T-500", ts: NOW, rung: "L5" }) } };
  // Verifier-backed evidence: a passing verifier recheck covers the answers, so
  // the lane shows the stored rung instead of the self-attested L2 cap.
  const events = [{
    type: "recheck-end", item: "T-500", ts: NOW,
    payload: { ok: true, verified: true, treeHash: "a".repeat(40) },
  }];
  const heldLine = function (snapshot) {
    return snapshot.trustTab.whyNot.some(function (line) {
      return /^Held:/.test(String(line && line.text !== undefined ? line.text : line));
    });
  };
  // docs_and_examples is the only task class whose ceiling is L5.
  const top = buildSnapshot({
    state: state, events: events, now: NOW, sessionId: "s1", healthy: true,
    config: { taskClass: "docs_and_examples" },
  });
  assert.equal(top.rung.level, 5);
  assert.equal(
    heldLine(top), false,
    "an L5 lane has no next rung for a cap to hold: " + JSON.stringify(top.trustTab.whyNot)
  );
  // Below a real ceiling the same wording must still explain what holds it.
  const held = buildSnapshot({
    state: state, events: events, now: NOW, sessionId: "s1", healthy: true,
    config: { taskClass: "feature_work" },
  });
  assert.equal(held.rung.level, 3);
  assert.equal(
    heldLine(held), true,
    "an L3 lane under the feature_work ceiling names the cap: " + JSON.stringify(held.trustTab.whyNot)
  );
});
