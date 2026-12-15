// ============================================================================
// ATL manager ledger (issue #114, phase P1).
//
// One repo-local, human-reviewable store per checkout:
//   <root>/.trust/manager/dsh/state.json      snapshot: atomic rename + revision CAS
//   <root>/.trust/manager/dsh/receipts.jsonl  append-only audit trail, monotonic seq
//   <root>/.trust/manager/dsh/state.lock      container-safe cross-process lock
//   <root>/.trust/manager/dsh/receipt.json    machine receipt for "attested" mode
//
// The DSH ledger lives in its own "dsh/" directory: ATL Core owns
// .trust/manager/state.json for its task state, and the two documents have
// different schemas. A pre-0.9.7 DSH ledger found at the old path is moved here
// once, but only when it parses as a DSH state (Core state is never touched).
//
// Modes:
//   local    -> the working-tree snapshot is the ledger. Divergence from HEAD
//               is a visible diff, not a denial.
//   attested -> the working receipt bytes must equal
//               "git show HEAD:.trust/manager/dsh/receipt.json", AND the current
//               tree_hash must equal the tree_hash recorded in that receipt.
//
// tree_hash uses a temporary GIT_INDEX_FILE and:
//   git add -A -- . ':(exclude).trust'
//   git write-tree
// .trust/** is excluded so the receipt cannot cycle into its own hash. When the
// project gitignores .trust, git refuses that exclude pathspec, so the fallback
// is "git add -A -- ." followed by "git rm -r --cached .trust" on the temporary
// index; both paths yield the same tree.
//
// Fail quiet: read(), evidence(), missingQuestions(), boundary(), lockInfo()
// and treeHash() never throw on missing/corrupt files. A corrupt state.json
// surfaces as a safe empty state with state.corrupt === true. Only writes
// raise StateError.
//
// Dependency-free: Node 22 stdlib only. No DSH imports.
// ============================================================================

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { StateError, acquireLock, lockInfo as inspectLock } from "./lock.mjs";

export { StateError };

// The five evidence questions, one record per item per question. Frozen order
// is the canonical receipt order and the canonical missingQuestions() order.
export const EVIDENCE_QUESTIONS = Object.freeze([
  "what-changed",
  "why",
  "what-could-break",
  "downstream-impact",
  "objective-achieved",
]);

const EVIDENCE_LABELS = Object.freeze({
  "what-changed": "What changed?",
  why: "Why?",
  "what-could-break": "What could break?",
  "downstream-impact": "Downstream impact?",
  "objective-achieved": "Objective achieved?",
});

export const STATE_VERSION = 1;
export const SNAPSHOT_RETRIES = 3;
const NL = "\n";
const EMPTY = "";

export function ledgerPaths(root) {
  const manager = path.join(root, ".trust", "manager");
  const dir = path.join(manager, "dsh");
  return {
    root,
    manager,
    dir,
    state: path.join(dir, "state.json"),
    receipts: path.join(dir, "receipts.jsonl"),
    receipt: path.join(dir, "receipt.json"),
    lock: path.join(dir, "state.lock"),
    tmp: path.join(dir, "tmp"),
  };
}

// One-time adoption of a DSH ledger written before the dsh/ split. Core's
// state.json and a DSH state share a path but not a schema, so this only moves
// a file that is DSH-shaped; anything else is left exactly where Core expects it.
function migrateLegacyDshState(root) {
  const target = ledgerPaths(root);
  const legacyState = path.join(target.manager, "state.json");
  try {
    if (fs.existsSync(target.state) || !fs.existsSync(legacyState)) return false;
    const parsed = JSON.parse(fs.readFileSync(legacyState, "utf8"));
    if (!isStateLike(parsed)) return false;
    fs.mkdirSync(target.dir, { recursive: true });
    fs.renameSync(legacyState, target.state);
    for (const name of ["receipts.jsonl", "receipt.json"]) {
      const from = path.join(target.manager, name);
      if (fs.existsSync(from)) fs.renameSync(from, path.join(target.dir, name));
    }
    return true;
  } catch (error) {
    return false;
  }
}

function iso(ts) {
  return new Date(ts).toISOString();
}

function normalizeArtifacts(artifact) {
  if (artifact === null || artifact === undefined) return [];
  if (Array.isArray(artifact)) {
    return artifact.map(item => String(item)).filter(item => item.length > 0);
  }
  const single = String(artifact);
  return single ? [single] : [];
}

