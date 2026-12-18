// Regression guard for issue #168: the web snapshot poll must never block
// the host event loop. computeSnapshot used to call the synchronous
// ledger.treeHash() (three execFileSync git commands, fresh temp index per
// call => full worktree rehash) on every 1s client poll, stalling every
// other request the single-loop DSH host serves. The fix routes snapshots
// through treeHashAsync() (child-process git, single-flight, fresh index,
// no stale-result reuse) while sync treeHash() remains the
// exact receipt/attestation path.
//
// node --test Agent-Trust-Ladder/dsh/test/snapshot_latency_test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { openLedger } from "../lib/ledger.mjs";
import { computeSnapshot } from "../lib/store.mjs";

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

// A repo with enough content that `git add -A` into a cold index takes a
// human-perceptible time (~100MB). Small repos would let a synchronous
// implementation pass the non-blocking assertions by being merely fast.
function mkBigRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "atl-snapshot-latency-"));
  git(root, ["init", "-q"]);
  const chunk = 256 * 1024;
  for (let i = 0; i < 400; i++) {
    fs.writeFileSync(path.join(root, "blob" + i + ".bin"), crypto.randomBytes(chunk));
  }
  git(root, ["add", "-A"]);
  git(root, ["commit", "-qm", "init"]);
  return root;
}

function cleanup(root) {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (error) { /* best effort */ }
}

async function seedLedger(root) {
  const ledger = openLedger({ root: root });
  await ledger.update((state) => {
    state.items.seed = { value: 1 };
  });
  assert.ok(fs.existsSync(ledger.paths.state), "seeded ledger state must exist (healthy snapshot)");
}

test("computeSnapshot does not block the event loop while hashing the tree", async () => {
  const root = mkBigRepo();
  try {
    await seedLedger(root);
    let timerFiredAt = null;
    const started = Date.now();
    const snapshotPromise = computeSnapshot({ root: root, sessionId: null, config: {} });
    const timer = new Promise((resolve) => {
      setTimeout(() => {
        timerFiredAt = Date.now() - started;
        resolve();
      }, 25);
    });
    const snapshot = await snapshotPromise;
    const resolvedAt = Date.now() - started;
    await timer;
    assert.equal(snapshot.healthy, true);
    assert.ok(snapshot.verdict.treeHash, "healthy snapshot carries a tree hash");
    assert.ok(
      timerFiredAt < resolvedAt,
      "25ms timer fired at " + timerFiredAt + "ms, snapshot resolved at " + resolvedAt +
        "ms: the event loop was blocked by synchronous git work (issue #168)"
    );
  } finally {
    cleanup(root);
  }
});

test("treeHashAsync explicit TTL caches per root across instances; default recomputes", async () => {
  const root = mkBigRepo();
  try {
    const first = openLedger({ root: root });
    const h1 = await first.treeHashAsync({ ttlMs: 60000 });
    assert.match(h1, /^[0-9a-f]{40,64}$/);

    fs.writeFileSync(path.join(root, "blob0.bin"), crypto.randomBytes(1024));
    const second = openLedger({ root: root });
    const h2 = await second.treeHashAsync({ ttlMs: 60000 });
    assert.equal(h2, h1, "fresh instance must reuse the module-level cache within TTL");

    const h3 = await second.treeHashAsync({ ttlMs: 0 });
    assert.notEqual(h3, h1, "ttlMs=0 must recompute after the tree changed");
    assert.equal(await second.treeHashAsync({ ttlMs: 60000 }), h3);

    fs.writeFileSync(path.join(root, "blob0.bin"), crypto.randomBytes(2048));
    const h4 = await second.treeHashAsync();
    assert.notEqual(h4, h3, "default (no TTL) must always recompute: a moved tree must be seen as moved");
  } finally {
    cleanup(root);
  }
});

test("concurrent snapshots single-flight and agree on the tree hash", async () => {
  const root = mkBigRepo();
  try {
    await seedLedger(root);
    const [a, b, c] = await Promise.all([
      computeSnapshot({ root: root, sessionId: null, config: {} }),
      computeSnapshot({ root: root, sessionId: "s1", config: {} }),
      computeSnapshot({ root: root, sessionId: "s2", config: {} }),
    ]);
    assert.ok(a.verdict.treeHash);
    assert.equal(b.verdict.treeHash, a.verdict.treeHash);
    assert.equal(c.verdict.treeHash, a.verdict.treeHash);
  } finally {
    cleanup(root);
  }
});

test("treeHashAsync parity with sync treeHash() on a clean tree", async () => {
  const root = mkBigRepo();
  try {
    const ledger = openLedger({ root: root });
    const sync = ledger.treeHash();
    const asyncValue = await ledger.treeHashAsync({ ttlMs: 0 });
    assert.equal(asyncValue, sync, "async and sync hashes must agree on identical content");
  } finally {
    cleanup(root);
  }
});

test("snapshot and receipt hashes agree as a workspace path is ignored and unignored", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "atl-snapshot-ignore-"));
  try {
    git(root, ["init", "-q"]);
    await seedLedger(root);
    fs.writeFileSync(path.join(root, "generated.txt"), "generated output\n");
    const ledger = openLedger({ root });
    const assertParity = async () => {
      const snapshot = await computeSnapshot({ root, sessionId: null, config: {} });
      assert.equal(snapshot.verdict.treeHash, ledger.treeHash().slice(0, 7));
      return snapshot.verdict.treeHash;
    };

    await assertParity();
    const ignore = path.join(root, ".gitignore");
    fs.writeFileSync(ignore, "generated.txt\n");
    const ignored = await assertParity();
    fs.writeFileSync(path.join(root, "generated.txt"), "regenerated output\n");
    assert.equal(await assertParity(), ignored);
    fs.writeFileSync(ignore, "");
    assert.notEqual(await assertParity(), ignored);
  } finally {
    cleanup(root);
  }
});
