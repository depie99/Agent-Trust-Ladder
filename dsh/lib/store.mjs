// ============================================================================
// ATL store (P2): the single projection that feeds every surface.
//
//   store.computeSnapshot({ root, sessionId, now, config }) -> Promise<projection>
//
// The projection is the frozen shape in docs/dsh-trust-surfaces.md
// ("One store"). It is computed from real ledger bytes only (P1 openLedger) plus
// plugin config; there is no mock data. A missing or corrupt ledger is
// healthy:false with empty-safe fields, so every surface hides and the host
// approval flow stays unchanged (fail quiet).
//
// Append-only UI state (the selected item, gate asks, recheck lifecycle,
// toggles) is read from the P1 audit trail; the plugin writes those events
// through engine.mjs -> ledger.append, never by touching .trust files.
//
// Dependency-free: Node 22 stdlib only. No DSH imports.
// ============================================================================

import fs from "node:fs";

import { EVIDENCE_QUESTIONS, openLedger } from "./ledger.mjs";
import * as policy from "./policy.mjs";
import { questionLabel, shortTree } from "./format.mjs";

export const SNAPSHOT_VERSION = 1;
export const STALE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // "7 days or tree change"
export const TOAST_MS = 3200;                        // host toast auto-dismiss

// The five settings toggles (SPEC-APP 1.14 / R25). "pins" is the one visibly
// labelled stretch row (SPEC-APP 6: PR trust gate + diff evidence pins).
export const CONFIG_TOGGLES = Object.freeze([
  { id: "verdict", label: "Verdict in chat", description: "Verdict card after each finished turn", slot: "conversation.chat.turnTail", stretch: false },
  { id: "gate", label: "ATL gate", description: "Asks before calls above the earned rung; rechecks stale evidence first", slot: "tools/pre-execute \u00b7 conversation.input.left", stretch: false },
  { id: "panel", label: "Session panel section", description: "Trust section, indicator mark and row details", slot: "conversation.session.panel.*", stretch: false },
  { id: "pins", label: "Evidence pins and PR gate (stretch)", description: "Experimental forge slots; needs Change requests & worktrees", slot: "forge.diff.line.annotation \u00b7 card.actions", stretch: true },
  { id: "tuiField", label: "TUI footer field", description: "ATL field in the dsh-TUI footer", slot: "tuiStatus.setField", stretch: false },
]);

export const DEFAULT_TOGGLES = Object.freeze({
  verdict: true,
  gate: true,
  panel: true,
  pins: false,
  tuiField: true,
});

function booleanOr(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

// Resolve the 5 toggles: defaults -> plugin Config -> ledger toggle events.
export function resolveConfig(options) {
  var input = options && typeof options === "object" ? options : {};
  var pluginConfig = input.pluginConfig && typeof input.pluginConfig === "object" ? input.pluginConfig : {};
  var events = Array.isArray(input.events) ? input.events : [];
  var toggles = Object.assign({}, DEFAULT_TOGGLES);
  if (pluginConfig.toggles && typeof pluginConfig.toggles === "object") {
    for (var key in DEFAULT_TOGGLES) {
      if (Object.prototype.hasOwnProperty.call(DEFAULT_TOGGLES, key)) {
        toggles[key] = booleanOr(pluginConfig.toggles[key], toggles[key]);
      }
    }
  }
  for (var id in DEFAULT_TOGGLES) {
    if (Object.prototype.hasOwnProperty.call(DEFAULT_TOGGLES, id)) {
      toggles[id] = booleanOr(pluginConfig[id], toggles[id]);
    }
  }
  for (var i = 0; i < events.length; i += 1) {
    var event = events[i];
    if (!event || event.type !== "toggle") continue;
    var payload = event.payload && typeof event.payload === "object" ? event.payload : {};
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_TOGGLES, payload.id)) continue;
    toggles[payload.id] = booleanOr(payload.enabled, toggles[payload.id]);
  }
  var surfaces = CONFIG_TOGGLES.map(function (surface) {
    return {
      id: surface.id,
      label: surface.label,
      enabled: Boolean(toggles[surface.id]),
      slot: surface.slot,
      description: surface.description,
      stretch: surface.stretch,
    };
  });
  var anyStretchEnabled = CONFIG_TOGGLES.some(function (surface) {
    return surface.stretch && Boolean(toggles[surface.id]);
  });
  return { toggles: toggles, surfaces: surfaces, anyStretchEnabled: anyStretchEnabled };
}

