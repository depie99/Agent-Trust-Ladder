// Tests for the ATL manager ledger (ATL issue #114, phase P1).
//
// node --test Agent-Trust-Ladder/dsh/test/    (Node 22, no dependencies)
// Every test uses an fs.mkdtemp directory under os.tmpdir().

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  EVIDENCE_QUESTIONS,
  StateError,
  ledgerPaths,
  openLedger,
} from "../lib/ledger.mjs";

const NL = "\n";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const LEDGER_URL = pathToFileURL(path.join(HERE, "..", "lib", "ledger.mjs")).href;
const LOCK_URL = pathToFileURL(path.join(HERE, "..", "lib", "lock.mjs")).href;

const GIT_ENV = {
  GIT_AUTHOR_NAME: "atl-test",
  GIT_AUTHOR_EMAIL: "atl@test.invalid",
  GIT_COMMITTER_NAME: "atl-test",
  GIT_COMMITTER_EMAIL: "atl@test.invalid",
};

function git(root, args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: Object.assign({}, process.env, GIT_ENV),
  }).trim();
}

function mkTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "atl-ledger-"));
}

function mkRepo() {
  const root = mkTmp();
  git(root, ["init", "-q"]);
  fs.writeFileSync(path.join(root, "a.txt"), "one\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-qm", "init"]);
  return root;
}

function cleanup(root) {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch (error) {
    // best effort
  }
}

function child(code, env) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ["--input-type=module", "-e", code], {
      env: Object.assign({}, process.env, env),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", chunk => {
      stdout += String(chunk);
    });
    proc.stderr.on("data", chunk => {
      stderr += String(chunk);
    });
    proc.on("error", reject);
    proc.on("exit", (codeValue, signal) => {
      if (codeValue === 0) {
        resolve({ stdout: stdout, stderr: stderr });
        return;
      }
      reject(new Error("child failed (" + codeValue + "/" + signal + "): " + stderr));
    });
  });
}

// Simulates a second writer that writes state.json between our read and our
// lock, so the revision CAS must notice it.
function bumpRevisionOnDisk(root, mutate) {
  const file = ledgerPaths(root).state;
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  state.revision += 1;
  if (typeof mutate === "function") mutate(state);
  fs.writeFileSync(file, JSON.stringify(state, null, 2) + NL);
}

const INCREMENT_SCRIPT = [
  "import { openLedger } from " + JSON.stringify(LEDGER_URL) + ";",
  "const ledger = openLedger({ root: process.env.ATL_ROOT });",
  "for (let i = 0; i < Number(process.env.ATL_ROUNDS); i += 1) {",
  "  let done = false;",
  "  for (let attempt = 0; attempt < 100 && !done; attempt += 1) {",
  "    try {",
  "      await ledger.update(state => {",
  "        const current = Number(state.items.counter && state.items.counter.value) || 0;",
  "        state.items.counter = { value: current + 1 };",
  "      });",
  "      done = true;",
  "    } catch (error) {",
  "      if (!error || error.name !== \"StateError\") throw error;",
  "      await new Promise(resolve => setTimeout(resolve, 5));",
  "    }",
  "  }",
  "  if (!done) {",
  "    console.error(\"no progress after retries\");",
  "    process.exit(3);",
  "  }",
  "}",
].join(NL);

const APPEND_SCRIPT = [
  "import { openLedger } from " + JSON.stringify(LEDGER_URL) + ";",
  "const ledger = openLedger({ root: process.env.ATL_ROOT });",
  "for (let i = 0; i < Number(process.env.ATL_ROUNDS); i += 1) {",
  "  await ledger.append({ type: \"probe\", item: \"X\", payload: { n: i } });",
  "}",
].join(NL);

