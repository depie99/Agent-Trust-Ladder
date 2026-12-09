// Tests for the container-safe ledger lock (ATL issue #114).
//
// node --test Agent-Trust-Ladder/dsh/test/    (Node 22, no dependencies)

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  DEFAULT_LOCK_TTL_MS,
  LOCK_RETRY_ATTEMPTS,
  LOCK_RETRY_MS,
  StateError,
  acquireLock,
  currentBootId,
  lockInfo,
  lockStaleness,
  processStartTime,
  readLock,
} from "../lib/lock.mjs";

const NL = "\n";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const LOCK_URL = pathToFileURL(path.join(HERE, "..", "lib", "lock.mjs")).href;

function mkTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "atl-lock-"));
}

function cleanup(root) {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch (error) {
    // best effort
  }
}

function lockFileFor(root) {
  return path.join(root, ".trust", "manager", "dsh", "state.lock");
}

function writeLock(lockPath, payload) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(lockPath, JSON.stringify(payload) + NL);
}

// Holder process: acquire the lock, announce readiness, hold, release.
const HOLD_SCRIPT = [
  "import { acquireLock } from " + JSON.stringify(LOCK_URL) + ";",
  "const handle = acquireLock(process.env.ATL_LOCK);",
  "process.stdout.write(\"READY\" + String.fromCharCode(10));",
  "await new Promise(resolve => setTimeout(resolve, Number(process.env.ATL_HOLD_MS)));",
  "handle.release();",
].join(NL);

function spawnHolder(lockPath, holdMs) {
  const proc = spawn(process.execPath, ["--input-type=module", "-e", HOLD_SCRIPT], {
    env: Object.assign({}, process.env, {
      ATL_LOCK: lockPath,
      ATL_HOLD_MS: String(holdMs),
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("holder did not become ready: " + stderr)), 10000);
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
    proc.on("exit", codeValue => {
      if (!stdout.includes("READY")) {
        clearTimeout(timer);
        reject(new Error("holder exited before becoming ready (" + codeValue + "): " + stderr));
      }
    });
  });
  const exited = new Promise(resolve => proc.on("exit", () => resolve()));
  return { proc: proc, ready: ready, exited: exited, stderr: () => stderr };
}

test("retry budget matches the #114 contract: 8 x 250ms (raised from 3 x 250ms)", () => {
  // The original 750ms budget refused legitimate holders whose fsync took longer
  // on a loaded CI runner (run 47995133964). Two layers now cover that: this
  // bounded budget, and the ledger's own retry loop once StateError is catchable
  // by name.
  assert.equal(LOCK_RETRY_ATTEMPTS, 8);
  assert.equal(LOCK_RETRY_MS, 250);
  assert.equal(DEFAULT_LOCK_TTL_MS, 30000);
});

test("StateError keeps its class name so callers can retry it", () => {
  const error = new StateError("nope");
  assert.ok(error instanceof Error);
  assert.equal(error.name, "StateError");
  assert.equal(String(error), "StateError: nope");
});

test("lockStaleness distinguishes a live holder from every stealable state", () => {
  const boot = currentBootId();
  const start = processStartTime(process.pid);
  assert.equal(lockStaleness(null).reason, "unreadable");
  assert.equal(lockStaleness({ created_at: Date.now() }).reason, "no-pid");
  assert.equal(lockStaleness({ pid: "nope" }).reason, "no-pid");
  assert.equal(
    lockStaleness({ pid: process.pid, starttime: start, boot_id: "some-other-boot", created_at: Date.now() }).reason,
    "different-boot"
  );
  if (boot && start) {
    const live = lockStaleness({ pid: process.pid, starttime: start, boot_id: boot, created_at: Date.now() });
    assert.equal(live.stale, false);
    assert.equal(live.reason, "live-holder");
    const recycled = lockStaleness({ pid: process.pid, starttime: start + "0", boot_id: boot, created_at: Date.now() });
    assert.equal(recycled.stale, true);
    assert.equal(recycled.reason, "recycled-pid");
  }
  // fallback payload: no boot id / starttime, so a TTL decides
  assert.equal(lockStaleness({ pid: process.pid, created_at: Date.now() }, { ttlMs: 30000 }).stale, false);
  const expired = lockStaleness({ pid: process.pid, created_at: Date.now() - 60000 }, { ttlMs: 30000 });
  assert.equal(expired.stale, true);
  assert.equal(expired.reason, "ttl-expired");
  // a dead pid is stale even when the payload looks fresh
  assert.equal(lockStaleness({ pid: 2147483646, created_at: Date.now() }).stale, true);
});

test("lockInfo is fail-quiet on absent and unreadable locks", () => {
  const root = mkTmp();
  try {
    const lockPath = lockFileFor(root);
    const absent = lockInfo(lockPath);
    assert.equal(absent.present, false);
    assert.equal(absent.stale, false);
    assert.equal(absent.reason, "absent");
    assert.equal(absent.ours, false);
    writeLock(lockPath, { garbage: true });
    writeLock(lockPath, "not-an-object");
    fs.writeFileSync(lockPath, "this is not json at all" + NL);
    const unreadable = lockInfo(lockPath);
    assert.equal(unreadable.present, true);
    assert.equal(unreadable.owner, null);
    assert.equal(unreadable.stale, true);
    assert.equal(unreadable.reason, "unreadable");
  } finally {
    cleanup(root);
  }
});

