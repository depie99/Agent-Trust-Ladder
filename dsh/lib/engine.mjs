// ============================================================================
// ATL engine (P2): the tools/pre-execute gate, the automatic recheck, and the
// audit events every surface reads through store.mjs.
//
// Contracts (docs/dsh-trust-surfaces.md):
//   - PreToolDecision = {kind:'allow'} | {kind:'deny',reason,info?} |
//     {kind:'cancel'} | {kind:'ask',reason?,displayReason?} where displayReason
//     is a localized object {en, [locale]}.
//   - ask runs the tool only after the approval service returns 'allowed-once';
//     a missing approval service turns ask into denial.
//   - Gate: an edit above the earned rung triggers ONE automatic recheck, and
//     only while the receipt is stale. Passing recheck -> allow, no card.
//     Still below -> ask. Non-edit / at-or-below-rung -> undefined (next()).
//   - Fail quiet: any ledger/engine error -> undefined (never ask/allow) so the
//     host approval flow is unchanged. Log at most once (the caller logs).
//   - Ledger writes go through P1 openLedger (never .trust files directly).
//
// Exports consumed by the host plugin and by the conformance harness:
//   classify({toolName,args}), earnedRung(item, snapshot, options?),
//   evaluateGate({toolName,args,root,sessionId,now?,deps?}),
//   runRecheck(itemId, options?), startRecheck(itemId, options?),
//   recordSelection/recordToggle/recordGateDecision, openSessionLedger,
//   recheckLabel, JOB_KIND, RECHECK_PROGRESS_TEXT.
//
// Test/seeding seams (documented in handoff-P2.md):
//   - evaluateGate deps.runRecheck({itemId,...}) -> verdict | PreToolDecision
//     replaces the real recheck for break-tests S1/S2 (no ledger write needed).
//   - runRecheck/startRecheck options.verify -> async verifier replacing the
//     default ledger verifier; receives {itemId, ledger, treeHash, evidence,
//     missing} and returns true/false/{ok, detail}.
//
// Dependency-free: Node 22 stdlib only. No DSH imports.
// ============================================================================

import { createHash } from "node:crypto";
import { openLedger } from "./ledger.mjs";
import * as policy from "./policy.mjs";
import { questionLabel } from "./format.mjs";
import {
  computeSnapshot,
  readQuestions,
  shortPath,
  STALE_TTL_MS,
  recordGateDecision,
  recordSelection,
  recordToggle,
  recordToast,
} from "./store.mjs";

export const JOB_KIND = "atl-verify";
export const RECHECK_PROGRESS_TEXT = "atl verify T-002 \u00b7 61%";

export function recheckLabel(itemId) {
  return "atl verify " + String(itemId);
}

function nowFunction(now) {
  if (typeof now === "function") return now;
  if (Number.isFinite(now)) return function () { return now; };
  return function () { return Date.now(); };
}

// P1 ledger handle for one checkout root. ttl is "7 days or tree change".
export function openSessionLedger(options) {
  var input = options && typeof options === "object" ? options : {};
  if (typeof input.root !== "string" || input.root.length === 0) {
    throw new Error("openSessionLedger: root is required");
  }
  var ttlMs = Number.isFinite(input.ttlMs) ? input.ttlMs : STALE_TTL_MS;
  var ttl = Number.isFinite(input.config && input.config.staleDays)
    ? Number(input.config.staleDays) * 24 * 60 * 60 * 1000
    : ttlMs;
  return openLedger({ root: input.root, now: nowFunction(input.now), ttlMs: ttl });
}

export { policy };

export function classify(options) {
  return policy.classify(options);
}