function finiteNumber(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

// Mirrors P1 Ledger#staleness (read-only): explicit markStale beats tree
// comparison, which beats the evidence TTL. Kept here so one snapshot performs
// exactly one tree_hash computation instead of one per question.
function staleness(entry, record, currentTree, nowMs, ttlMs) {
  if (record && record.stale && record.stale.reason) {
    return { stale: true, reason: String(record.stale.reason) };
  }
  // Mirror of P1 Ledger#staleness: age is checked before the tree comparison so
  // a matching hash cannot short-circuit "7 days or tree change".
  var ts = Number(entry.ts);
  if (ttlMs > 0 && Number.isFinite(ts) && nowMs - ts > ttlMs) return { stale: true, reason: "age" };
  var recorded = entry.treeHash === undefined || entry.treeHash === null ? null : String(entry.treeHash);
  if (recorded && currentTree) {
    return recorded === String(currentTree) ? { stale: false, reason: null } : { stale: true, reason: "tree-changed" };
  }
  return { stale: false, reason: null };
}

function entryFor(record, question) {
  var entries = record && Array.isArray(record.evidence) ? record.evidence : [];
  var found = null;
  for (var i = 0; i < entries.length; i += 1) {
    if (entries[i] && entries[i].question === question) found = entries[i];
  }
  return found;
}

export function readQuestions(record, options) {
  var opts = options && typeof options === "object" ? options : {};
  var currentTree = typeof opts.treeHash === "string" && opts.treeHash.length > 0 ? opts.treeHash : null;
  var nowMs = finiteNumber(opts.now, Date.now());
  var ttlMs = finiteNumber(opts.ttlMs, STALE_TTL_MS);
  return EVIDENCE_QUESTIONS.map(function (question) {
    var entry = entryFor(record, question);
    if (!entry) {
      return { key: question, label: questionLabel(question), status: "missing", answer: "", facts: [], treeHash: null, ts: null };
    }
    var verdict = staleness(entry, record, currentTree, nowMs, ttlMs);
    return {
      key: question,
      label: questionLabel(question),
      status: verdict.stale ? "stale" : "ok",
      reason: verdict.reason,
      answer: entry.answer === undefined || entry.answer === null ? "" : String(entry.answer),
      facts: Array.isArray(entry.artifact) ? entry.artifact.map(String) : [],
      treeHash: entry.treeHash === undefined ? null : entry.treeHash,
      ts: entry.ts === undefined ? null : entry.ts,
    };
  });
}

export function newestEvidenceTs(record) {
  var entries = record && Array.isArray(record.evidence) ? record.evidence : [];
  var newest = 0;
  for (var i = 0; i < entries.length; i += 1) {
    var ts = Number(entries[i] && entries[i].ts);
    if (Number.isFinite(ts) && ts > newest) newest = ts;
  }
  return newest;
}

function lastEventOfType(events, type) {
  for (var i = events.length - 1; i >= 0; i -= 1) {
    if (events[i] && events[i].type === type) return events[i];
  }
  return null;
}

export function selectionFrom(events, sessionId) {
  var item = null;
  for (var i = 0; i < events.length; i += 1) {
    var event = events[i];
    if (!event || event.type !== "select" || typeof event.item !== "string") continue;
    var payload = event.payload && typeof event.payload === "object" ? event.payload : {};
    if (sessionId !== undefined && sessionId !== null && payload.session !== sessionId) continue;
    item = event.item;
  }
  // A sessionless read (no sessionId) may use any session's selection; a
  // session-specific read must not inherit another session's selected item.
  if (item === null && (sessionId === undefined || sessionId === null)) {
    for (var j = 0; j < events.length; j += 1) {
      var any = events[j];
      if (any && any.type === "select" && typeof any.item === "string") item = any.item;
    }
  }
  return item;
}

export function selectItemId(state, events, sessionId) {
  var items = state && state.items && typeof state.items === "object" ? state.items : {};
  var selected = selectionFrom(events, sessionId);
  if (selected && Object.prototype.hasOwnProperty.call(items, selected)) return selected;
  var best = null;
  var bestTs = "";
  for (var id in items) {
    if (!Object.prototype.hasOwnProperty.call(items, id)) continue;
    var record = items[id];
    var ts = record && typeof record.updated_at === "string" ? record.updated_at : "";
    if (best === null || ts > bestTs) {
      best = id;
      bestTs = ts;
    }
  }
  return best;
}

export function shortPath(value, root) {
  if (typeof value !== "string" || value.length === 0) return "the workspace";
  var normalized = value;
  if (typeof root === "string" && root.length > 0) {
    var prefix = root.replace(/\/+$/, "") + "/";
    if (normalized.startsWith(prefix)) normalized = normalized.slice(prefix.length);
  }
  normalized = normalized.replace(/^\.\//, "");
  return normalized;
}

function gateEvents(events) {
  var byItem = {};
  for (var i = 0; i < events.length; i += 1) {
    var event = events[i];
    if (!event || event.type !== "gate" || typeof event.item !== "string") continue;
    byItem[event.item] = event;
  }
  return byItem;
}

function recheckState(events) {
  var start = null;
  var end = null;
  var progress = null;
  for (var i = 0; i < events.length; i += 1) {
    var event = events[i];
    if (!event) continue;
    if (event.type === "recheck-start") start = event;
    else if (event.type === "recheck-end") end = event;
    else if (event.type === "recheck-progress") progress = event;
  }
  if (!start) return null;
  var ended = false;
  if (end) {
    var startJob = start.payload && start.payload.jobId ? String(start.payload.jobId) : null;
    var endJob = end.payload && end.payload.jobId ? String(end.payload.jobId) : null;
    if (startJob && endJob) ended = startJob === endJob;
    else ended = Number(end.ts) >= Number(start.ts);
  }
  if (ended) return null;
  var percent = 0;
  if (progress && Number(progress.ts) >= Number(start.ts)) {
    var value = progress.payload && Number(progress.payload.percent);
    percent = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  }
  var payload = start.payload && typeof start.payload === "object" ? start.payload : {};
  return {
    running: true,
    jobId: payload.jobId === undefined ? null : payload.jobId,
    label: typeof payload.label === "string" ? payload.label : "atl verify " + String(start.item || "receipt"),
    percent: percent,
    itemId: typeof start.item === "string" ? start.item : null,
  };
}

function toastFor(events, nowMs, sessionId) {
  // A written toast belongs to the session that wrote it: a session-bound read
  // sees only its own, and a sessionless read (the unbound tab) sees the latest
  // one, mirroring selectionFrom's fallback. Without this, /trust in one session
  // painted the toast into every open session.
  var reader = typeof sessionId === "string" && sessionId.length > 0 ? sessionId : null;
  var note = null;
  for (var i = events.length - 1; i >= 0; i -= 1) {
    var candidate = events[i];
    if (!candidate || candidate.type !== "toast") continue;
    var candidatePayload = candidate.payload && typeof candidate.payload === "object" ? candidate.payload : {};
    var writer = typeof candidatePayload.session === "string" && candidatePayload.session.length > 0 ? candidatePayload.session : null;
    if (reader !== null && writer !== reader) continue;
    note = candidate;
    break;
  }
  if (note) {
    var noteTs = Number(note.ts);
    var notePayload = note.payload && typeof note.payload === "object" ? note.payload : {};
    if (Number.isFinite(noteTs) && nowMs - noteTs <= TOAST_MS && typeof notePayload.text === "string" && notePayload.text) {
      return { text: notePayload.text, tone: notePayload.tone === "error" ? "error" : "success" };
    }
  }
  var end = lastEventOfType(events, "recheck-end");
  if (!end) return null;
  var ts = Number(end.ts);
  if (!Number.isFinite(ts) || nowMs - ts > TOAST_MS) return null;
  var payload = end.payload && typeof end.payload === "object" ? end.payload : {};
  var item = typeof end.item === "string" ? end.item : "receipt";
  var tree = shortTree(payload.treeHash);
  // A recheck that could not hash the tree must not read "failed on unavailable".
  var onTree = tree && tree !== "unavailable" ? " on " + tree : "";
  if (payload.ok === true) {
    var by = typeof payload.by === "string" && payload.by.length > 0 ? payload.by : "ATL";
    var earned = typeof payload.earnedLabel === "string" ? payload.earnedLabel : "the earned rung";
    var scope = typeof payload.scope === "string" && payload.scope.length > 0 ? payload.scope : "the workspace";
    return { text: "Receipt " + item + " verified" + onTree + " \u00b7 " + by + " earns " + earned + " on " + scope, tone: "success" };
  }
  var detail = typeof payload.detail === "string" && payload.detail.length > 0 ? payload.detail : "the verifier did not pass";
  return { text: "Receipt " + item + " failed" + onTree + " \u00b7 " + detail, tone: "error" };
}

function statusFor(record, questions, events) {
  if (!record) return "none";
  var missing = questions.filter(function (q) { return q.status === "missing"; });
  var stale = questions.filter(function (q) { return q.status === "stale"; });
  var base = missing.length > 0 ? "pending" : stale.length > 0 ? "stale" : "verified";
  var end = lastEventOfType(events, "recheck-end");
  if (end && end.payload && end.payload.ok === false) {
    var evidenceTs = newestEvidenceTs(record);
    if (Number(end.ts) >= evidenceTs) return "failed";
  }
  return base;
}

// ---- audit-event writers (append-only, through P1 openLedger) -------------
// The routes and commands persist UI state as ledger events; the projection
// above reads them. Nothing here writes .trust files directly.

function writerLedger(options) {
  if (options.ledger) return options.ledger;
  return openSessionLedgerLocal(options);
}

function openSessionLedgerLocal(options) {
  var input = options && typeof options === "object" ? options : {};
  var now = typeof input.now === "function" ? input.now : function () { return Number.isFinite(input.now) ? input.now : Date.now(); };
  var ttlMs = Number.isFinite(input.ttlMs) ? input.ttlMs : STALE_TTL_MS;
  return openLedger({ root: input.root, now: now, ttlMs: ttlMs });
}

export async function recordSelection(options) {
  var input = options && typeof options === "object" ? options : {};
  var ledger = writerLedger(input);
  await ledger.append({
    type: "select",
    item: String(input.itemId),
    payload: { session: input.sessionId === undefined ? null : input.sessionId },
  });
  return { itemId: String(input.itemId) };
}

export async function recordToggle(options) {
  var input = options && typeof options === "object" ? options : {};
  var ledger = writerLedger(input);
  await ledger.append({
    type: "toggle",
    item: null,
    payload: {
      id: String(input.id),
      enabled: Boolean(input.enabled),
      session: input.sessionId === undefined ? null : input.sessionId,
    },
  });
  return { id: String(input.id), enabled: Boolean(input.enabled) };
}

export async function recordToast(options) {
  var input = options && typeof options === "object" ? options : {};
  var ledger = writerLedger(input);
  await ledger.append({
    type: "toast",
    item: null,
    payload: {
      text: String(input.text),
      tone: input.tone === "error" ? "error" : "success",
      session: input.sessionId === undefined ? null : input.sessionId,
    },
  });
  return { text: String(input.text) };
}

export async function recordGateDecision(options) {
  var input = options && typeof options === "object" ? options : {};
  var ledger = writerLedger(input);
  await ledger.append({
    type: "gate-decision",
    item: input.itemId === undefined || input.itemId === null ? null : String(input.itemId),
    payload: {
      decision: String(input.decision),
      toolName: input.toolName === undefined ? null : String(input.toolName),
      session: input.sessionId === undefined ? null : input.sessionId,
    },
  });
  return { decision: String(input.decision) };
}

export function computeRung(record, status, config, verifierBacked) {
  var taskClass = config && typeof config.taskClass === "string" ? config.taskClass : policy.DEFAULT_TASK_CLASS;
  return policy.rungFor({
    record: record,
    status: status,
    taskClass: taskClass,
    // Verified-status evidence the projection cannot trace to a real verifier
    // is self-attested and caps at L2.
    selfAttested: status === "verified" && verifierBacked !== true,
  });
}

function emptyProjection(options) {
  var opts = options && typeof options === "object" ? options : {};
  var resolved = resolveConfig({ pluginConfig: opts.config, events: [] });
  return {
    healthy: false,
    version: SNAPSHOT_VERSION,
    sessionId: opts.sessionId === undefined ? null : opts.sessionId,
    rung: { level: 0, cap: "class", label: "L0", boundBy: "no assessment - ATL surfaces hidden" },
    verdict: { itemId: null, title: null, status: "none", passed: 0, total: EVIDENCE_QUESTIONS.length, treeHash: null, ageDays: null, verified: null },
    questions: [],
    gates: [],
    recheck: null,
    turnReceipt: null,
    receipt: null,
    sessionMarker: { pendingGate: false, idle: true },
    jobs: [],
    toast: null,
    trustTab: null,
    config: { surfaces: resolved.surfaces, anyStretchEnabled: resolved.anyStretchEnabled },
  };
}

export function buildSnapshot(options) {
  var opts = options && typeof options === "object" ? options : {};
  var state = opts.state && typeof opts.state === "object" ? opts.state : { items: {} };
  var items = state.items && typeof state.items === "object" ? state.items : {};
  var events = Array.isArray(opts.events) ? opts.events : [];
  var nowMs = finiteNumber(opts.now, Date.now());
  var ttlMs = finiteNumber(opts.ttlMs, STALE_TTL_MS);
  var sessionId = opts.sessionId === undefined ? null : opts.sessionId;
  var treeHash = typeof opts.treeHash === "string" && opts.treeHash.length > 0 ? opts.treeHash : null;
  var root = typeof opts.root === "string" ? opts.root : "";
  var resolved = resolveConfig({ pluginConfig: opts.config, events: events });

  if (opts.healthy === false) return emptyProjection({ config: opts.config, sessionId: sessionId });

  var itemId = selectItemId(state, events, sessionId);
  var record = itemId ? items[itemId] : null;
  var questions = record ? readQuestions(record, { treeHash: treeHash, now: nowMs, ttlMs: ttlMs }) : [];
  // A failed recheck that names the question it failed marks that row failed:
  // the client already renders `data-status="failed"` rows red and prints their
  // answer as the next action, so the server is the missing half of that contract.
  var lastRecheckEnd = lastEventOfType(events, "recheck-end");
  if (lastRecheckEnd && lastRecheckEnd.payload && lastRecheckEnd.payload.ok === false
    && typeof lastRecheckEnd.payload.question === "string") {
    for (var fq = 0; fq < questions.length; fq += 1) {
      if (questions[fq].key === lastRecheckEnd.payload.question && questions[fq].status !== "missing") {
        questions[fq].status = "failed";
      }
    }
  }
  var missing = questions.filter(function (q) { return q.status === "missing"; }).map(function (q) { return q.key; });
  var stale = questions.filter(function (q) { return q.status === "stale"; }).map(function (q) { return q.key; });
  var failedKeys = questions.filter(function (q) { return q.status === "failed"; }).map(function (q) { return q.key; });
  var status = statusFor(record, questions, events);
  // Verifier-backed evidence: the last recheck ran a real verifier (its payload
  // is not stamped verified:false) and still covers every fresh answer — each
  // row was recorded no later than that recheck. Anything else — answers the
  // agent recorded alone, or re-recorded after that recheck — is self-attested
  // and caps the rung at L2 (policy.SELF_ATTESTED_CAP).
  var verifierBacked = Boolean(status === "verified"
    && lastRecheckEnd && lastRecheckEnd.payload && lastRecheckEnd.payload.ok === true
    && lastRecheckEnd.payload.verified !== false
    && questions.length > 0 && questions.every(function (q) {
      return q.status === "ok" && Number(q.ts) <= Number(lastRecheckEnd.ts);
    }));
  var rung = computeRung(record, status, opts.config, verifierBacked);
  var recheck = recheckState(events);
  // The chat card is the receipt of the last recheck (a frozen story), while
  // verdict/questions above stay live for the Trust tab. Without this the card
  // collapsed to 0 of 5 the moment the approved edit changed the tree.
  var turnReceipt = null;
  if (lastRecheckEnd && lastRecheckEnd.payload && typeof lastRecheckEnd.payload === "object") {
    var rp = lastRecheckEnd.payload;
    turnReceipt = {
      itemId: lastRecheckEnd.item || null,
      ok: rp.ok === true,
      detail: typeof rp.detail === "string" && rp.detail ? rp.detail : null,
      question: typeof rp.question === "string" && rp.question ? rp.question : null,
      treeHash: rp.treeHash ? shortTree(rp.treeHash) : null,
      passed: finiteNumber(rp.passed, null),
      total: finiteNumber(rp.total, EVIDENCE_QUESTIONS.length),
      questions: Array.isArray(rp.questions) && rp.questions.length > 0 ? rp.questions : null,
      at: Number.isFinite(lastRecheckEnd.ts) ? lastRecheckEnd.ts : null,
      earnedLabel: typeof rp.earnedLabel === "string" ? rp.earnedLabel : null,
    };
  }
  var pending = gateEvents(events);

  var gates = [];
  for (var gateItem in pending) {
    if (!Object.prototype.hasOwnProperty.call(pending, gateItem)) continue;
    var gateEvent = pending[gateItem];
    var gatePayload = gateEvent.payload && typeof gateEvent.payload === "object" ? gateEvent.payload : {};
    if (gatePayload.status !== "pending") continue;
    // The approval card's detail slot needs the change itself, not just a
    // label: the path, the missing question and the preview lines ride the
    // gate event and are projected here.
    var gatePath = typeof gatePayload.path === "string" ? gatePayload.path : null;
    gates.push({
      kind: "gate",
      itemId: gateItem,
      ts: Number.isFinite(gateEvent.ts) ? gateEvent.ts : 0,
      title: "edit " + shortPath(gatePath, root),
      path: gatePath,
      missing: gateItem === itemId ? missing : [],
      stale: gateItem === itemId ? stale : [],
      failed: gateItem === itemId ? failedKeys : [],
      why: "needs L" + String(finiteNumber(gatePayload.needs, policy.EDIT_REQUIRED_LEVEL)),
      needs: finiteNumber(gatePayload.needs, policy.EDIT_REQUIRED_LEVEL),
      earned: finiteNumber(gatePayload.earned, null),
      earnedLabel: typeof gatePayload.earnedLabel === "string" ? gatePayload.earnedLabel : null,
      reason: typeof gatePayload.reason === "string" ? gatePayload.reason : null,
      preview: typeof gatePayload.preview === "string" ? gatePayload.preview : null,
    });
  }
  // A pending gate the earned rung now covers is moot: the next call would be
  // allowed, so the blocking surfaces must not keep saying "holding ... needs L3"
  // after L3 is earned. The record stays in the projection (audit + /gates).
  gates.forEach(function (gate) {
    gate.covered = Number.isFinite(gate.needs) && gate.needs <= rung.level;
  });
  for (var evidenceItem in items) {
    if (!Object.prototype.hasOwnProperty.call(items, evidenceItem)) continue;
    if (pending[evidenceItem]) continue;
    var evidenceRecord = items[evidenceItem];
    var itemQuestions = readQuestions(evidenceRecord, { treeHash: treeHash, now: nowMs, ttlMs: ttlMs });
    var itemMissing = itemQuestions.filter(function (q) { return q.status === "missing"; }).map(function (q) { return q.key; });
    var itemStale = itemQuestions.filter(function (q) { return q.status === "stale"; }).map(function (q) { return q.key; });
    if (itemMissing.length === 0 && itemStale.length === 0) continue;
    gates.push({
      kind: "evidence",
      itemId: evidenceItem,
      ts: newestEvidenceTs(evidenceRecord),
      title: evidenceRecord && evidenceRecord.title ? String(evidenceRecord.title) : evidenceItem,
      missing: itemMissing,
      stale: itemStale,
      why: itemMissing.length > 0 ? "missing evidence" : "stale evidence",
    });
  }
  // Newest last: the client picks the last open gate as the one being held,
  // so order by timestamp, not by item id (ids need not sort chronologically).
  gates.sort(function (a, b) {
    if (a.kind !== b.kind) return a.kind === "gate" ? -1 : 1;
    if (a.ts !== b.ts) return a.ts - b.ts;
    return String(a.itemId).localeCompare(String(b.itemId));
  });

  var passed = Math.max(0, EVIDENCE_QUESTIONS.length - missing.length - stale.length - failedKeys.length);
  var dayMs = 24 * 60 * 60 * 1000;
  var newestTs = record ? newestEvidenceTs(record) : 0;
  var ageDays = newestTs > 0 ? Math.floor((nowMs - newestTs) / dayMs) : null;
  // The receipt's currency: a physical remaining-life number for the strip.
  var staleDays = Math.max(1, Math.round(ttlMs / dayMs));
  var expiresInDays = newestTs > 0 ? Math.max(0, Math.ceil((newestTs + ttlMs - nowMs) / dayMs)) : null;
  var displayTree = null;
  if (treeHash) {
    displayTree = shortTree(treeHash);
  } else if (questions.length > 0) {
    for (var ti = questions.length - 1; ti >= 0; ti -= 1) {
      if (questions[ti].treeHash) { displayTree = shortTree(questions[ti].treeHash); break; }
    }
  }
  var verdict = {
    itemId: record ? itemId : null,
    title: record && record.title ? String(record.title) : null,
    status: record ? status : "none",
    passed: record ? passed : 0,
    by: record && record.by ? record.by : null,
    scope: record && record.scope ? record.scope : null,
    total: EVIDENCE_QUESTIONS.length,
    treeHash: record ? displayTree : null,
    ageDays: record ? ageDays : null,
    staleDays: staleDays,
    expiresInDays: record ? expiresInDays : null,
    // Provenance the Trust tab prints ("conformance-seed · tree eaac05a · recorded 18:40").
    recordedAt: record && newestTs > 0 ? newestTs : null,
    // true only when the verified status traces to a verifier-backed recheck;
    // false marks self-attested evidence (capped at L2), null the other states.
    verified: record ? (status === "verified" ? verifierBacked : null) : null,
  };

  var trustTab = null;
  if (record) {
    // Structured and one row per distinct reason: the previous plain-string
    // list reached the client as three identical "stale" labels because the
    // renderer read reason.status off each string.
    var whyNot = [];
    function addWhy(status, text) {
      if (!whyNot.some(function (entry) { return entry.text === text; })) {
        whyNot.push({ status: status, text: text });
      }
    }
    if (missing.length > 0) {
      addWhy("missing", "Missing evidence: " + missing.join(", ") + " not recorded");
    }
    if (failedKeys.length > 0) {
      addWhy("failed", "Failed recheck: " + failedKeys.join(", "));
    }
    if (stale.length > 0) {
      var drift = questions.filter(function (q) { return q.reason === "tree-changed"; }).length;
      var lapsed = questions.filter(function (q) { return q.reason === "age"; }).length;
      if (drift > 0) addWhy("stale", "Drift: " + drift + (drift === 1 ? " answer was recorded" : " answers were recorded") + " on an older tree");
      if (lapsed > 0) addWhy("stale", "Lapsed: " + lapsed + (lapsed === 1 ? " answer is older than the " : " answers are older than the ") + Math.round(ttlMs / (24 * 60 * 60 * 1000)) + "-day window");
      if (drift === 0 && lapsed === 0) addWhy("stale", "Stale: " + stale.length + " answers must be re-recorded");
    }
    var blocked = stale.length + missing.length + failedKeys.length;
    var topLevel = policy.LEVELS.length - 1;
    if (blocked === 0 && rung.level < topLevel) {
      // Nothing is missing and a higher rung exists: it is held by a cap, not
      // by evidence. At the top rung there is no next rung to hold, so the tab
      // must not claim a cap is blocking one.
      addWhy("held", rung.cap === "class"
        ? "Held: the " + String(rung.taskClass) + " task-class ceiling is " + rung.label
        : "Held: " + String(rung.cap) + " cap at " + rung.label);
    }
    var ladder = policy.LEVELS.slice().reverse().map(function (level) {
      var earned = level.level <= rung.level;
      var why;
      if (earned) why = "";
      else if (level.level === rung.level + 1) {
        if (blocked > 0) why = "next \u00b7 " + String(blocked) + " " + (stale.length > 0 ? "stale" : missing.length > 0 ? "missing" : "failed");
        else if (rung.cap === "class") why = "next \u00b7 class ceiling";
        else why = "next \u00b7 " + String(rung.cap) + " cap";
      }
      else why = "held";
      return { level: level.level, label: level.label, name: level.name, earned: earned, why: why };
    });
    var receiptRows = [];
    var ids = Object.keys(items).sort(function (a, b) {
      var at = items[a] && typeof items[a].updated_at === "string" ? items[a].updated_at : "";
      var bt = items[b] && typeof items[b].updated_at === "string" ? items[b].updated_at : "";
      return bt.localeCompare(at);
    });
    for (var ri = 0; ri < ids.length && receiptRows.length < 5; ri += 1) {
      var rid = ids[ri];
      var rrecord = items[rid];
      var rquestions = readQuestions(rrecord, { treeHash: treeHash, now: nowMs, ttlMs: ttlMs });
      var rstatus = statusFor(rrecord, rquestions, events);
      var rpassed = Math.max(0, EVIDENCE_QUESTIONS.length
        - rquestions.filter(function (q) { return q.status === "missing"; }).length
        - rquestions.filter(function (q) { return q.status === "stale"; }).length);
      var rtree = null;
      for (var qi = rquestions.length - 1; qi >= 0; qi -= 1) {
        if (rquestions[qi].treeHash) { rtree = shortTree(rquestions[qi].treeHash); break; }
      }
      var receiptTs = newestEvidenceTs(rrecord);
      var receiptUpdated = rrecord && typeof rrecord.updated_at === "string" ? Date.parse(rrecord.updated_at) : NaN;
      receiptRows.push({
        itemId: rid,
        href: "/api/atl/trust/receipt?item=" + encodeURIComponent(rid),
        treeHash: rtree,
        rung: rrecord && rrecord.rung ? String(rrecord.rung) : null,
        by: rrecord && rrecord.by ? String(rrecord.by) : null,
        updatedAt: Number.isFinite(receiptUpdated) ? receiptUpdated : null,
        recordedAt: receiptTs > 0 ? receiptTs : null,
        ok: rstatus === "verified",
        status: rstatus,
        passed: rpassed,
        total: EVIDENCE_QUESTIONS.length,
      });
    }
    // The ladder is workspace-level (earned autonomy persists across sessions);
    // the receipt is only "this session's" when this session selected it.
    var selection = sessionId === undefined || sessionId === null ? null : selectionFrom(events, sessionId);
    trustTab = {
      itemId: itemId,
      ladder: ladder,
      whyNot: whyNot,
      receipts: receiptRows,
      selectedBySession: selection === itemId,
    };
  }

  var jobs = [];
  if (recheck) jobs.push({ id: recheck.jobId, label: recheck.label, progressLine: recheck.label + " \u00b7 " + String(recheck.percent) + "%" });

  return {
    healthy: true,
    version: SNAPSHOT_VERSION,
    sessionId: sessionId,
    rung: { level: rung.level, cap: rung.cap, ceiling: rung.ceiling, label: rung.label, boundBy: rung.boundBy },
    verdict: verdict,
    questions: record ? questions.map(function (q) { return { key: q.key, label: q.label, status: q.status, answer: q.answer, facts: q.facts }; }) : [],
    gates: gates,
    recheck: recheck,
    turnReceipt: turnReceipt,
    receipt: record ? { itemId: itemId, href: "/api/atl/trust/receipt?item=" + encodeURIComponent(itemId) } : null,
    sessionMarker: { pendingGate: gates.some(function (gate) { return gate.kind === "gate"; }), idle: !recheck && !gates.some(function (gate) { return gate.kind === "gate"; }) },
    jobs: jobs,
    toast: toastFor(events, nowMs, sessionId),
    trustTab: trustTab,
    config: { surfaces: resolved.surfaces, anyStretchEnabled: resolved.anyStretchEnabled },
  };
}

// The public store API (frozen): the projection for one session at "now".
// Async because the P1 audit trail reader (ledger.log) is async.
export async function computeSnapshot(options) {
  var input = options && typeof options === "object" ? options : {};
  var now = typeof input.now === "function" ? input.now : function () { return Number.isFinite(input.now) ? input.now : Date.now(); };
  var ttlMs = Number.isFinite(input.ttlMs) ? input.ttlMs : STALE_TTL_MS;
  var sessionId = input.sessionId === undefined ? null : input.sessionId;
  var root = typeof input.root === "string" && input.root.length > 0 ? input.root : process.cwd();
  var ledger = input.ledger;
  if (!ledger) {
    try {
      ledger = openLedger({ root: root, now: now, ttlMs: ttlMs });
    } catch (error) {
      return emptyProjection({ config: input.config, sessionId: sessionId });
    }
  }
  var read;
  try {
    read = ledger.read();
  } catch (error) {
    return emptyProjection({ config: input.config, sessionId: sessionId });
  }
  var stateExists = false;
  try {
    stateExists = fs.existsSync(ledger.paths.state);
  } catch (error) {
    stateExists = false;
  }
  var healthy = stateExists && !read.corrupt;
  var events = [];
  var treeHash = null;
  if (healthy) {
    try { events = await ledger.log(); } catch (error) { events = []; }
    try { treeHash = ledger.treeHash(); } catch (error) { treeHash = null; }
  }
  return buildSnapshot({
    state: read.state,
    events: events,
    now: now(),
    sessionId: sessionId,
    treeHash: treeHash,
    ttlMs: ttlMs,
    config: input.config,
    root: root,
    healthy: healthy,
  });
}