test("API surface: frozen evidence questions and the required methods", () => {
  assert.deepEqual(EVIDENCE_QUESTIONS, [
    "what-changed",
    "why",
    "what-could-break",
    "downstream-impact",
    "objective-achieved",
  ]);
  assert.ok(StateError.prototype instanceof Error);
  const root = mkTmp();
  try {
    assert.throws(
      () => openLedger({ root: root, mode: "nope" }),
      error => error instanceof StateError
    );
    const ledger = openLedger({ root: root, now: () => 1000 });
    assert.equal(ledger.mode, "local");
    const methods = [
      "read", "update", "append", "log", "setRung", "recordEvidence", "evidence",
      "missingQuestions", "markStale", "verify", "receiptMarkdown", "treeHash",
      "boundary", "lockInfo",
    ];
    for (let i = 0; i < methods.length; i += 1) {
      assert.equal(typeof ledger[methods[i]], "function", methods[i] + " must be a method");
    }
    const paths = ledgerPaths(root);
    assert.equal(paths.state, path.join(root, ".trust", "manager", "dsh", "state.json"));
    assert.equal(paths.receipts, path.join(root, ".trust", "manager", "dsh", "receipts.jsonl"));
    assert.equal(paths.receipt, path.join(root, ".trust", "manager", "dsh", "receipt.json"));
    assert.equal(paths.lock, path.join(root, ".trust", "manager", "dsh", "state.lock"));
  } finally {
    cleanup(root);
  }
});

test("read() on a missing snapshot is a safe empty state", () => {
  const root = mkTmp();
  try {
    const ledger = openLedger({ root: root, now: () => 1000 });
    const result = ledger.read();
    assert.equal(result.revision, 0);
    assert.equal(result.corrupt, false);
    assert.equal(result.state.corrupt, false);
    assert.deepEqual(result.state.items, {});
    assert.deepEqual(ledger.evidence("T-1"), []);
    assert.deepEqual(ledger.missingQuestions("T-1"), EVIDENCE_QUESTIONS.slice());
  } finally {
    cleanup(root);
  }
});

test("update retries a revision conflict and preserves the other writer's change", async () => {
  const root = mkTmp();
  try {
    const ledger = openLedger({ root: root, now: () => 1000 });
    await ledger.update(state => {
      state.items.base = { value: 0 };
    });
    let runs = 0;
    const result = await ledger.update(state => {
      runs += 1;
      const current = Number(state.items.counter && state.items.counter.value) || 0;
      state.items.counter = { value: current + 1 };
      if (runs === 1) {
        bumpRevisionOnDisk(root, extra => {
          extra.items.external = { value: 7 };
        });
      }
    });
    assert.equal(runs, 2, "the mutator re-runs after a lost CAS race");
    assert.equal(result.revision, 3);
    assert.equal(result.state.items.counter.value, 1);
    assert.equal(result.state.items.external.value, 7);
    const persisted = JSON.parse(fs.readFileSync(ledgerPaths(root).state, "utf8"));
    assert.equal(persisted.revision, 3);
    assert.equal(persisted.items.external.value, 7);
    assert.equal(persisted.items.counter.value, 1);
  } finally {
    cleanup(root);
  }
});

test("update raises StateError after 3 lost CAS races and applies no write", async () => {
  const root = mkTmp();
  try {
    const ledger = openLedger({ root: root, now: () => 1000 });
    await ledger.update(state => {
      state.items.base = { value: 0 };
    });
    let runs = 0;
    await assert.rejects(
      ledger.update(state => {
        runs += 1;
        state.items.marker = { value: runs };
        bumpRevisionOnDisk(root);
      }),
      error => error instanceof StateError && /revision conflict/.test(error.message)
    );
    assert.equal(runs, 3);
    const persisted = JSON.parse(fs.readFileSync(ledgerPaths(root).state, "utf8"));
    assert.equal(persisted.items.marker, undefined, "the losing write must not land");
    assert.equal(persisted.revision, 4);
  } finally {
    cleanup(root);
  }
});

test("update accepts a replacement state object from the mutator", async () => {
  const root = mkTmp();
  try {
    const ledger = openLedger({ root: root, now: () => 1000 });
    await ledger.update(state => {
      state.items.a = { value: 1 };
    });
    const next = await ledger.update(state => {
      const replacement = Object.assign({}, state, {
        items: Object.assign({}, state.items, { b: { value: 2 } }),
      });
      return replacement;
    });
    assert.equal(next.revision, 2);
    assert.deepEqual(Object.keys(next.state.items).sort(), ["a", "b"]);
  } finally {
    cleanup(root);
  }
});

