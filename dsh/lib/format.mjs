// ============================================================================
// ATL text formatting (P2): pure strings shared by the web commandview, the
// host commands, and the dsh-TUI scene/status line. No IO, no DSH imports.
//
// The exact product strings come from docs/dsh-trust-surfaces.md
// sections 1.12 (command rows), 1.20 (TUI footer field), 1.21 (status line),
// 1.22 (/trust scene) and 2 (exact copy).
// ============================================================================

import { LEVELS } from "./policy.mjs";

// Lead amendment 3 (2026-12-04): the five evidence questions are
// what-changed, why, what-could-break, downstream-impact, objective-achieved.
// boundary-contracts is NOT a verdict row; P1 keeps the receipt mode-boundary
// footer separate.
export var QUESTION_LABELS = Object.freeze({
  "what-changed": "What changed?",
  why: "Why?",
  "what-could-break": "What could break?",
  "downstream-impact": "Downstream impact?",
  "objective-achieved": "Objective achieved?",
});

export var STATUS_GLYPHS = Object.freeze({
  verified: "\u2713",  // check
  ok: "\u2713",
  stale: "\u25d0",     // half disc
  pending: "\u25cb",   // hollow circle
  missing: "\u25cb",
  failed: "\u2715",     // cross
  none: "\u25cb",
});

export function questionLabel(key) {
  return QUESTION_LABELS[key] || String(key);
}

export function statusGlyph(status) {
  return STATUS_GLYPHS[status] || "\u25cb";
}

export function shortTree(hash) {
  if (typeof hash !== "string" || hash.length === 0) return "unavailable";
  return hash.slice(0, 7);
}

export function statusText(status) {
  if (status === "verified") return "verified";
  if (status === "stale") return "stale";
  if (status === "failed") return "failed";
  if (status === "pending") return "pending";
  return "no verdict yet";
}

// "L2 - Feature work, bound by freshness (stale evidence caps at L2)"
export function formatRung(rung) {
  if (!rung || typeof rung !== "object") return "L0 - no assessment";
  var level = typeof rung.label === "string" ? rung.label : "L" + String(rung.level);
  var bound = typeof rung.boundBy === "string" ? rung.boundBy : "no cap recorded";
  return level + " - bound by " + String(rung.cap || "class") + " (" + bound + ")";
}

export function gateLabel(gate) {
  if (!gate || typeof gate !== "object") return "gate";
  if (typeof gate.title === "string" && gate.title.length > 0) {
    return gate.title + (gate.why ? " (" + gate.why + ")" : "");
  }
  if (gate.itemId) return gate.itemId + (gate.why ? " (" + gate.why + ")" : "");
  return "gate";
}

// One line per ledger item: verdict, evidence, gate, and the session the
// evidence is bound to (SPEC-APP 1.12: "/trust prints rung + which cap bound
// it + per-item verdict/gate/bound session").
export function formatItemLine(item, options) {
  var input = item && typeof item === "object" ? item : {};
  var opts = options && typeof options === "object" ? options : {};
  var id = input.itemId || input.id || "?";
  var status = statusText(input.status);
  var passed = Number.isFinite(input.passed) ? input.passed : 0;
  var total = Number.isFinite(input.total) ? input.total : 5;
  var gate = opts.gate ? gateLabel(opts.gate) : "none";
  var session = opts.sessionId ? String(opts.sessionId) : "unbound";
  var tree = input.treeHash ? " - tree " + shortTree(input.treeHash) : "";
  return id + " - " + status + " - " + passed + "/" + total + " - gate: " + gate + " - session " + session + tree;
}

// Only a pending gate ask is "the gate" for an item; evidence gaps are not a
// gate and must not be printed as one.
function pendingGateFor(snapshot, itemId) {
  var gates = snapshot && Array.isArray(snapshot.gates) ? snapshot.gates : [];
  for (var i = 0; i < gates.length; i += 1) {
    if (gates[i] && gates[i].kind === "gate" && gates[i].itemId === itemId) return gates[i];
  }
  return null;
}