// earnedRung(item, snapshot, options) - the frozen rung for an item.
// item is the P1 ledger record (or null); snapshot is store.computeSnapshot's
// projection. options: {taskClass, path, root, irreversible}.
export function earnedRung(item, snapshot, options) {
  var opts = options && typeof options === "object" ? options : {};
  var record = item && typeof item === "object" ? item : null;
  var status = snapshot && snapshot.verdict ? snapshot.verdict.status : (opts.status || "none");
  var taskClass = opts.taskClass
    || (snapshot && snapshot.config && snapshot.config.taskClass)
    || policy.DEFAULT_TASK_CLASS;
  // A fully verified receipt is L3 evidence whatever rung was last stored. The
  // stored value is a record of how the evidence was earned, not a ceiling; if
  // it lags behind verified evidence the gate must not ask for what it has.
  var assessed = opts.assessed;
  if (assessed === undefined && status === "verified") {
    var stored = policy.rungFor({ record: record, status: status, taskClass: taskClass }).assessed;
    assessed = Math.max(stored, policy.EDIT_REQUIRED_LEVEL);
  }
  return policy.rungFor({
    record: record,
    status: status,
    taskClass: taskClass,
    path: opts.path,
    root: opts.root,
    irreversible: Boolean(opts.irreversible),
    assessed: assessed,
    // Verified-status evidence the snapshot cannot trace to a real verifier is
    // self-attested (store stamps verdict.verified === false) and caps at L2.
    selfAttested: status === "verified" && snapshot && snapshot.verdict && snapshot.verdict.verified === false,
  });
}

function errorMessage(error) {
  if (!error) return "unknown error";
  if (typeof error === "string") return error;
  return error.message ? String(error.message) : String(error);
}

function normalizedVerdict(itemId, value) {
  if (value === true) return { ok: true, itemId: itemId, detail: null };
  if (value === false || value === undefined || value === null) {
    return { ok: false, itemId: itemId, detail: "the verifier did not pass" };
  }
  if (typeof value === "string") return { ok: false, itemId: itemId, detail: value };
  if (typeof value === "object") {
    return {
      ok: value.ok === true,
      itemId: value.itemId || itemId,
      detail: value.detail === undefined ? null : value.detail,
      // A verifier may name the evidence question that failed; the projection
      // uses it to render that row failed.
      question: typeof value.question === "string" ? value.question : null,
      treeHash: value.treeHash === undefined ? null : value.treeHash,
      passed: value.passed,
      total: value.total,
      // Whether a real verifier ran. Absent (a test seam or legacy verdict)
      // reads as verifier-backed; only an explicit false marks self-attested
      // evidence, which caps promotion at L2.
      verified: typeof value.verified === "boolean" ? value.verified : undefined,
      // Test seam: an injected recheck may state the rung it earned so break
      // tests can model S1 without writing ledger evidence.
      earnedLevel: Number.isInteger(value.earnedLevel) ? value.earnedLevel : undefined,
    };
  }
  return { ok: false, itemId: itemId, detail: "the verifier did not pass" };
}

async function safeAppend(ledger, event) {
  try {
    return await ledger.append(event);
  } catch (error) {
    return null;
  }
}

function staleAnswers(ledger, itemId) {
  return ledger.evidence(itemId).filter(function (entry) { return entry.stale; });
}

// Only a verifier that actually ran the checks may re-bind stale answers to the
// current tree. The default verifier does not run checks, so it never re-stamps.
async function rebindStale(ledger, itemId, tree) {
  var stale = staleAnswers(ledger, itemId);
  for (var i = 0; i < stale.length; i += 1) {
    await ledger.recordEvidence({
      item: itemId,
      question: stale[i].question,
      answer: stale[i].answer,
      artifact: stale[i].artifact,
      artifactHash: stale[i].artifactHash,
      treeHash: tree,
    });
  }
}

function freshnessVerdict(ledger, itemId, tree) {
  var missing = ledger.missingQuestions(itemId);
  var stale = staleAnswers(ledger, itemId);
  var passed = 5 - missing.length - stale.length;
  if (missing.length > 0 || stale.length > 0) {
    return {
      ok: false,
      itemId: itemId,
      detail: missing.length > 0
        ? "missing evidence: " + missing.map(questionLabel).join(", ")
        : "stale evidence: " + stale.map(function (entry) { return questionLabel(entry.question); }).join(", "),
      treeHash: tree,
      passed: Math.max(0, passed),
      total: 5,
    };
  }
  return { ok: true, itemId: itemId, detail: null, treeHash: tree, passed: 5, total: 5 };
}