test("concurrent processes never lose a write (CAS + cross-process lock)", async () => {
  const root = mkTmp();
  try {
    // 4 x 5 keeps real contention on the lock for longer than the CI budget that
    // once refused writers (run 47995133964). The child retries StateError by
    // name, which only works while the class keeps its name.
    const workers = 4;
    const rounds = 5;
    const children = [];
    for (let i = 0; i < workers; i += 1) {
      children.push(child(INCREMENT_SCRIPT, { ATL_ROOT: root, ATL_ROUNDS: String(rounds) }));
    }
    await Promise.all(children);
    const ledger = openLedger({ root: root });
    const result = ledger.read();
    assert.equal(result.state.items.counter.value, workers * rounds);
    assert.equal(result.revision, workers * rounds);
    assert.equal((await ledger.log()).length, 0);
  } finally {
    cleanup(root);
  }
});

test("treeHash excludes .trust, changes on edits, and leaves the git index alone", () => {
  const root = mkRepo();
  try {
    const ledger = openLedger({ root: root });
    const first = ledger.treeHash();
    assert.match(first, /^[0-9a-f]{40,64}$/);
    fs.writeFileSync(path.join(root, "a.txt"), "two\n");
    const second = ledger.treeHash();
    assert.notEqual(second, first);
    fs.mkdirSync(path.join(root, ".trust", "manager"), { recursive: true });
    fs.writeFileSync(path.join(root, ".trust", "manager", "state.json"), "{}");
    fs.writeFileSync(path.join(root, ".trust", "manager", "receipt.json"), "{}");
    assert.equal(ledger.treeHash(), second, ".trust/** must stay outside tree_hash");
    fs.writeFileSync(path.join(root, "untracked.txt"), "new\n");
    const third = ledger.treeHash();
    assert.notEqual(third, second, "untracked non-ignored files belong in tree_hash");
    const staged = git(root, ["diff", "--cached", "--name-only"]);
    assert.equal(staged, "", "tree_hash must use a temporary GIT_INDEX_FILE");
    const outside = ledger.treeHash();
    assert.equal(outside, third);
    fs.writeFileSync(path.join(root, ".gitignore"), "ignored.txt" + NL);
    const withIgnoreFile = ledger.treeHash();
    fs.writeFileSync(path.join(root, "ignored.txt"), "ignored" + NL);
    assert.equal(ledger.treeHash(), withIgnoreFile, "git-ignored files stay outside tree_hash");
    assert.equal(git(root, ["status", "--porcelain", "--", "ignored.txt"]), "");
  } finally {
    cleanup(root);
  }
});

test("treeHash survives a repo that gitignores .trust", () => {
  const root = mkRepo();
  try {
    fs.writeFileSync(path.join(root, ".gitignore"), ".trust/" + NL);
    const ledger = openLedger({ root: root });
    const first = ledger.treeHash();
    assert.ok(
      first !== null && /^[0-9a-f]{40,64}$/.test(first),
      "an ignored .trust must not make tree_hash unavailable"
    );
    fs.mkdirSync(path.join(root, ".trust", "manager"), { recursive: true });
    fs.writeFileSync(path.join(root, ".trust", "manager", "state.json"), "{}");
    assert.equal(ledger.treeHash(), first, ".trust/** stays outside tree_hash when it is ignored");
    fs.writeFileSync(path.join(root, "a.txt"), "two\n");
    assert.notEqual(ledger.treeHash(), first, "a real edit still changes tree_hash");
    assert.match(git(root, ["status", "--porcelain", "--ignored", "--", ".trust"]), /^!! \.trust\/$/m);
  } finally {
    cleanup(root);
  }
});