function isStateLike(value) {
  return Boolean(value)
    && typeof value === "object"
    && !Array.isArray(value)
    && value.version === STATE_VERSION
    && Number.isInteger(value.revision)
    && value.items !== null
    && typeof value.items === "object"
    && !Array.isArray(value.items);
}

function normalizeItem(id, ts) {
  return {
    id,
    title: null,
    rung: null,
    cap: null,
    by: null,
    evidence: [],
    stale: null,
    created_at: iso(ts),
    updated_at: iso(ts),
  };
}

function ensureItem(state, id, ts) {
  if (!state.items || typeof state.items !== "object" || Array.isArray(state.items)) {
    state.items = {};
  }
  let record = state.items[id];
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    record = normalizeItem(id, ts);
    state.items[id] = record;
  }
  if (!Array.isArray(record.evidence)) record.evidence = [];
  return record;
}

function assertSafeDir(root, dir) {
  let realRoot;
  try {
    realRoot = fs.realpathSync(root);
  } catch (error) {
    // A root that does not exist yet cannot be redirected; the write creates it.
    if (error && error.code === "ENOENT") return;
    throw error;
  }
  const rel = path.relative(realRoot, dir);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new StateError("ledger directory escapes the workspace root: " + dir);
  }
  let current = realRoot;
  for (const part of rel.split(path.sep)) {
    if (!part) continue;
    current = path.join(current, part);
    let stat = null;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      // A missing component is safe: nothing exists yet to redirect the write.
      return;
    }
    if (stat.isSymbolicLink()) throw new StateError("ledger path component is a symlink: " + current);
    if (!stat.isDirectory()) throw new StateError("ledger path component is not a directory: " + current);
  }
}

function writeJsonAtomic(file, value, root) {
  if (root) assertSafeDir(root, path.dirname(file));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + "." + process.pid + "." + crypto.randomUUID() + ".tmp";
  const body = JSON.stringify(value, null, 2) + NL;
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    fs.writeFileSync(fd, body);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, file);
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch (error2) {
      // best effort cleanup
    }
    throw error;
  }
  // fsync the directory so the rename survives a crash (best effort).
  try {
    const dirFd = fs.openSync(path.dirname(file), "r");
    try {
      fs.fsyncSync(dirFd);
    } finally {
      fs.closeSync(dirFd);
    }
  } catch (error) {
    // directories are not fsync-able on every platform; that is fine
  }
}

// Highest seq present in the append-only trail. A torn trailing line (crash
// between write and fsync) is ignored; seq continues from the last good line.
function lastSequence(text) {
  if (!text) return 0;
  const lines = text.split(NL);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const event = JSON.parse(line);
      const seq = Number(event && event.seq);
      if (Number.isInteger(seq) && seq > 0) return seq;
    } catch (error) {
      // keep scanning towards the start
    }
  }
  return 0;
}

function pushBullet(lines, label, value) {
  const parts = String(value).split(NL);
  lines.push("- " + label + ": " + parts[0]);
  for (let i = 1; i < parts.length; i += 1) lines.push("  " + parts[i]);
}

// ============================================================================
// Ledger
// ============================================================================

// Module-level (not per-instance) because computeSnapshot opens a fresh
// Ledger per request: per-instance caching would never hit on the poll path.
// Keyed by the persistent temp-index path, which is unique per (root, pid).
// Default TTL is 0 (no result caching): snapshot verdicts compare the live
// tree against recorded evidence, so a cached hash would report a moved
// tree as still verified. Speed comes from the persistent index's stat
// cache (cheap when the tree is unchanged) plus single-flight coalescing,
// not from serving stale hashes. Callers may opt into a TTL explicitly.
export const TREEHASH_CACHE_TTL_MS = 0;
const asyncTreeHashCache = new Map();
const asyncTreeHashFlights = new Map();

export class Ledger {
  #root;
  #mode;
  #now;
  #ttlMs;
  #paths;
  #lastTreeHashError;

  constructor(options) {
    this.#root = options.root;
    this.#mode = options.mode;
    this.#now = options.now;
    this.#ttlMs = options.ttlMs;
    this.#paths = ledgerPaths(options.root);
    this.#lastTreeHashError = null;
  }

  get root() {
    return this.#root;
  }

  get mode() {
    return this.#mode;
  }

  get paths() {
    return Object.assign({}, this.#paths);
  }

  #emptyState(corrupt) {
    const ts = this.#now();
    return {
      version: STATE_VERSION,
      revision: 0,
      created_at: iso(ts),
      updated_at: iso(ts),
      seq: 0,
      items: {},
      corrupt: Boolean(corrupt),
    };
  }