// The default verifier reads ledger bytes only: every answer must exist and be
// fresh at the current tree. It never re-records a stale answer, because it did
// not run the check that would prove the answer still holds. Configure a
// verifier command (host Config.verifyCommand) for a recheck that runs checks.
async function defaultVerify(options) {
  var ledger = options.ledger;
  var tree = ledger.treeHash();
  var verdict = freshnessVerdict(ledger, options.itemId, tree);
  // Freshness-only: no check ran, so this verdict is self-attested evidence.
  // It may still pass (all five answers fresh) but promotion caps at L2.
  verdict.verified = false;
  if (verdict.ok) return verdict;
  if (/^stale evidence/.test(String(verdict.detail || ""))) {
    verdict.detail = verdict.detail + " - configure verifyCommand or re-record the answers after running the checks";
  }
  return verdict;
}

export function evidenceHash(record) {
  return createHash("sha256").update(JSON.stringify(record?.evidence ?? [])).digest("hex");
}

async function verifyOnce(options) {
  var custom = options.verify;
  if (typeof custom === "function") {
    const ledger = options.ledger;
    const before = ledger.treeHash();
    const originalAnswers = evidenceHash(ledger.read().state.items[options.itemId]);
    var result = await custom({
      itemId: options.itemId,
      ledger,
      treeHash: before,
      evidence: ledger.evidence(options.itemId),
      missing: ledger.missingQuestions(options.itemId),
    });
    var verdict = normalizedVerdict(options.itemId, result);
    if (!verdict.ok) return verdict;
    var tree = ledger.treeHash();
    if (tree !== before || originalAnswers !== evidenceHash(ledger.read().state.items[options.itemId])) {
      return { ok: false, detail: "The workspace tree or evidence changed during verification. Re-run the verifier." };
    }
    await rebindStale(options.ledger, options.itemId, tree);
    var fresh = freshnessVerdict(options.ledger, options.itemId, tree);
    if (!fresh.ok) return fresh;
    const checkedAnswers = evidenceHash(ledger.read().state.items[options.itemId]);
    return {
      ok: true,
      itemId: options.itemId,
      detail: verdict.detail === undefined ? null : verdict.detail,
      question: verdict.question === undefined ? null : verdict.question,
      treeHash: tree,
      passed: 5,
      total: 5,
      verified: true,
      verifierHash: result?.verifierHash,
      // Completion requires answers already bound to this run’s tree.
      evidenceHash: originalAnswers === checkedAnswers ? checkedAnswers : undefined,
      earnedLevel: verdict.earnedLevel,
    };
  }
  return defaultVerify(options);
}