test("the DSH ledger leaves an ATL Core state.json untouched", async () => {
  const root = mkRepo();
  try {
    const coreState = JSON.stringify({ version: 1, revision: 1, tasks: { "T-001": { id: "T-001", status: "triaged" } } }, null, 2) + NL;
    fs.mkdirSync(path.join(root, ".trust", "manager"), { recursive: true });
    fs.writeFileSync(path.join(root, ".trust", "manager", "state.json"), coreState);
    const ledger = openLedger({ root: root });
    assert.equal(ledger.read().corrupt, false, "a Core state is not the DSH ledger");
    await ledger.setRung({ item: "T-001", rung: "L2", cap: "L3", by: "lead" });
    assert.equal(
      fs.readFileSync(path.join(root, ".trust", "manager", "state.json"), "utf8"),
      coreState,
      "Core state stays byte-identical when the DSH ledger writes"
    );
    assert.ok(fs.existsSync(path.join(root, ".trust", "manager", "dsh", "state.json")), "DSH state is separate");
    assert.equal(git(root, ["status", "--porcelain", "--", ".trust/manager/dsh"]).length > 0, true);
  } finally {
    cleanup(root);
  }
});

test("a legacy DSH state moves under dsh/ once and stays readable", () => {
  const root = mkRepo();
  try {
    fs.mkdirSync(path.join(root, ".trust", "manager"), { recursive: true });
    const legacy = {
      version: 1,
      revision: 3,
      seq: 2,
      items: { "T-9": { id: "T-9", title: "legacy item", rung: "L2", evidence: [] } },
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    };
    fs.writeFileSync(path.join(root, ".trust", "manager", "state.json"), JSON.stringify(legacy));
    const ledger = openLedger({ root: root });
    assert.equal(ledger.read().corrupt, false);
    assert.equal(ledger.read().state.items["T-9"].title, "legacy item");
    assert.equal(fs.existsSync(path.join(root, ".trust", "manager", "state.json")), false, "the legacy file moved");
    assert.ok(fs.existsSync(path.join(root, ".trust", "manager", "dsh", "state.json")));
  } finally {
    cleanup(root);
  }
});

test("evidence staleness follows the tree hash, replacement and markStale", async () => {
  const root = mkRepo();
  try {
    const ledger = openLedger({ root: root, now: () => 5000, ttlMs: 60000 });
    await ledger.setRung({ item: "T-1", rung: "L2", cap: "L3", by: "builder" });
    await ledger.recordEvidence({ item: "T-1", question: "what-changed", answer: "touched a", artifact: ["a.txt"] });
    await ledger.recordEvidence({ item: "T-1", question: "why", answer: "because" });
    assert.deepEqual(ledger.missingQuestions("T-1"), [
      "what-could-break",
      "downstream-impact",
      "objective-achieved",
    ]);
    const fresh = ledger.evidence("T-1");
    assert.equal(fresh.length, 2);
    assert.equal(fresh[0].question, "what-changed");
    assert.equal(fresh[0].stale, false);
    assert.equal(fresh[0].reason, null);
    assert.equal(fresh[0].answer, "touched a");
    assert.deepEqual(fresh[0].artifact, ["a.txt"]);
    assert.match(fresh[0].treeHash, /^[0-9a-f]{40,64}$/);

    // one record per question: a second answer replaces the first
    await ledger.recordEvidence({ item: "T-1", question: "why", answer: "because, revised" });
    const replaced = ledger.evidence("T-1");
    assert.equal(replaced.filter(entry => entry.question === "why").length, 1);
    assert.equal(replaced.find(entry => entry.question === "why").answer, "because, revised");

    // editing the tree makes tree-bound evidence stale
    fs.writeFileSync(path.join(root, "a.txt"), "three\n");
    const stale = ledger.evidence("T-1");
    assert.equal(stale.every(entry => entry.stale), true);
    assert.equal(stale[0].reason, "tree-changed");

    // answer the rest at the current tree
    const rest = ["what-could-break", "downstream-impact", "objective-achieved"];
    for (let i = 0; i < rest.length; i += 1) {
      await ledger.recordEvidence({ item: "T-1", question: rest[i], answer: "answered " + rest[i] });
    }
    let verify = ledger.verify("T-1");
    assert.equal(verify.rung, "L2");
    assert.equal(verify.evidenceCount, 5);
    assert.deepEqual(verify.missing, []);
    assert.deepEqual(verify.stale, ["what-changed", "why"]);
    assert.equal(verify.verified, false);

    // re-answering at the current tree clears staleness for that question
    await ledger.recordEvidence({ item: "T-1", question: "what-changed", answer: "touched a again" });
    verify = ledger.verify("T-1");
    assert.deepEqual(verify.stale, ["why"]);

    // an explicit markStale overrides fresh tree-bound evidence
    await ledger.markStale("T-1", "recheck failed: 45/48");
    const marked = ledger.evidence("T-1");
    assert.equal(marked.every(entry => entry.stale), true);
    assert.equal(marked[0].reason, "recheck failed: 45/48");
    assert.equal(ledger.verify("T-1").verified, false);

    // a new evidence record clears the explicit stale flag
    await ledger.recordEvidence({ item: "T-1", question: "why", answer: "because, final" });
    verify = ledger.verify("T-1");
    assert.deepEqual(verify.stale, []);
    assert.equal(verify.verified, true);
    assert.equal(typeof verify.receipt, "string");

    const events = await ledger.log({ item: "T-1" });
    assert.ok(events.filter(event => event.type === "evidence").length >= 8);
    assert.equal(events.filter(event => event.type === "stale").length, 1);
    assert.equal(events.filter(event => event.type === "rung").length, 1);
  } finally {
    cleanup(root);
  }
});