export function formatTrustReport(snapshot, options) {
  var opts = options && typeof options === "object" ? options : {};
  var lines = [];
  var rung = snapshot && snapshot.rung ? snapshot.rung : null;
  lines.push("ATL trust - rung " + formatRung(rung));
  // #114: the ledger is per-worktree, so every report names the root it read.
  if (typeof opts.ledgerRoot === "string" && opts.ledgerRoot.length > 0) {
    lines.push("Ledger root: " + opts.ledgerRoot);
  }
  var item = snapshot && snapshot.verdict ? snapshot.verdict : null;
  if (item && item.itemId) {
    lines.push(formatItemLine(item, { sessionId: snapshot.sessionId, gate: pendingGateFor(snapshot, item.itemId) }));
  } else {
    lines.push("No verdict yet - this session is unbound.");
  }
  var receipts = snapshot && snapshot.trustTab && Array.isArray(snapshot.trustTab.receipts) ? snapshot.trustTab.receipts : [];
  var listed = 0;
  for (var i = 0; i < receipts.length; i += 1) {
    var receipt = receipts[i];
    if (!receipt || receipt.itemId === (item && item.itemId)) continue;
    lines.push(formatItemLine(receipt, { sessionId: snapshot.sessionId, gate: pendingGateFor(snapshot, receipt.itemId) }));
    listed += 1;
    if (listed >= 4) break;
  }
  if (snapshot && Array.isArray(snapshot.gates) && snapshot.gates.length > 0) {
    lines.push("Open gates: " + snapshot.gates.length);
    for (var k = 0; k < snapshot.gates.length; k += 1) lines.push("- " + gateLabel(snapshot.gates[k]));
  }
  return lines.join("\n");
}

// /gates: exact single-gate and empty strings from SPEC-APP 1.12, and every
// missing/stale evidence key named per item.
export function formatGatesReport(snapshot) {
  var gates = snapshot && Array.isArray(snapshot.gates) ? snapshot.gates : [];
  if (gates.length === 0) return "No open gates.";
  var lines = [];
  if (gates.length === 1 && gates[0] && gates[0].kind !== "evidence") {
    lines.push("1 open gate: " + gateLabel(gates[0]) + ".");
  } else {
    lines.push(gates.length + " open gates:");
    for (var i = 0; i < gates.length; i += 1) lines.push("- " + gateLabel(gates[i]));
  }
  for (var j = 0; j < gates.length; j += 1) {
    var gate = gates[j] || {};
    var missing = Array.isArray(gate.missing) ? gate.missing : [];
    var stale = Array.isArray(gate.stale) ? gate.stale : [];
    if (missing.length > 0) lines.push(gate.itemId + " missing evidence: " + missing.join(", "));
    if (stale.length > 0) lines.push(gate.itemId + " stale evidence: " + stale.join(", "));
  }
  return lines.join("\n");
}

// /verify: exact product string (SPEC-APP 1.12) - "Re-running receipt T-002 on
// b81f3a4 as a job." The tree is the short hash the receipt was checked on.
export function formatVerifyText(snapshot, itemId) {
  var id = itemId;
  if (!id && snapshot && snapshot.verdict && snapshot.verdict.itemId) id = snapshot.verdict.itemId;
  if (!id) return "Re-running the stale receipt as a job.";
  var tree = snapshot && snapshot.verdict && snapshot.verdict.treeHash ? shortTree(snapshot.verdict.treeHash) : "the current tree";
  return "Re-running receipt " + String(id) + " on " + tree + " as a job.";
}

// TUI status line (SPEC-APP 1.21, R32): segments appear only when true, order
// gate, stale/failed, verifying. Frozen strings include
// "atl: L2 - 1 gate - stale 1" (middle dot in the product; this uses U+00B7).
var DOT = "\u00b7";