  // Fail-quiet snapshot read. Never throws.
  #readRaw() {
    let text;
    try {
      text = fs.readFileSync(this.#paths.state, "utf8");
    } catch (error) {
      if (error && error.code === "ENOENT") {
        return { state: this.#emptyState(false), corrupt: false, missing: true };
      }
      return { state: this.#emptyState(true), corrupt: true, missing: false };
    }
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      parsed = null;
    }
    if (!isStateLike(parsed)) {
      return { state: this.#emptyState(true), corrupt: true, missing: false };
    }
    const state = Object.assign({}, parsed);
    state.items = parsed.items;
    state.revision = parsed.revision;
    state.seq = Number.isInteger(parsed.seq) ? parsed.seq : 0;
    state.corrupt = false;
    return { state, corrupt: false, missing: false };
  }

  // Safe read: { state, revision } and never throws. A corrupt snapshot comes
  // back as an empty state carrying corrupt: true.
  read() {
    const snapshot = this.#readRaw();
    return {
      state: snapshot.state,
      revision: snapshot.state.revision,
      corrupt: snapshot.corrupt,
    };
  }

  // Optimistic CAS write. Reads a snapshot, applies mutator, then takes the
  // cross-process lock, re-reads and writes only while the revision is
  // unchanged. A conflict retries the whole attempt (mutator included) up to
  // SNAPSHOT_RETRIES times, then raises StateError. No write is lost.
  async update(mutator) {
    if (typeof mutator !== "function") {
      throw new StateError("update(mutator): mutator must be a function");
    }
    let lastError = null;
    for (let attempt = 1; attempt <= SNAPSHOT_RETRIES; attempt += 1) {
      const snapshot = this.#readRaw();
      if (snapshot.corrupt) {
        throw new StateError(
          "state snapshot at " + this.#paths.state + " is corrupt or unsupported; refusing to write"
        );
      }
      const draft = structuredClone(snapshot.state);
      const returned = await mutator(draft);
      const candidate = isStateLike(returned) ? returned : draft;
      const next = structuredClone(candidate);
      next.version = STATE_VERSION;
      next.items = next.items && typeof next.items === "object" && !Array.isArray(next.items)
        ? next.items
        : snapshot.state.items;
      next.revision = snapshot.state.revision + 1;
      next.seq = Number.isInteger(next.seq) ? next.seq : snapshot.state.seq;
      next.created_at = next.created_at || iso(this.#now());
      next.updated_at = iso(this.#now());
      next.corrupt = false;
      const lock = acquireLock(this.#paths.lock, { ttlMs: this.#ttlMs, now: this.#now });
      try {
        const current = this.#readRaw();
        if (current.corrupt) {
          throw new StateError(
            "state snapshot at " + this.#paths.state + " became corrupt; refusing to write"
          );
        }
        if (current.state.revision !== snapshot.state.revision) {
          lastError = new StateError(
            "state revision conflict at " + this.#paths.state + ": read revision "
            + snapshot.state.revision + ", found " + current.state.revision
            + "; retrying (" + attempt + "/" + SNAPSHOT_RETRIES + ")"
          );
          continue;
        }
        writeJsonAtomic(this.#paths.state, next, this.#paths.root);
        return { state: next, revision: next.revision };
      } finally {
        lock.release();
      }
    }
    throw lastError || new StateError(
      "state revision conflict after " + SNAPSHOT_RETRIES + " attempts; no write was applied"
    );
  }

  // Append one event line to the audit trail. The lock serialises the seq
  // read and the append, so seq stays monotonic across processes. The trail is
  // opened "a" and never rewritten or truncated.
  async append(event) {
    const input = event && typeof event === "object" && !Array.isArray(event) ? event : {};
    const lock = acquireLock(this.#paths.lock, { ttlMs: this.#ttlMs, now: this.#now });
    try {
      assertSafeDir(this.#paths.root, this.#paths.dir);
      fs.mkdirSync(this.#paths.dir, { recursive: true });
      let text = EMPTY;
      try {
        text = fs.readFileSync(this.#paths.receipts, "utf8");
      } catch (error) {
        text = EMPTY;
      }
      const seq = lastSequence(text) + 1;
      const entry = {
        seq,
        ts: this.#now(),
        type: input.type === undefined ? "event" : String(input.type),
        item: input.item === undefined ? null : input.item,
        payload: input.payload === undefined ? null : input.payload,
      };
      if (input.treeHash !== undefined) entry.treeHash = input.treeHash;
      const fd = fs.openSync(this.#paths.receipts, "a", 0o600);
      try {
        fs.writeSync(fd, JSON.stringify(entry) + NL);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      return { seq };
    } finally {
      lock.release();
    }
  }

  // The synchronous guard cannot await the audit trail. Authorization uses
  // strict reads so unreadable or malformed history cannot grant permission.
  readLog(options = {}) {
    const item = options && options.item !== undefined ? options.item : null;
    let text = EMPTY;
    try {
      text = fs.readFileSync(this.#paths.receipts, "utf8");
    } catch (error) {
      if (options?.strict) throw error;
      return [];
    }
    const events = [];
    const lines = text.split(NL);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line) continue;
      let parsed = null;
      try {
        parsed = JSON.parse(line);
      } catch (error) {
        if (options?.strict) throw error;
        continue;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        if (options?.strict) throw new StateError("Invalid ATL audit event");
        continue;
      }
      if (item !== null && parsed.item !== item) continue;
      events.push(parsed);
    }
    return events;
  }

  async log(options = {}) {
    return this.readLog(options);
  }

  async setRung(input = {}) {
    const item = input.item;
    if (!item) throw new StateError("setRung: item is required");
    const event = await this.append({
      type: "rung",
      item,
      payload: {
        rung: input.rung === undefined ? null : input.rung,
        cap: input.cap === undefined ? null : input.cap,
        by: input.by === undefined ? null : input.by,
      },
    });
    const written = await this.update(state => {
      const ts = this.#now();
      const record = ensureItem(state, item, ts);
      if (input.rung !== undefined) record.rung = input.rung;
      if (input.cap !== undefined) record.cap = input.cap;
      if (input.by !== undefined) record.by = input.by;
      if (input.title !== undefined) record.title = input.title;
      record.updated_at = iso(ts);
      state.seq = Math.max(Number(state.seq) || 0, event.seq);
    });
    const record = written.state.items[item];
    return {
      item,
      rung: record.rung,
      cap: record.cap,
      by: record.by,
      title: record.title,
      revision: written.revision,
    };
  }

  async recordEvidence(input = {}) {
    const item = input.item;
    const question = input.question;
    if (!item) throw new StateError("recordEvidence: item is required");
    if (!EVIDENCE_QUESTIONS.includes(question)) {
      throw new StateError(
        "recordEvidence: unknown question " + JSON.stringify(question)
        + "; expected one of " + EVIDENCE_QUESTIONS.join(", ")
      );
    }
    const ts = this.#now();
    const record = {
      question,
      answer: input.answer === undefined || input.answer === null ? EMPTY : String(input.answer),
      artifact: normalizeArtifacts(input.artifact),
      // Optional provenance stamp: the sha256 of the artifact file, set by the
      // record tool when the artifact exists under the workspace root. The
      // ledger stores it verbatim and never computes or validates it itself.
      artifactHash: typeof input.artifactHash === "string" && input.artifactHash.length > 0
        ? input.artifactHash
        : undefined,
      treeHash: input.treeHash === undefined
        ? this.treeHash()
        : (input.treeHash === null ? null : String(input.treeHash)),
      ts,
    };
    const event = await this.append({
      type: "evidence",
      item,
      payload: Object.assign({}, record),
      treeHash: record.treeHash,
    });
    await this.update(state => {
      const target = ensureItem(state, item, ts);
      target.evidence = target.evidence.filter(entry => !entry || entry.question !== question);
      target.evidence.push(record);
      target.stale = null;
      target.updated_at = iso(ts);
      state.seq = Math.max(Number(state.seq) || 0, event.seq);
    });
    return {
      seq: event.seq,
      ts,
      type: "evidence",
      item,
      payload: Object.assign({}, record),
      treeHash: record.treeHash,
    };
  }

  #staleness(entry, record, currentHash) {
    if (record && record.stale && record.stale.reason) {
      return { stale: true, reason: String(record.stale.reason) };
    }
    // "7 days or tree change": age is a first-class trigger. It must be tested
    // before the tree comparison, otherwise a matching hash short-circuits the
    // TTL and an eight-day-old answer keeps probing as fresh.
    const ts = Number(entry.ts);
    if (this.#ttlMs > 0 && Number.isFinite(ts) && this.#now() - ts > this.#ttlMs) {
      return { stale: true, reason: "age" };
    }
    const recorded = entry.treeHash === undefined || entry.treeHash === null
      ? null
      : String(entry.treeHash);
    if (recorded && currentHash) {
      return recorded === currentHash
        ? { stale: false, reason: null }
        : { stale: true, reason: "tree-changed" };
    }
    return { stale: false, reason: null };
  }

  #evidenceFor(record, currentHash) {
    const entries = record && Array.isArray(record.evidence) ? record.evidence : [];
    const byQuestion = new Map();
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (!entry || typeof entry !== "object") continue;
      if (!EVIDENCE_QUESTIONS.includes(entry.question)) continue;
      byQuestion.set(entry.question, entry);
    }
    const result = [];
    for (let i = 0; i < EVIDENCE_QUESTIONS.length; i += 1) {
      const question = EVIDENCE_QUESTIONS[i];
      const entry = byQuestion.get(question);
      if (!entry) continue;
      const verdict = this.#staleness(entry, record, currentHash);
      result.push({
        question,
        answer: entry.answer === undefined || entry.answer === null ? EMPTY : entry.answer,
        artifact: normalizeArtifacts(entry.artifact),
        ...(entry.artifactHash === undefined ? {} : { artifactHash: entry.artifactHash }),
        treeHash: entry.treeHash === undefined ? null : entry.treeHash,
        ts: entry.ts === undefined ? null : entry.ts,
        stale: verdict.stale,
        reason: verdict.reason,
      });
    }
    return result;
  }

  // Per item, one record per answered question, in EVIDENCE_QUESTIONS order.
  // stale is recomputed against the current tree_hash (or the TTL when the
  // tree hash is unavailable) plus any explicit markStale().
  evidence(item) {
    const snapshot = this.#readRaw();
    const record = snapshot.state.items ? snapshot.state.items[item] : null;
    return this.#evidenceFor(record, this.treeHash());
  }

  missingQuestions(item) {
    const snapshot = this.#readRaw();
    const record = snapshot.state.items ? snapshot.state.items[item] : null;
    const seen = new Set();
    if (record && Array.isArray(record.evidence)) {
      for (let i = 0; i < record.evidence.length; i += 1) {
        const entry = record.evidence[i];
        if (entry && EVIDENCE_QUESTIONS.includes(entry.question)) seen.add(entry.question);
      }
    }
    return EVIDENCE_QUESTIONS.filter(question => !seen.has(question));
  }

  async markStale(item, reason) {
    if (!item) throw new StateError("markStale: item is required");
    const text = reason === undefined || reason === null || String(reason).trim() === EMPTY
      ? "unspecified"
      : String(reason);
    const ts = this.#now();
    const event = await this.append({ type: "stale", item, payload: { reason: text } });
    const written = await this.update(state => {
      const record = ensureItem(state, item, ts);
      record.stale = { reason: text, since: ts };
      record.updated_at = iso(ts);
      state.seq = Math.max(Number(state.seq) || 0, event.seq);
    });
    return Object.assign({}, written.state.items[item].stale);
  }

  // Verify an item without changing its rung. verified is an additive
  // convenience: all five questions answered and none stale.
  verify(item) {
    const snapshot = this.#readRaw();
    const record = snapshot.state.items ? snapshot.state.items[item] : null;
    const currentHash = this.treeHash();
    const records = this.#evidenceFor(record, currentHash);
    const answered = new Set(records.map(entry => entry.question));
    const missing = EVIDENCE_QUESTIONS.filter(question => !answered.has(question));
    const stale = records.filter(entry => entry.stale).map(entry => entry.question);
    return {
      rung: record && record.rung !== undefined ? record.rung : null,
      evidenceCount: records.length,
      missing,
      stale,
      verified: Boolean(record) && missing.length === 0 && stale.length === 0,
      receipt: this.#receiptMarkdown(record, currentHash, item),
    };
  }

  // Portable v1 markdown receipt. Deterministic for a given state and tree.
  receiptMarkdown(item) {
    const snapshot = this.#readRaw();
    const record = snapshot.state.items ? snapshot.state.items[item] : null;
    return this.#receiptMarkdown(record, this.treeHash(), item);
  }

  #receiptMarkdown(record, currentHash, itemId) {
    const id = itemId !== undefined
      ? String(itemId)
      : String(record && record.id ? record.id : "unknown");
    const records = this.#evidenceFor(record, currentHash);
    const byQuestion = new Map();
    for (let i = 0; i < records.length; i += 1) byQuestion.set(records[i].question, records[i]);
    const rung = record && record.rung ? String(record.rung) : "unset";
    const cap = record && record.cap ? " " + String.fromCharCode(183) + " cap " + String(record.cap) : EMPTY;
    const lines = [];
    lines.push("# Trust receipt " + String.fromCharCode(8212) + " " + id);
    lines.push(EMPTY);
    lines.push("- Item: " + id);
    lines.push("- Task: " + String(record && record.title ? record.title : id));
    lines.push("- Rung: " + rung + cap);
    lines.push("- Recorded by: " + String(record && record.by ? record.by : "unattributed"));
    lines.push("- Tree hash: " + (currentHash ? currentHash : "unavailable"));
    lines.push("- Boundary mode: " + this.#mode);
    lines.push(EMPTY);
    lines.push("## Evidence");
    for (let i = 0; i < EVIDENCE_QUESTIONS.length; i += 1) {
      const question = EVIDENCE_QUESTIONS[i];
      const entry = byQuestion.get(question);
      lines.push(EMPTY);
      lines.push("### " + (i + 1) + ". " + (EVIDENCE_LABELS[question] || question));
      if (!entry) {
        lines.push(EMPTY);
        lines.push("*Not recorded.*");
        continue;
      }
      pushBullet(lines, "Answer", entry.answer);
      pushBullet(lines, "Artifact", entry.artifact.length ? entry.artifact.join(", ") : "(none)");
      lines.push("- Recorded: " + iso(Number(entry.ts)) + " (ts " + String(entry.ts) + ")");
      lines.push("- Tree: " + (entry.treeHash ? String(entry.treeHash) : "unavailable"));
      lines.push("- Status: " + (entry.stale ? "stale (" + String(entry.reason) + ")" : "fresh"));
    }
    lines.push(EMPTY);
    lines.push("## Boundary");
    lines.push(EMPTY);
    if (this.#mode === "attested") {
      lines.push("- mode: attested");
      lines.push("- verified: the working receipt bytes equal the receipt committed at HEAD, and the current tree_hash equals the tree_hash recorded in that receipt.");
      lines.push("- not verified: a self-consistent commit amend that rewrites both code and receipt; files ignored by git; sibling files under .trust/ other than the receipt.");
      lines.push("- escalation: only an L3 CI re-run of the verifier at HEAD, or a signature outside the worker-writable tree, catches a self-consistent local forgery.");
    } else {
      lines.push("- mode: local");
      lines.push("- verified: the working-tree snapshot at the ledger root is the ledger.");
      lines.push("- not verified: divergence from HEAD (visible as a diff, not a denial); no receipt is compared against a committed version.");
      lines.push("- escalation: switch to mode \"attested\" and commit the receipt when the check must fail closed.");
    }
    lines.push(EMPTY);
    return lines.join(NL);
  }

  // tree_hash over tracked + untracked non-ignored files, excluding .trust/**.
  // Never throws: null means the root is not a git repository (or git failed).
  treeHash() {
    const indexPath = path.join(
      this.#paths.tmp,
      "index." + process.pid + "." + crypto.randomUUID() + ".tmp"
    );
    try {
      fs.mkdirSync(this.#paths.tmp, { recursive: true });
      const env = Object.assign({}, process.env, { GIT_INDEX_FILE: indexPath });
      const base = { cwd: this.#root, env, timeout: 30000 };
      execFileSync("git", ["rev-parse", "--git-dir"], Object.assign({}, base, {
        stdio: ["ignore", "ignore", "pipe"],
      }));
      try {
        execFileSync("git", ["add", "-A", "--", ".", ":(exclude).trust"], Object.assign({}, base, {
          stdio: ["ignore", "ignore", "pipe"],
        }));
      } catch (error) {
        // git refuses an exclude pathspec that matches a gitignored path
        // ("The following paths are ignored...: .trust"), so a repo that
        // gitignores its own ledger would lose its tree_hash. Stage without the
        // pathspec and strip .trust from the temporary index instead: an
        // ignored .trust is never staged, and a tracked one still cannot cycle
        // into its own hash.
        execFileSync("git", ["add", "-A", "--", "."], Object.assign({}, base, {
          stdio: ["ignore", "ignore", "pipe"],
        }));
        execFileSync("git", ["rm", "-r", "--cached", "--ignore-unmatch", "-q", "--", ".trust"], Object.assign({}, base, {
          stdio: ["ignore", "ignore", "pipe"],
        }));
      }
      const out = execFileSync("git", ["write-tree"], Object.assign({}, base, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      })).trim();
      this.#lastTreeHashError = null;
      return /^[0-9a-f]{40,64}$/.test(out) ? out : null;
    } catch (error) {
      let detail = error && error.message ? error.message : String(error);
      if (error && error.stderr) {
        const stderrText = error.stderr.toString("utf8").trim();
        if (stderrText) detail = stderrText;
      }
      this.#lastTreeHashError = detail.split(NL)[0];
      return null;
    } finally {
      try {
        fs.rmSync(indexPath, { force: true });
      } catch (error) {
        // best effort cleanup
      }
    }
  }

  // Async tree_hash for request paths (web snapshot polls, gates). The sync
  // treeHash() above stays the receipt/attestation path: exact, fresh index
  // per call, and slow by design. This variant never blocks the event loop:
  // git runs in a child process, concurrent callers share one flight per
  // ledger root, and the temp index is persistent per (root, pid) so git's
  // stat cache applies instead of re-hashing the whole tree content on
  // every call. No result is reused across calls by default (TTL 0): a
  // moved tree must be seen as moved. Never throws.
  async treeHashAsync(options = {}) {
    const ttlMs = options && Number.isFinite(options.ttlMs)
      ? options.ttlMs
      : TREEHASH_CACHE_TTL_MS;
    const indexPath = path.join(this.#paths.tmp, "index." + process.pid + ".tmp");
    const cached = asyncTreeHashCache.get(indexPath);
    if (ttlMs > 0 && cached && this.#now() - cached.at < ttlMs) return cached.value;
    let flight = asyncTreeHashFlights.get(indexPath);
    if (!flight) {
      flight = this.#computeTreeHashAsync(indexPath)
        .then((value) => {
          asyncTreeHashCache.set(indexPath, { value: value, at: this.#now() });
          return value;
        })
        .finally(() => {
          asyncTreeHashFlights.delete(indexPath);
        });
      asyncTreeHashFlights.set(indexPath, flight);
    }
    return flight;
  }

  async #computeTreeHashAsync(indexPath) {
    try {
      fs.mkdirSync(this.#paths.tmp, { recursive: true });
      const env = Object.assign({}, process.env, { GIT_INDEX_FILE: indexPath });
      const withEnv = (args) =>
        new Promise((resolve, reject) => {
          execFile("git", args, { cwd: this.#root, env: env, encoding: "utf8", timeout: 30000 },
            (error, stdout, stderr) => {
              if (error) { error.stderr = stderr; reject(error); } else { resolve(stdout); }
            });
        });
      await withEnv(["rev-parse", "--git-dir"]);
      try {
        await withEnv(["add", "-A", "--", ".", ":(exclude).trust"]);
      } catch (ignored) {
        // Same fallback as treeHash(): git refuses the exclude pathspec when
        // .trust is gitignored; stage plainly and strip .trust from the index.
        await withEnv(["add", "-A", "--", "."]);
        await withEnv(["rm", "-r", "--cached", "--ignore-unmatch", "-q", "--", ".trust"]);
      }
      const out = (await withEnv(["write-tree"])).trim();
      this.#lastTreeHashError = null;
      return /^[0-9a-f]{40,64}$/.test(out) ? out : null;
    } catch (error) {
      let detail = error && error.message ? error.message : String(error);
      if (error && error.stderr) {
        const stderrText = String(error.stderr).trim();
        if (stderrText) detail = stderrText;
      }
      this.#lastTreeHashError = detail.split(NL)[0];
      // A corrupt/racy persistent index must not poison later calls.
      try { fs.rmSync(indexPath, { force: true }); } catch (ignored) { /* best effort */ }
      asyncTreeHashCache.delete(indexPath);
      return null;
    }
  }

  // Attested/local boundary report. Never throws.
  boundary() {
    const checks = [];
    const reasons = [];
    try {
      const hash = this.treeHash();
      if (this.#mode === "attested") {
        let working = null;
        try {
          working = fs.readFileSync(this.#paths.receipt);
        } catch (error) {
          working = null;
        }
        let committed = null;
        try {
          committed = execFileSync("git", ["show", "HEAD:.trust/manager/dsh/receipt.json"], {
            cwd: this.#root,
            timeout: 30000,
            maxBuffer: 8 * 1024 * 1024,
            stdio: ["ignore", "pipe", "pipe"],
          });
        } catch (error) {
          committed = null;
          reasons.push(
            "receipt bytes cannot be compared: HEAD:.trust/manager/dsh/receipt.json is missing or the root is not a git repository"
          );
        }
        let bytesOk = false;
        if (working && committed) bytesOk = working.equals(committed);
        checks.push({
          name: "receipt-bytes",
          ok: bytesOk,
          detail: bytesOk
            ? "working receipt equals HEAD:.trust/manager/dsh/receipt.json"
            : (working
              ? (committed
                ? "working receipt differs from HEAD:.trust/manager/dsh/receipt.json"
                : "HEAD has no .trust/manager/dsh/receipt.json")
              : "working .trust/manager/dsh/receipt.json is missing"),
        });
        if (!bytesOk && working && committed) {
          reasons.push("receipt bytes differ from the committed receipt");
        }
        let receipt = null;
        if (working) {
          try {
            receipt = JSON.parse(working.toString("utf8"));
          } catch (error) {
            receipt = null;
          }
        }
        const recorded = receipt
          ? (receipt.tree_hash !== undefined ? receipt.tree_hash : receipt.treeHash)
          : null;
        const treeOk = Boolean(recorded && hash && String(recorded) === String(hash));
        checks.push({
          name: "tree-hash",
          ok: treeOk,
          detail: treeOk
            ? "current tree_hash equals the tree_hash recorded in the receipt (" + String(hash) + ")"
            : (recorded
              ? "current tree_hash " + String(hash) + " differs from recorded " + String(recorded)
              : "the receipt records no tree_hash"),
        });
        if (!treeOk) {
          reasons.push(recorded
            ? "tree changed after the receipt was written"
            : "the receipt records no tree_hash");
        }
      } else {
        checks.push({
          name: "local-mode",
          ok: true,
          detail: "working-tree snapshot is authoritative; divergence from HEAD is a visible diff, not a denial",
        });
        const localOk = hash !== null;
        checks.push({
          name: "tree-hash",
          ok: localOk,
          detail: localOk
            ? "tree_hash " + String(hash)
            : "tree_hash unavailable: " + (this.#lastTreeHashError || "not a git repository"),
        });
        if (!localOk) {
          reasons.push("tree_hash unavailable: " + (this.#lastTreeHashError || "not a git repository"));
        }
      }
      return {
        mode: this.#mode,
        ok: checks.every(check => check.ok),
        checks,
        reasons,
      };
    } catch (error) {
      return {
        mode: this.#mode,
        ok: false,
        checks,
        reasons: reasons.concat([
          "boundary check failed: " + (error && error.message ? error.message : String(error)),
        ]),
      };
    }
  }

  // Write the machine receipt used by attested mode. Additive (not in the
  // frozen #114 list) so downstream phases do not re-invent the file format.
  async writeReceipt(item) {
    if (!item) throw new StateError("writeReceipt: item is required");
    const snapshot = this.#readRaw();
    const record = snapshot.state.items ? snapshot.state.items[item] : null;
    const currentHash = this.treeHash();
    const markdown = this.#receiptMarkdown(record, currentHash, item);
    const payload = {
      version: 1,
      item,
      title: record && record.title ? record.title : item,
      rung: record && record.rung ? record.rung : null,
      cap: record && record.cap ? record.cap : null,
      mode: this.#mode,
      tree_hash: currentHash,
      ts: this.#now(),
      markdown,
    };
    writeJsonAtomic(this.#paths.receipt, payload, this.#paths.root);
    return {
      path: this.#paths.receipt,
      tree_hash: currentHash,
      markdown,
      payload,
    };
  }

  lockInfo() {
    return inspectLock(this.#paths.lock, { ttlMs: this.#ttlMs, now: this.#now });
  }
}

// ============================================================================
// Factory
// ============================================================================

export function openLedger(options = {}) {
  const root = options.root === undefined ? process.cwd() : options.root;
  const mode = options.mode === undefined ? "local" : options.mode;
  if (mode !== "local" && mode !== "attested") {
    throw new StateError(
      "openLedger: mode must be \"local\" or \"attested\", got " + JSON.stringify(mode)
    );
  }
  if (typeof root !== "string" || root.length === 0) {
    throw new StateError("openLedger: root must be a non-empty path string");
  }
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : 30000;
  const resolvedRoot = path.resolve(root);
  assertSafeDir(resolvedRoot, path.join(resolvedRoot, ".trust"));
  migrateLegacyDshState(resolvedRoot);
  return new Ledger({
    root: resolvedRoot,
    mode,
    now,
    ttlMs,
  });
}