test("evidence without a tree hash goes stale after the TTL", async () => {
  const root = mkTmp();
  let clock = 1000;
  try {
    const ledger = openLedger({ root: root, now: () => clock, ttlMs: 30000 });
    await ledger.recordEvidence({ item: "T-2", question: "why", answer: "because" });
    const fresh = ledger.evidence("T-2")[0];
    assert.equal(fresh.treeHash, null);
    assert.equal(fresh.stale, false);
    clock += 30001;
    const stale = ledger.evidence("T-2")[0];
    assert.equal(stale.stale, true);
    assert.equal(stale.reason, "age");
  } finally {
    cleanup(root);
  }
});

test("tree-bound evidence still ages out after the TTL", async () => {
  const root = mkRepo();
  let clock = 1000;
  try {
    const ledger = openLedger({ root: root, now: () => clock, ttlMs: 30000 });
    await ledger.recordEvidence({ item: "T-AGE", question: "why", answer: "because" });
    const fresh = ledger.evidence("T-AGE")[0];
    assert.equal(typeof fresh.treeHash, "string", "the evidence is tree-bound");
    assert.equal(fresh.stale, false);
    clock += 30001;
    const aged = ledger.evidence("T-AGE")[0];
    assert.equal(aged.stale, true, "a matching tree hash must not short-circuit the age check");
    assert.equal(aged.reason, "age");
  } finally {
    cleanup(root);
  }
});

test("setRung records a rung without evidence and verify leaves it unchanged", async () => {
  const root = mkTmp();
  try {
    const ledger = openLedger({ root: root, now: () => 1000, ttlMs: 60000 });
    const rung = await ledger.setRung({
      item: "T-3",
      rung: "L1",
      cap: "L2",
      by: "lead",
      title: "Tiny task",
    });
    assert.equal(rung.rung, "L1");
    assert.equal(rung.cap, "L2");
    assert.equal(rung.by, "lead");
    assert.equal(rung.title, "Tiny task");
    const verify = ledger.verify("T-3");
    assert.equal(verify.rung, "L1");
    assert.equal(verify.evidenceCount, 0);
    assert.deepEqual(verify.missing, EVIDENCE_QUESTIONS.slice());
    assert.equal(verify.verified, false);
    assert.ok(verify.receipt.includes("Tiny task"));
    const events = await ledger.log({ item: "T-3" });
    assert.equal(events.filter(event => event.type === "rung").length, 1);
  } finally {
    cleanup(root);
  }
});