export function formatStatusLine(snapshot) {
  var rung = snapshot && snapshot.rung ? snapshot.rung.label || "" : "";
  var parts = ["atl: " + (rung || "L0")];
  var gates = snapshot && Array.isArray(snapshot.gates) ? snapshot.gates.length : 0;
  if (gates > 0) parts.push(String(gates) + " gate" + (gates === 1 ? "" : "s"));
  var verdict = snapshot && snapshot.verdict ? snapshot.verdict : null;
  if (verdict && verdict.status === "stale") parts.push("stale 1");
  if (verdict && verdict.status === "failed") parts.push("failed 1");
  var recheck = snapshot && snapshot.recheck ? snapshot.recheck : null;
  if (recheck && Number.isFinite(recheck.percent)) parts.push("verifying " + String(recheck.percent) + "%");
  return parts.join(" " + DOT + " ");
}

// TUI footer field (SPEC-APP 1.20, R31): one short line, maxCells 16 at the
// caller. Priority: job, gate, failed, verdict, else verified/stale.
export function formatTuiField(snapshot) {
  var recheck = snapshot && snapshot.recheck ? snapshot.recheck : null;
  if (recheck) return "ATL \u25cc " + String(recheck.label || "recheck").replace("atl verify ", "") + " " + String(Number.isFinite(recheck.percent) ? recheck.percent : 0) + "%";
  var gates = snapshot && Array.isArray(snapshot.gates) ? snapshot.gates : [];
  if (gates.length > 0) return "ATL " + ((snapshot.rung && snapshot.rung.label) || "L0") + " \u25cf gate";
  var verdict = snapshot && snapshot.verdict ? snapshot.verdict : null;
  if (verdict && verdict.status === "failed") return "ATL " + ((snapshot.rung && snapshot.rung.label) || "L0") + " \u2715 " + String(verdict.itemId || "receipt") + " failed";
  if (verdict && verdict.status === "verified") return "ATL " + ((snapshot.rung && snapshot.rung.label) || "L0") + " \u2713 " + String(verdict.passed) + "/" + String(verdict.total);
  if (verdict && verdict.status === "stale") return "ATL " + ((snapshot.rung && snapshot.rung.label) || "L0") + " \u25d0 " + String(verdict.itemId || "receipt") + " stale";
  return "ATL " + ((snapshot.rung && snapshot.rung.label) || "L0") + " \u2713";
}

// TUI verdict block title and 5 rows (SPEC-APP 1.18/R29) - <=100 lines total.
export function formatTuiVerdict(snapshot) {
  var lines = [];
  var verdict = snapshot && snapshot.verdict ? snapshot.verdict : null;
  if (!verdict || !verdict.itemId) return { title: "ATL verdict", lines: ["No verdict yet - this session is unbound."] };
  lines.push(String(verdict.itemId) + " \u00b7 " + String(VERDICT_OWNER(snapshot)) + " \u00b7 " + String((snapshot.rung && snapshot.rung.label) || "L0") + " " + String((snapshot.rung && snapshot.rung.name) || ""));
  lines.push("\u2500".repeat(104));
  var questions = Array.isArray(snapshot.questions) ? snapshot.questions : [];
  for (var i = 0; i < questions.length; i += 1) {
    var question = questions[i];
    var answer = typeof question.answer === "string" && question.answer.length > 64 ? question.answer.slice(0, 61) + "..." : (question.answer || "-");
    lines.push(statusGlyph(question.status) + " " + String(questionLabel(question.key)).padEnd(21) + " " + answer + "  [" + String(question.status) + "]");
  }
  lines.push("\u2500".repeat(104));
  var tail = String(verdict.passed) + " of " + String(verdict.total) + " verified";
  if (verdict.passed < 5 && verdict.status === "stale") tail += " \u00b7 next: /verify " + String(verdict.itemId);
  lines.push(tail);
  return { title: "ATL verdict", lines: lines };
}

function VERDICT_OWNER(snapshot) {
  return (snapshot && snapshot.owner) || "ATL";
}

export function formatReceiptHref(itemId) {
  return "/api/atl/trust/receipt?item=" + encodeURIComponent(String(itemId));
}

export { LEVELS };