async function performRecheck(options) {
  var ledger = options.ledger;
  var itemId = options.itemId;
  var job = options.job || null;
  var jobId = job && job.id !== undefined ? job.id : null;
  var label = recheckLabel(itemId);
  function progress(percent) {
    if (job && typeof job.updateProgress === "function") {
      try { job.updateProgress(label + " \u00b7 " + String(percent) + "%"); } catch (error) { /* UI best effort */ }
    }
  }
  progress(10);
  await safeAppend(ledger, { type: "recheck-start", item: itemId, payload: { jobId: jobId, label: label } });
  progress(61); // R19 / SPEC-APP 1.6: the host Jobs row reads "atl verify T-002 - 61%"
  var verdict;
  try {
    verdict = await verifyOnce({ ledger: ledger, itemId: itemId, verify: options.verify });
  } catch (error) {
    verdict = { ok: false, itemId: itemId, detail: errorMessage(error), treeHash: null, passed: 0, total: 5 };
  }
  progress(100);
  var record = null;
  try {
    var read = ledger.read();
    record = read.state && read.state.items ? read.state.items[itemId] : null;
  } catch (error) {
    record = null;
  }
  var resolved = normalizedVerdict(itemId, verdict);
  // Any passing recheck earns L3, not only the one the gate runs: a manual
  // /verify that re-proves all five answers must raise the stored rung too, or
  // the next edit re-asks despite verified evidence. Caps still apply.
  var earned = null;
  if (resolved.ok) {
    try {
      var taskClass = options.taskClass || policy.DEFAULT_TASK_CLASS;
      var base = policy.rungFor({ record: record, status: "verified", taskClass: taskClass });
      var promoted = policy.rungFor({
        record: record,
        status: "verified",
        taskClass: taskClass,
        assessed: Math.max(base.assessed, policy.EDIT_REQUIRED_LEVEL),
        // A freshness-only pass (no verifier) promotes at most to the command
        // tier: the agent cannot certify its own work past L2.
        selfAttested: resolved.verified === false,
      });
      // Assigned before the write so the receipt label below is correct even
      // when the best-effort rung write fails.
      earned = promoted;
      if (promoted.level > base.assessed) {
        await ledger.setRung({
          item: itemId,
          rung: promoted.level,
          cap: promoted.cap,
          by: record && record.by ? record.by : "recheck",
        });
      }
    } catch (error) {
      // Promotion is best effort; the verdict below still stands.
    }
  }
  // The receipt's label states what THIS recheck actually earned — the
  // promotion target (self-attested cap included), not the stored rung read
  // before promotion. Computing it from the pre-recheck record made the
  // toast announce rungs the recheck never earned (live, 2026-12-09: a
  // self-attested pass on an L3 receipt toasted "earns L3").
  var rung = resolved.ok && earned
    ? policy.rungFor({
        record: record,
        status: "verified",
        taskClass: options.taskClass || policy.DEFAULT_TASK_CLASS,
        assessed: earned.level,
        selfAttested: resolved.verified === false,
      })
    : policy.rungFor({
        record: record,
        status: "failed",
        taskClass: options.taskClass || policy.DEFAULT_TASK_CLASS,
      });
  // The card in chat is a receipt of THIS recheck, not a live view: freeze the
  // per-question state here so the story does not change under the reader when
  // the agent edits the tree a moment later. The Trust tab keeps the live view.
  var receiptRows = [];
  try {
    receiptRows = readQuestions(record, {
      treeHash: resolved.treeHash === undefined ? null : resolved.treeHash,
      // The recheck's own clock, not wall time: a ledger seeded with a fixed
      // clock must not freeze its just-recorded answers as aged.
      now: nowFunction(options.now)(),
      ttlMs: Number.isFinite(options.ttlMs) ? options.ttlMs : STALE_TTL_MS,
    }).map(function (row) {
      var status = row.status;
      if (!resolved.ok && resolved.question && row.key === resolved.question) status = "failed";
      return { key: row.key, status: status, answer: row.answer, facts: row.facts, ts: row.ts };
    });
  } catch (error) {
    receiptRows = [];
  }
  await safeAppend(ledger, {
    type: "recheck-end",
    item: itemId,
    payload: {
      jobId: jobId,
      ok: resolved.ok,
      // Whether a real verifier produced this verdict; the projection reads it
      // to separate verifier-backed evidence from self-attested (capped L2).
      verified: resolved.verified === false ? false : true,
      detail: resolved.detail === undefined ? null : resolved.detail,
      treeHash: resolved.treeHash === undefined ? null : resolved.treeHash,
      evidenceHash: verdict.evidenceHash,
      verifierHash: verdict.verifierHash,
      sessionId: options.sessionId,
      by: record && record.by ? record.by : null,
      earnedLabel: rung.label,
      scope: record && record.scope ? record.scope : (record && record.title ? record.title : null),
      question: resolved.question === undefined ? null : resolved.question,
      passed: resolved.passed === undefined ? null : resolved.passed,
      total: resolved.total === undefined ? null : resolved.total,
      questions: receiptRows,
    },
  });
  return resolved;
}