test("a live holder in another process is not stolen; the caller raises StateError", async () => {
  const root = mkTmp();
  const lockPath = lockFileFor(root);
  const holder = spawnHolder(lockPath, 600);
  try {
    await holder.ready;
    const started = Date.now();
    // Explicit small budget: this test is about the refusal, not about how long
    // the default budget waits (the contract test pins that separately).
    assert.throws(
      () => acquireLock(lockPath, { attempts: 3, retryMs: 60 }),
      error => error instanceof StateError && /could not acquire lock/.test(error.message)
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 90, "bounded retry should wait about 2 x 60ms, saw " + elapsed + "ms");
    assert.ok(elapsed < 3000, "bounded retry should be bounded, saw " + elapsed + "ms");
    const owner = readLock(lockPath);
    assert.equal(owner.pid, holder.proc.pid, "the live holder keeps the lock");
    const info = lockInfo(lockPath);
    assert.equal(info.present, true);
    assert.equal(info.ours, false);
    assert.equal(info.stale, false);
    assert.equal(info.reason, "live-holder");
  } finally {
    await holder.exited;
  }
  try {
    const handle = acquireLock(lockPath);
    assert.equal(readLock(lockPath).pid, process.pid);
    assert.equal(handle.release(), true);
    assert.equal(readLock(lockPath), null);
  } finally {
    cleanup(root);
  }
});

test("a live holder that releases inside the default budget is waited out, not refused", async () => {
  // The regression behind CI run 47995133964: a holder legitimately kept the
  // lock across a slow fsync and every waiter refused before it released.
  const root = mkTmp();
  const lockPath = lockFileFor(root);
  const holder = spawnHolder(lockPath, 700);
  try {
    await holder.ready;
    const handle = acquireLock(lockPath);
    assert.equal(readLock(lockPath).pid, process.pid, "the waiter acquired the lock after the holder released");
    assert.equal(handle.release(), true);
  } finally {
    await holder.exited;
    cleanup(root);
  }
});

test("a dead pid lock is taken over", async () => {
  const root = mkTmp();
  try {
    const lockPath = lockFileFor(root);
    const dead = spawn(process.execPath, ["-e", "process.exit(0)"], { stdio: "ignore" });
    const deadPid = dead.pid;
    await new Promise(resolve => dead.on("exit", resolve));
    writeLock(lockPath, {
      pid: deadPid,
      starttime: "1",
      boot_id: currentBootId() || "test-boot",
      created_at: Date.now() - 1000,
    });
    const verdict = lockStaleness(readLock(lockPath));
    assert.equal(verdict.stale, true);
    assert.equal(verdict.reason, "dead-pid");
    const handle = acquireLock(lockPath);
    assert.equal(handle.owner.pid, process.pid);
    assert.equal(readLock(lockPath).pid, process.pid);
    handle.release();
  } finally {
    cleanup(root);
  }
});

test("a lock from a previous boot is taken over even while the pid is alive", () => {
  const root = mkTmp();
  try {
    const lockPath = lockFileFor(root);
    writeLock(lockPath, {
      pid: process.pid,
      starttime: processStartTime(process.pid),
      boot_id: "boot-id-from-a-previous-container-run",
      created_at: Date.now() - 1000,
    });
    const verdict = lockStaleness(readLock(lockPath));
    assert.equal(verdict.stale, true);
    assert.equal(verdict.reason, "different-boot");
    const handle = acquireLock(lockPath);
    assert.equal(handle.owner.pid, process.pid);
    handle.release();
  } finally {
    cleanup(root);
  }
});

test("a recycled pid (same pid + same boot + different starttime) is taken over", t => {
  const liveStart = processStartTime(process.pid);
  if (!liveStart) {
    t.skip("no /proc starttime on this platform");
    return;
  }
  const root = mkTmp();
  try {
    const lockPath = lockFileFor(root);
    const recycledStart = liveStart + "0";
    writeLock(lockPath, {
      pid: process.pid,
      starttime: recycledStart,
      boot_id: currentBootId() || "test-boot",
      created_at: Date.now() - 1000,
    });
    const verdict = lockStaleness(readLock(lockPath));
    assert.equal(verdict.stale, true);
    assert.equal(verdict.reason, "recycled-pid");
    const handle = acquireLock(lockPath);
    assert.equal(handle.owner.pid, process.pid);
    assert.equal(handle.owner.starttime, liveStart);
    handle.release();
  } finally {
    cleanup(root);
  }
});

test("an unreadable lock payload is replaced instead of deadlocking", () => {
  const root = mkTmp();
  try {
    const lockPath = lockFileFor(root);
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(lockPath, "not json at all" + NL);
    const handle = acquireLock(lockPath);
    const owner = readLock(lockPath);
    assert.equal(owner.pid, process.pid);
    assert.equal(owner.boot_id, currentBootId());
    assert.equal(handle.release(), true);
  } finally {
    cleanup(root);
  }
});

test("release removes the lock only while the payload is still ours", () => {
  const root = mkTmp();
  try {
    const lockPath = lockFileFor(root);
    const handle = acquireLock(lockPath);
    writeLock(lockPath, {
      pid: process.pid + 1,
      starttime: "1",
      boot_id: "other-boot",
      created_at: Date.now(),
    });
    assert.equal(handle.release(), false);
    assert.notEqual(readLock(lockPath), null);
    fs.rmSync(lockPath, { force: true });
    const second = acquireLock(lockPath);
    assert.equal(second.release(), true);
    assert.equal(readLock(lockPath), null);
  } finally {
    cleanup(root);
  }
});
