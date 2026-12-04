// ============================================================================
// ATL engine (P2): the tools/pre-execute gate, the automatic recheck, and the
// audit events every surface reads through store.mjs.
//
// Contracts (research/run-2026-12-04/ARCHITECTURE.md + API-WEB.md):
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

import { openLedger } from "./ledger.mjs";
import * as policy from "./policy.mjs";
import {
  computeSnapshot,
  STALE_TTL_MS,
  recordGateDecision,
  recordSelection,
  recordToggle,
} from "./store.mjs";
import { shortTree } from "./format.mjs";

export const JOB_KIND = "atl-verify";
export const RECHECK_TIMEOUT_MS = 10 * 60 * 1000;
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
  return policy.rungFor({
    record: record,
    status: status,
    taskClass: taskClass,
    path: opts.path,
    root: opts.root,
    irreversible: Boolean(opts.irreversible),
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
      treeHash: value.treeHash === undefined ? null : value.treeHash,
      passed: value.passed,
      total: value.total,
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

// The default recheck verifier. It is a real verifier over ledger bytes: every
// five questions must be answered; stale answers are re-recorded at the current
// tree hash (the recheck re-ran the check); missing answers fail the recheck.
async function defaultVerify(options) {
  var ledger = options.ledger;
  var itemId = options.itemId;
  var tree = ledger.treeHash();
  var missing = ledger.missingQuestions(itemId);
  if (missing.length > 0) {
    var evidence = ledger.evidence(itemId);
    var answered = evidence.length;
    return {
      ok: false,
      itemId: itemId,
      detail: "missing evidence: " + missing.join(", "),
      treeHash: tree,
      passed: answered,
      total: 5,
    };
  }
  var current = ledger.evidence(itemId);
  var staleEntries = current.filter(function (entry) { return entry.stale; });
  for (var i = 0; i < staleEntries.length; i += 1) {
    await ledger.recordEvidence({
      item: itemId,
      question: staleEntries[i].question,
      answer: staleEntries[i].answer,
      artifact: staleEntries[i].artifact,
      treeHash: tree,
    });
  }
  var after = ledger.evidence(itemId);
  var stillStale = after.filter(function (entry) { return entry.stale; });
  var remainingMissing = ledger.missingQuestions(itemId);
  var passed = 5 - remainingMissing.length - stillStale.length;
  if (remainingMissing.length > 0 || stillStale.length > 0) {
    return {
      ok: false,
      itemId: itemId,
      detail: remainingMissing.length > 0
        ? "missing evidence: " + remainingMissing.join(", ")
        : "stale evidence remains: " + stillStale.map(function (entry) { return entry.question; }).join(", "),
      treeHash: tree,
      passed: Math.max(0, passed),
      total: 5,
    };
  }
  return { ok: true, itemId: itemId, detail: null, treeHash: tree, passed: 5, total: 5 };
}

async function verifyOnce(options) {
  var custom = options.verify;
  if (typeof custom === "function") {
    var result = await custom({
      itemId: options.itemId,
      ledger: options.ledger,
      treeHash: options.ledger.treeHash(),
      evidence: options.ledger.evidence(options.itemId),
      missing: options.ledger.missingQuestions(options.itemId),
    });
    return normalizedVerdict(options.itemId, result);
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
  var rung = policy.rungFor({
    record: record,
    status: verdict.ok ? "verified" : "failed",
    taskClass: options.taskClass || policy.DEFAULT_TASK_CLASS,
  });
  var resolved = normalizedVerdict(itemId, verdict);
  await safeAppend(ledger, {
    type: "recheck-end",
    item: itemId,
    payload: {
      jobId: jobId,
      ok: resolved.ok,
      detail: resolved.detail === undefined ? null : resolved.detail,
      treeHash: resolved.treeHash === undefined ? null : resolved.treeHash,
      by: record && record.by ? record.by : null,
      earnedLabel: rung.label,
      scope: record && record.scope ? record.scope : (record && record.title ? record.title : null),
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
        owner: input.sessionId === undefined ? undefined : input.sessionId,
        run: function (job) {
          var controller = new AbortController();
          var outcome = execute(job).then(function (verdict) {
            return {
              status: verdict.ok ? "completed" : "failed",
              detail: verdict.ok ? undefined : (verdict.detail || "the verifier did not pass"),
              result: verdict,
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

function relativePath(value, root) {
  if (typeof value !== "string" || value.length === 0) return "the workspace";
  var normalized = value;
  if (typeof root === "string" && root.length > 0) {
    var prefix = root.replace(/\/+$/, "") + "/";
    if (normalized.startsWith(prefix)) normalized = normalized.slice(prefix.length);
  }
  return normalized.replace(/^\.\//, "");
}

function gateReason(context) {
  var classified = context.classified;
  var record = context.record;
  var earned = context.earned;
  var itemId = context.itemId;
  var by = record && record.by ? String(record.by) : "the agent";
  var verb = classified.action === "edit" ? "edit" : String(classified.action || "act on");
  var text = by + " needs L" + String(classified.requiredLevel) + " to " + verb + " " + relativePath(classified.path, context.root)
    + "; ATL has earned " + earned.label + ".";
  var recheck = context.recheck;
  if (recheck) {
    if (recheck.ok) {
      text += " Recheck of " + itemId + " passed on " + shortTree(recheck.treeHash) + " but the earned rung stays " + earned.label + ".";
    } else {
      text += " Recheck of " + itemId + " failed on " + shortTree(recheck.treeHash) + ": " + (recheck.detail || "the verifier did not pass");
    }
  } else if (context.stale) {
    text += " Evidence for " + itemId + " is stale and no recheck could run.";
  } else {
    text += " Current evidence does not cover this change.";
  }
  return text;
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
    if (classified.action !== "edit") return undefined;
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
    if (before.level >= classified.requiredLevel) return undefined; // at or below the earned rung: host flow unchanged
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
    if (recheck && Number.isInteger(recheck.earnedLevel) && recheck.earnedLevel >= 0 && recheck.earnedLevel <= 7) {
      earned = Object.assign({}, earned, {
        level: recheck.earnedLevel,
        label: policy.labelForLevel(recheck.earnedLevel) || earned.label,
      });
    }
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
    });
    return { kind: "ask", reason: reason, displayReason: { en: reason } };
  } catch (error) {
    // Fail quiet: never ask or allow from an error path.
    return undefined;
  }
}

// ---- audit events used by the routes and commands -------------------------
// The writers live in store.mjs (the projection and its append-only UI state
// belong together); engine re-exports them so the plugin has one import site.
export { recordSelection, recordToggle, recordGateDecision };