// startRecheck(itemId, options) -> {jobId, label, done}
// The recheck runs as a real ctx.jobs job when the host provides one; the
// producer face updates progress with "atl verify <item> - NN%". Without a jobs
// service the same work runs inline (still exactly one recheck).
// options: {root, sessionId, now, config, ctx, ledger, verify, taskClass}
export function startRecheck(itemId, options) {
  var input = options && typeof options === "object" ? options : {};
  var id = String(itemId);
  var ledger = input.ledger || openSessionLedger({ root: input.root, now: input.now, config: input.config });
  var label = recheckLabel(id);
  var settled = false;
  var resolveDone;
  var done = new Promise(function (resolve) { resolveDone = resolve; });
  function finish(verdict) {
    if (!settled) {
      settled = true;
      resolveDone(verdict);
    }
    return verdict;
  }
  function execute(job) {
    return performRecheck({
      ledger: ledger,
      itemId: id,
      job: job,
      now: input.now,
      ttlMs: input.ttlMs,
      sessionId: input.sessionId,
      verify: input.verify,
      taskClass: input.taskClass,
    }).then(finish, function (error) {
      return finish({ ok: false, itemId: id, detail: errorMessage(error), treeHash: null, passed: 0, total: 5 });
    });
  }
  var jobs = input.ctx && input.ctx.jobs;
  var jobId = null;
  if (jobs && typeof jobs.start === "function") {
    try {
      jobId = jobs.start({
        kind: JOB_KIND,
        label: label,
        // Deliberately unowned: an owned job sends the agent a completion
        // notice ("Background job finished: T-002 verified on <tree>") that the
        // model reads as its own task and chases into the repository. Unowned
        // jobs stay visible to the session roster (progress row) without
        // injecting a fake background task into the conversation.
        run: function (job) {
          var controller = new AbortController();
          var outcome = execute(job).then(function (verdict) {
            return {
              status: verdict.ok ? "completed" : "failed",
              detail: verdict.ok ? undefined : (verdict.detail || "the verifier did not pass"),
              // A string result: the host renders the job's result in its
              // notification, and an object there prints as "[object Object]".
              // No tree hash in the result: "verified on a7a63f6" reads like a
              // commit id to a model and invites it to go looking for it.
              result: verdict.ok
                ? id + " recheck passed: " + (Number.isFinite(verdict.passed) ? verdict.passed : 5) + " of 5 answers verified"
                  + (verdict.verified === false ? " (self-attested: no verifier ran, capped at L2)" : "")
                : id + " recheck failed: " + (verdict.detail || "the verifier did not pass"),
            };
          });
          return {
            cancel: function (reason) {
              try { controller.abort(reason); } catch (error) { /* ignore */ }
            },
            done: outcome,
          };
        },
      });
    } catch (error) {
      jobId = null;
    }
  }
  if (jobId === null || jobId === undefined) {
    jobId = null;
    execute(null);
  }
  return { jobId: jobId, label: label, done: done };
}

// runRecheck(itemId, options?) -> Promise<verdict>. Starts the real job and
// awaits completion; used by routes and by the automatic gate recheck.
export async function runRecheck(itemId, options) {
  return startRecheck(itemId, options).done;
}

// A compact preview of the proposed change for the approval card. The host
// approval surface shows the held reason; it does not render tool arguments,
// so the content being approved has to travel in the reason itself.
export function proposedChange(args, limit) {
  var input = args && typeof args === "object" ? args : {};
  var max = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 600;
  function textOf(value) {
    return typeof value === "string" ? value : (value === undefined || value === null ? "" : String(value));
  }
  // A command call has no old/new pair: show the command itself so the card
  // names exactly what would run.
  var commandText = (textOf(input.command) || textOf(input.code)).replace(/^\s+|\s+$/g, "");
  if (commandText) {
    return commandText.length > max ? commandText.slice(0, max) + "\n\u2026" : commandText;
  }
  var removed = textOf(input.old_string !== undefined ? input.old_string : input.oldText);
  var added = textOf(input.new_string !== undefined ? input.new_string : input.newText);
  if (Array.isArray(input.edits) && input.edits.length > 0) {
    var first = input.edits[0] || {};
    removed = textOf(first.old_string !== undefined ? first.old_string : first.oldText);
    added = textOf(first.new_string !== undefined ? first.new_string : first.newText);
  }
  if (!removed && !added) {
    // A patch payload already carries its own +/- markers: show it verbatim
    // instead of prefixing every line with "+".
    var patchText = textOf(input.patch !== undefined ? input.patch : (input.diff !== undefined ? input.diff : ""));
    if (patchText) {
      var trimmed = patchText.trim();
      return trimmed.length > max ? trimmed.slice(0, max) + "\n\u2026" : trimmed;
    }
    // A whole-file write has no old/new pair: show the head.
    added = textOf(input.content);
  }
  var lines = [];
  if (removed) {
    removed.split(/\r?\n/).forEach(function (line) { lines.push("- " + line); });
  }
  if (added) {
    added.split(/\r?\n/).forEach(function (line) { lines.push("+ " + line); });
  }
  if (lines.length === 0) return null;
  var shown = [];
  var size = 0;
  var truncated = false;
  for (var i = 0; i < lines.length; i += 1) {
    var line = lines[i];
    if (size + line.length + 1 > max) { truncated = true; break; }
    shown.push(line);
    size += line.length + 1;
  }
  return shown.join("\n") + (truncated || shown.length < lines.length ? "\n\u2026" : "");
}