test("receiptMarkdown is deterministic, portable v1, and names the boundary", async () => {
  const root = mkRepo();
  const clock = 1700000000000;
  try {
    const ledger = openLedger({ root: root, now: () => clock, ttlMs: 60000 });
    await ledger.setRung({
      item: "T-002",
      rung: "L2",
      cap: "L3",
      by: "builder-core",
      title: "Form validation receipt",
    });
    const answers = {
      "what-changed": "validate.ts returns 422 with missing fields",
      why: "empty payloads threw inside parse()",
      "what-could-break": "callers that expect a throw",
      "objective-achieved": "48 of 48 tests pass",
      "downstream-impact": "direct: unit checks; unobserved: live HTTP",
    };
    const artifacts = {
      "what-changed": ["runtime/forms/validate.ts:12"],
      why: [],
      "what-could-break": ["runtime/forms/validate.test.ts"],
      "objective-achieved": ["run R-118"],
      "downstream-impact": [],
    };
    for (let i = 0; i < EVIDENCE_QUESTIONS.length; i += 1) {
      const question = EVIDENCE_QUESTIONS[i];
      await ledger.recordEvidence({
        item: "T-002",
        question: question,
        answer: answers[question],
        artifact: artifacts[question],
      });
    }
    const first = ledger.receiptMarkdown("T-002");
    const second = ledger.receiptMarkdown("T-002");
    assert.equal(first, second, "receipt output must be deterministic");
    const expected = [
      "T-002",
      "Form validation receipt",
      "Rung: L2",
      "cap L3",
      "What changed?",
      "Why?",
      "What could break?",
      "Objective achieved?",
      "Downstream impact?",
      "validate.ts returns 422 with missing fields",
      "runtime/forms/validate.ts:12",
      "2023-11-14T22:13:20.000Z",
      "fresh",
      "## Boundary",
      "mode: local",
      "not verified",
    ];
    for (let i = 0; i < expected.length; i += 1) {
      assert.ok(first.includes(expected[i]), "receipt must include " + JSON.stringify(expected[i]));
    }
    assert.match(first, /^# Trust receipt/m);
  } finally {
    cleanup(root);
  }
});

test("receipts.jsonl is append-only with monotonic seq across processes", async () => {
  const root = mkTmp();
  try {
    const workers = 3;
    const rounds = 4;
    const children = [];
    for (let i = 0; i < workers; i += 1) {
      children.push(child(APPEND_SCRIPT, { ATL_ROOT: root, ATL_ROUNDS: String(rounds) }));
    }
    await Promise.all(children);
    const ledger = openLedger({ root: root });
    const total = workers * rounds;
    const events = await ledger.log();
    assert.equal(events.length, total);
    const seqs = events.map(event => event.seq);
    assert.deepEqual(seqs, Array.from({ length: total }, (value, index) => index + 1));
    assert.equal(new Set(seqs).size, total);
    const before = fs.readFileSync(ledger.paths.receipts, "utf8");
    assert.equal(before.trim().split(NL).length, total);
    const appended = await ledger.append({ type: "probe", item: "X", payload: { n: 99 } });
    assert.equal(appended.seq, total + 1);
    const after = fs.readFileSync(ledger.paths.receipts, "utf8");
    assert.ok(after.startsWith(before), "appends must never rewrite earlier bytes");
    assert.equal((await ledger.log({ item: "X" })).length, total + 1);
    assert.deepEqual(await ledger.log({ item: "none" }), []);
  } finally {
    cleanup(root);
  }
});

test("local and attested boundary reports behave as #114 specifies", async () => {
  const repo = mkRepo();
  try {
    const local = openLedger({ root: repo, mode: "local" });
    const localBoundary = local.boundary();
    assert.equal(localBoundary.mode, "local");
    assert.equal(localBoundary.ok, true);
    assert.deepEqual(localBoundary.checks.map(check => check.name), ["local-mode", "tree-hash"]);
    assert.deepEqual(localBoundary.reasons, []);

    const nonRepo = mkTmp();
    try {
      const outside = openLedger({ root: nonRepo, mode: "local" });
      const reported = outside.boundary();
      assert.equal(reported.ok, false);
      assert.equal(reported.checks[1].ok, false);
      assert.ok(reported.reasons.length > 0);
      assert.equal(outside.treeHash(), null);
      assert.doesNotThrow(() => outside.boundary());
    } finally {
      cleanup(nonRepo);
    }

    const attested = openLedger({
      root: repo,
      mode: "attested",
      now: () => 1700000000000,
      ttlMs: 60000,
    });
    await attested.setRung({ item: "T-1", rung: "L2", cap: "L3", by: "builder" });
    await attested.recordEvidence({
      item: "T-1",
      question: "what-changed",
      answer: "changed a.txt",
      artifact: ["a.txt"],
    });
    const missingReceipt = attested.boundary();
    assert.equal(missingReceipt.ok, false);
    assert.deepEqual(missingReceipt.checks.map(check => check.name), ["receipt-bytes", "tree-hash"]);
    assert.equal(missingReceipt.checks[0].ok, false);

    await attested.writeReceipt("T-1");
    const uncommitted = attested.boundary();
    assert.equal(uncommitted.checks[0].ok, false);
    assert.equal(uncommitted.ok, false);

    git(repo, ["add", "-f", ".trust/manager/dsh/receipt.json"]);
    git(repo, ["commit", "-qm", "receipt"]);
    const committed = attested.boundary();
    assert.equal(committed.ok, true, "a committed receipt on an unchanged tree passes");
    assert.deepEqual(committed.reasons, []);
    assert.ok(attested.receiptMarkdown("T-1").includes("mode: attested"));
    assert.ok(attested.receiptMarkdown("T-1").includes("commit amend"));
    assert.ok(attested.receiptMarkdown("T-1").includes("L3 CI"));

    // 1. an uncommitted edit of the receipt fails the bytes check
    fs.appendFileSync(path.join(repo, ".trust", "manager", "dsh", "receipt.json"), " ");
    const edited = attested.boundary();
    assert.equal(edited.checks[0].ok, false);
    assert.equal(edited.ok, false);
    git(repo, ["checkout", "--", ".trust/manager/dsh/receipt.json"]);
    assert.equal(attested.boundary().ok, true);

    // 2. an amended tree with a stale receipt fails the tree-hash check
    fs.writeFileSync(path.join(repo, "a.txt"), "amended\n");
    const amended = attested.boundary();
    assert.equal(amended.checks[1].ok, false);
    assert.equal(amended.ok, false);
    git(repo, ["checkout", "--", "a.txt"]);
    assert.equal(attested.boundary().ok, true);

    // 3. a new untracked non-ignored file fails the tree-hash check
    fs.writeFileSync(path.join(repo, "new.txt"), "new\n");
    assert.equal(attested.boundary().ok, false);
    fs.rmSync(path.join(repo, "new.txt"));
    assert.equal(attested.boundary().ok, true);
  } finally {
    cleanup(repo);
  }
});

test("corrupt state.json fails quiet on reads and blocks writes with StateError", async () => {
  const root = mkTmp();
  try {
    const ledger = openLedger({ root: root, now: () => 1000, ttlMs: 60000 });
    fs.mkdirSync(path.dirname(ledger.paths.state), { recursive: true });
    fs.writeFileSync(ledger.paths.state, "{ this is not json");
    const read = ledger.read();
    assert.equal(read.revision, 0);
    assert.equal(read.corrupt, true);
    assert.equal(read.state.corrupt, true);
    assert.deepEqual(read.state.items, {});
    assert.deepEqual(ledger.evidence("T-1"), []);
    assert.deepEqual(ledger.missingQuestions("T-1"), EVIDENCE_QUESTIONS.slice());
    assert.doesNotThrow(() => ledger.boundary());
    assert.equal(typeof ledger.receiptMarkdown("T-1"), "string");
    assert.doesNotThrow(() => ledger.lockInfo());

    await assert.rejects(
      ledger.update(state => {
        state.items.x = { value: 1 };
      }),
      error => error instanceof StateError
    );
    await assert.rejects(
      ledger.setRung({ item: "T-1", rung: "L2" }),
      error => error instanceof StateError
    );
    await assert.rejects(
      ledger.recordEvidence({ item: "T-1", question: "why", answer: "x" }),
      error => error instanceof StateError
    );

    // the append-only trail does not depend on snapshot health
    const events = await ledger.log();
    const appended = await ledger.append({ type: "probe", item: "T-1" });
    assert.equal(appended.seq, events.length + 1);

    // an unsupported schema version is treated as corrupt for reads and writes
    fs.writeFileSync(ledger.paths.state, JSON.stringify({ version: 99, revision: 4, items: {} }));
    assert.equal(ledger.read().corrupt, true);
    await assert.rejects(ledger.update(state => {}), error => error instanceof StateError);

    // restoring a valid snapshot makes writes work again
    fs.writeFileSync(
      ledger.paths.state,
      JSON.stringify({
        version: 1,
        revision: 4,
        created_at: new Date(1000).toISOString(),
        updated_at: new Date(1000).toISOString(),
        seq: 1,
        items: {},
      })
    );
    const recovered = await ledger.update(state => {
      state.items.recovered = { value: 1 };
    });
    assert.equal(recovered.revision, 5);
  } finally {
    cleanup(root);
  }
});

test("snapshot writes are atomic renames with no temp litter", async () => {
  const root = mkTmp();
  try {
    const ledger = openLedger({ root: root, now: () => 1000 });
    for (let i = 0; i < 5; i += 1) {
      await ledger.update(state => {
        state.items.counter = { value: i };
      });
    }
    const managerDir = path.dirname(ledger.paths.state);
    const litter = fs.readdirSync(managerDir).filter(name => name.endsWith(".tmp"));
    assert.deepEqual(litter, []);
    const parsed = JSON.parse(fs.readFileSync(ledger.paths.state, "utf8"));
    assert.equal(parsed.version, 1);
    assert.equal(parsed.revision, 5);
    assert.equal(parsed.items.counter.value, 4);
    const info = ledger.lockInfo();
    assert.equal(info.present, false);
    assert.equal((await ledger.log()).length, 0);
  } finally {
    cleanup(root);
  }
});

const HOLD_LOCK_SCRIPT = [
  "import { acquireLock } from " + JSON.stringify(LOCK_URL) + ";",
  "const handle = acquireLock(process.env.ATL_LOCK);",
  "process.stdout.write(\"READY\" + String.fromCharCode(10));",
  "await new Promise(resolve => setTimeout(resolve, Number(process.env.ATL_HOLD_MS)));",
  "handle.release();",
].join(NL);

test("lockInfo reports a live holder in another process without stealing it", async () => {
  const root = mkTmp();
  const lockPath = ledgerPaths(root).lock;
  const proc = spawn(process.execPath, ["--input-type=module", "-e", HOLD_LOCK_SCRIPT], {
    env: Object.assign({}, process.env, { ATL_LOCK: lockPath, ATL_HOLD_MS: "2500" }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  const exited = new Promise(resolve => proc.on("exit", () => resolve()));
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("holder never became ready: " + stderr)), 10000);
      proc.stdout.on("data", chunk => {
        stdout += String(chunk);
        if (stdout.includes("READY")) {
          clearTimeout(timer);
          resolve();
        }
      });
      proc.stderr.on("data", chunk => {
        stderr += String(chunk);
      });
      proc.on("error", error => {
        clearTimeout(timer);
        reject(error);
      });
    });
    const ledger = openLedger({ root: root });
    const info = ledger.lockInfo();
    assert.equal(info.present, true);
    assert.equal(info.ours, false);
    assert.equal(info.stale, false);
    assert.equal(info.reason, "live-holder");
    assert.equal(info.owner.pid, proc.pid);
  } finally {
    await exited;
    cleanup(root);
  }
});

test("ledger refuses a symlinked .trust directory instead of writing outside the root", async function () {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "atl-ledger-symlink-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "atl-ledger-outside-"));
  try {
    fs.symlinkSync(outside, path.join(root, ".trust"));
    assert.throws(
      () => openLedger({ root: root, now: () => 1000 }),
      (error) => error instanceof StateError && /symlink/i.test(error.message),
    );
    assert.equal(fs.existsSync(path.join(outside, "manager")), false, "no write escaped through the symlink");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