/**
 * P6: the approval reason names all three things a person needs: what was held,
 * which evidence is missing, and what would unblock it. One sentence each, in
 * that order.
 * @param {object} context - classified action, record, rung, snapshot, recheck.
 * @returns {string} the displayReason text.
 */
function gateReason(context) {
  var classified = context.classified;
  var record = context.record;
  var earned = context.earned;
  var itemId = context.itemId;
  var by = record && record.by ? String(record.by) : "the agent";
  var commandText = classified.action === "command" && context.args && typeof context.args.command === "string"
    ? context.args.command.replace(/\s+$/, "")
    : "";
  if (commandText.length > 80) commandText = commandText.slice(0, 80) + "\u2026";
  var verb = classified.action === "edit" ? "edit"
    : classified.action === "command" ? "run " + (commandText || "a command")
    : String(classified.action || "act on");
  var held = "Held: " + by + " needs L" + String(classified.requiredLevel) + " to " + verb
    + (classified.action === "edit" ? " " + shortPath(classified.path, context.root) : "")
    + "; ATL has earned " + earned.label + ".";
  var questions = context.snapshot && Array.isArray(context.snapshot.questions) ? context.snapshot.questions : [];
  var missing = questions.filter(function (q) { return q && q.status === "missing"; }).map(function (q) { return q.label; });
  var stale = questions.filter(function (q) { return q && q.status === "stale"; }).map(function (q) { return q.label; });
  var failed = questions.filter(function (q) { return q && q.status === "failed"; }).map(function (q) { return q.label; });
  var parts = [];
  if (failed.length > 0) parts.push(failed.join(", ") + " failed");
  if (stale.length > 0) parts.push(stale.join(", ") + " stale");
  if (missing.length > 0) parts.push(missing.join(", ") + " not recorded");
  var recheck = context.recheck;
  var detail = "";
  if (recheck && recheck.ok === false) {
    detail = " The last recheck failed: " + (recheck.detail || "the verifier did not pass") + ".";
  }
  var verifiedAll = questions.length > 0 && questions.every(function (q) {
    return q && (q.status === "ok" || q.status === "verified");
  });
  if (parts.length === 0) {
    if (verifiedAll || (recheck && recheck.ok)) {
      // Verified answers held below the edit rung are held by a cap; saying
      // "no evidence covers this change" there is false and sends the reader
      // looking for evidence that already exists.
      parts.push(earned.cap === "class"
        ? "all five answers verified, but the " + String(classified.taskClass || "task class")
          + " ceiling holds this work at " + String(earned.label)
        : "all five answers verified, but the " + String(earned.cap) + " cap holds this work at " + String(earned.label));
    } else {
      parts.push("no evidence covers this change");
    }
  }
  var missingText = "Missing: " + parts.join("; ") + "." + detail;
  var unblock = "Unblock: " + (earned.cap === "self-attested"
    ? "configure verifyCommand for this workspace and run a passing recheck so L"
      + String(classified.requiredLevel) + " is earned"
    : earned.cap === "irreversibility"
      ? "approve this command once in the approval card - the irreversibility cap never lets evidence cover it"
      : recheck && recheck.ok
        ? "raise the task-class ceiling for this path or record owner approval"
        : "record " + (missing.length > 0 ? missing[0] : "a fresh answer") + " evidence for " + itemId
          + " (or run a passing recheck) so L" + String(classified.requiredLevel) + " is earned") + ".";
  return held + " " + missingText + " " + unblock;
}

async function appendGate(ledger, payload) {
  await safeAppend(ledger, { type: "gate", item: payload.itemId, payload: payload });
}

// evaluateGate({toolName, args, root, sessionId, now, config, ctx, deps})
// Returns a PreToolDecision for an edit above the earned rung, otherwise
// undefined (the host continues down the waterfall). Never throws: any ATL
// error returns undefined (fail quiet). Exactly one recheck per call.
//
// deps.runRecheck is a test/break-test seam: it replaces the real recheck and
// may return a verdict {ok, detail, treeHash} or a PreToolDecision directly.
export async function evaluateGate(options) {
  try {
    var input = options && typeof options === "object" ? options : {};
    var root = typeof input.root === "string" && input.root.length > 0 ? input.root : null;
    if (!root) return undefined;
    var classified = policy.classify({ toolName: input.toolName, args: input.args });
    // Edits need L3, mutating commands need L2; read-only and unknown tools
    // stay a passthrough (#174: a read-only command is admitted at level 0
    // without reaching the gate at all). Before this branch a command could
    // never reach the gate — `rm -rf` was classified and then ignored
    // (audit F2, 2026-12-08).
    if (classified.action !== "edit" && (classified.action !== "command" || classified.requiredLevel === 0)) return undefined;
    var now = nowFunction(input.now);
    var config = input.config && typeof input.config === "object" ? input.config : {};
    var sessionId = input.sessionId === undefined ? null : input.sessionId;
    var ledger = input.ledger || openSessionLedger({ root: root, now: now, config: config });
    var read = ledger.read();
    if (read.corrupt) return undefined;
    var snapshot = await computeSnapshot({ root: root, sessionId: sessionId, now: now, config: config, ledger: ledger });
    if (!snapshot.healthy || !snapshot.verdict || !snapshot.verdict.itemId) return undefined;
    var itemId = snapshot.verdict.itemId;
    var record = read.state && read.state.items ? read.state.items[itemId] : null;
    if (!record) return undefined;
    var rungOptions = {
      taskClass: classified.taskClass,
      path: classified.path,
      root: root,
      irreversible: classified.irreversible,
    };
    var before = earnedRung(record, snapshot, rungOptions);
    if (before.level >= classified.requiredLevel) {
      // Reconcile the stored rung with verified evidence so the ladder and the
      // gate agree on the next call instead of re-deriving L3 every time.
      var storedRung = policy.rungFor({ record: record, status: snapshot.verdict.status, taskClass: classified.taskClass }).assessed;
      if (snapshot.verdict.status === "verified" && before.level > storedRung) {
        try {
          await ledger.setRung({
            item: itemId,
            rung: before.level,
            cap: before.cap,
            by: record && record.by ? record.by : "evidence",
          });
        } catch (error) { /* best effort */ }
      }
      return undefined; // at or below the earned rung: host flow unchanged
    }
    var stale = snapshot.verdict.status === "stale"
      || snapshot.verdict.status === "failed"
      || snapshot.verdict.status === "pending";
    var runner = input.deps && typeof input.deps.runRecheck === "function" ? input.deps.runRecheck : null;
    var decision = null;
    var recheck = null;
    if (stale) {
      if (runner) {
        var injected = await runner({
          itemId: itemId,
          root: root,
          sessionId: sessionId,
          now: now,
          config: config,
          ctx: input.ctx,
          classified: classified,
        });
        if (injected && typeof injected === "object" && typeof injected.kind === "string") decision = injected;
        else recheck = normalizedVerdict(itemId, injected);
      } else {
        var started = startRecheck(itemId, {
          root: root,
          sessionId: sessionId,
          now: now,
          config: config,
          ctx: input.ctx,
          ledger: ledger,
          verify: input.deps && input.deps.verify,
          taskClass: classified.taskClass,
        });
        recheck = await started.done;
      }
    }
    if (decision) return decision;
    var after = recheck
      ? await computeSnapshot({ root: root, sessionId: sessionId, now: now, config: config })
      : snapshot;
    var earned = earnedRung(record, after, rungOptions);
    // A passing recheck re-proves all five questions at the current tree: that
    // is L3 behavior-verifier evidence. Assess from the verdict, not the frozen
    // record rung, so the vision's "earn L3 by rechecking" loop works end to
    // end. earned rung is still capped by task class/context/irreversibility.
    var storedLevel = earned.assessed;
    if (recheck && recheck.ok) {
      earned = earnedRung(record, after, Object.assign({}, rungOptions, {
        assessed: Math.max(storedLevel, policy.EDIT_REQUIRED_LEVEL),
      }));
    }
    if (recheck && Number.isInteger(recheck.earnedLevel) && recheck.earnedLevel >= 0 && recheck.earnedLevel <= 7) {
      var clamped = Math.min(5, recheck.earnedLevel);
      earned = Object.assign({}, earned, {
        level: clamped,
        label: policy.labelForLevel(clamped) || earned.label,
      });
    }
    // Promotion is persisted, not just returned: without it every later edit
    // repeats the same recheck and the ladder never actually moves.
    if (recheck && recheck.ok && earned.level > storedLevel) {
      try {
        await ledger.setRung({
          item: itemId,
          rung: earned.level,
          cap: earned.cap,
          by: record && record.by ? record.by : "recheck",
        });
      } catch (error) {
        // Best effort: the allow below still stands if the rung write fails.
      }
    }
    var changePreview = proposedChange(input.args);
    if (recheck && recheck.ok && earned.level >= classified.requiredLevel) {
      await appendGate(ledger, {
        status: "allowed",
        itemId: itemId,
        toolName: classified.toolName,
        action: classified.action,
        path: classified.path,
        needs: classified.requiredLevel,
        earned: earned.level,
        earnedLabel: earned.label,
        sessionId: sessionId,
        reason: null,
        preview: changePreview,
      });
      return { kind: "allow" };
    }
    var reason = gateReason({
      classified: classified,
      record: record,
      earned: earned,
      itemId: itemId,
      recheck: recheck,
      stale: stale,
      root: root,
      snapshot: after,
      args: input.args,
    });
    await appendGate(ledger, {
      status: "pending",
      itemId: itemId,
      toolName: classified.toolName,
      action: classified.action,
      path: classified.path,
      needs: classified.requiredLevel,
      earned: earned.level,
      earnedLabel: earned.label,
      sessionId: sessionId,
      reason: reason,
      preview: changePreview,
    });
    // The host anchors the approval to the tool call, and that call already
    // shows the edited file and its +/− counts in a readable row. Pasting the
    // diff into the reason collapsed it into one unreadable paragraph (live
    // run, 2026-12-05), so the reason stays a reason; the preview rides the
    // gate event for surfaces that can lay it out.
    // The audit reason stays complete; the host card gets one sentence. The
    // change itself renders in the approval detail, so the card must not repeat
    // the whole held/missing/unblock paragraph above it.
    var questionsAfter = after && Array.isArray(after.questions) ? after.questions : [];
    var gapLabel = questionsAfter
      .filter(function (q) { return q && (q.status === "failed" || q.status === "missing"); })
      .map(function (q) { return q.label; })[0] || null;
    var displayVerb = classified.action === "edit" ? "edit"
      : classified.action === "command" ? "run " + (changePreview || "a command")
      : String(classified.action || "act on");
    var displayPath = classified.action === "edit" ? " " + shortPath(classified.path, root) : "";
    var display = "Needs L" + String(classified.requiredLevel) + " to " + displayVerb + displayPath
      + ". Your licence is " + String(earned.label) + ".";
    if (gapLabel) display += " Missing: " + gapLabel + ".";
    return { kind: "ask", reason: reason, displayReason: { en: display }, preview: changePreview };
  } catch (error) {
    // Fail quiet: never ask or allow from an error path.
    return undefined;
  }
}

// ---- audit events used by the routes and commands -------------------------
// The writers live in store.mjs (the projection and its append-only UI state
// belong together); engine re-exports them so the plugin has one import site.
export { recordSelection, recordToggle, recordToast, recordGateDecision };
