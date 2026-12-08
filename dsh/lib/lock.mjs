// ============================================================================
// ATL ledger lock: container-safe cross-process mutual exclusion.
//
// Lock payload: { pid, starttime, boot_id, created_at }.
//   Linux  -> boot_id from /proc/sys/kernel/random/boot_id, starttime = field 22
//             of /proc/<pid>/stat.
//   macOS  -> kern.bootsessionuuid (starttime is unavailable there).
//   Other  -> { pid, created_at } plus a TTL.
//
// Acquisition retries LOCK_RETRY_ATTEMPTS x LOCK_RETRY_MS (+/-25% jitter) and
// then raises StateError. A lock held by a dead pid, a previous boot, or a
// recycled pid (same pid + same boot + different starttime) is stealable. A
// live holder is not. Release removes the file only while the payload is still
// ours.
//
// Budget size (evidence): the ledger holds this lock across writeJsonAtomic's
// fsync, which can take hundreds of milliseconds on a loaded CI runner. The
// original 3 x 250ms budget (750ms) made three concurrent writers fail
// spuriously; CI run 47995133964 failed exactly there. 8 x 250ms keeps the
// refusal bounded at about two seconds while covering a slow fsync hold, and
// the jitter stops waiting processes from retrying in lockstep.
//
// Dependency-free: Node 22 stdlib only. No DSH imports.
// ============================================================================

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

export class StateError extends Error {
  constructor(message) {
    super(message);
    // Error.name stays "Error" unless a subclass says otherwise; callers catch
    // this class by name across a process or module boundary (the ledger's
    // retry loops do), so the name is part of the contract.
    this.name = "StateError";
  }
}

export const LOCK_RETRY_ATTEMPTS = 8;
export const LOCK_RETRY_MS = 250;
export const DEFAULT_LOCK_TTL_MS = 30000;

let cachedBootId;

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    return null;
  }
}

// Boot identity for the running kernel. Stable for the life of one boot.
export function currentBootId() {
  if (cachedBootId !== undefined) return cachedBootId;
  cachedBootId = null;
  const linux = readText("/proc/sys/kernel/random/boot_id");
  if (linux && linux.trim()) {
    cachedBootId = linux.trim();
    return cachedBootId;
  }
  if (process.platform === "darwin") {
    const candidates = ["/usr/sbin/sysctl", "sysctl"];
    for (let i = 0; i < candidates.length; i += 1) {
      try {
        const out = execFileSync(candidates[i], ["-n", "kern.bootsessionuuid"], {
          encoding: "utf8",
          timeout: 2000,
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        if (out) {
          cachedBootId = out;
          return cachedBootId;
        }
      } catch (error) {
        // try the next sysctl location
      }
    }
  }
  return cachedBootId;
}

// Field 22 of /proc/<pid>/stat (process start time in clock ticks since boot).
// The comm field (field 2) may contain spaces and parentheses, so parse from
// the last ')' instead of splitting the whole line.
export function processStartTime(pid) {
  const stat = readText("/proc/" + String(pid) + "/stat");
  if (!stat) return null;
  const close = stat.lastIndexOf(")");
  if (close < 0) return null;
  const fields = stat.slice(close + 1).trim().split(/ +/);
  // fields[0] is field 3 (state); field 22 is fields[19].
  const starttime = fields[19];
  return starttime === undefined ? null : String(starttime);
}

export function pidExists(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (error) {
    return Boolean(error && error.code === "EPERM");
  }
}

function resolveNow(now) {
  if (typeof now === "function") return now();
  if (typeof now === "number" && Number.isFinite(now)) return now;
  return Date.now();
}

export function ownIdentity(now) {
  return {
    pid: process.pid,
    starttime: processStartTime(process.pid),
    boot_id: currentBootId(),
    created_at: resolveNow(now),
  };
}

export function readLockBytes(lockPath) {
  try {
    return fs.readFileSync(lockPath);
  } catch (error) {
    return null;
  }
}

export function parseLockBytes(bytes) {
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(bytes.toString("utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (error) {
    return null;
  }
}

export function readLock(lockPath) {
  return parseLockBytes(readLockBytes(lockPath));
}

function identityString(value) {
  return value === undefined || value === null ? "" : String(value);
}

// Same pid, boot and start time. created_at is ignored so a process can
// recognise its own lock without remembering the acquisition timestamp.
export function sameHolder(a, b) {
  if (!a || !b) return false;
  return identityString(a.pid) === identityString(b.pid)
    && identityString(a.starttime) === identityString(b.starttime)
    && identityString(a.boot_id) === identityString(b.boot_id);
}

export function sameIdentity(a, b) {
  return sameHolder(a, b)
    && Number(a.created_at || 0) === Number(b.created_at || 0);
}

// Why a lock is or is not stealable.
//   different-boot  -> previous boot (container restarted)
//   dead-pid        -> the recorded process no longer exists
//   recycled-pid    -> same pid + same boot but a different starttime
//   ttl-expired     -> fallback payload (no boot id / starttime) older than TTL
//   live-holder     -> a live owner from this boot
export function lockStaleness(owner, options = {}) {
  const ttlMs = options.ttlMs === undefined ? DEFAULT_LOCK_TTL_MS : options.ttlMs;
  const now = resolveNow(options.now);
  const bootId = options.bootId === undefined ? currentBootId() : options.bootId;
  if (!owner || typeof owner !== "object" || Array.isArray(owner)) {
    return { stale: true, reason: "unreadable" };
  }
  const pid = Number(owner.pid);
  if (!Number.isInteger(pid) || pid <= 0) return { stale: true, reason: "no-pid" };
  const created = Number(owner.created_at);
  const age = now - (Number.isFinite(created) ? created : 0);
  const ownerBoot = identityString(owner.boot_id) || null;
  const ownerStart = identityString(owner.starttime) || null;
  if (ownerBoot && bootId && ownerBoot !== identityString(bootId)) {
    return { stale: true, reason: "different-boot" };
  }
  if (!pidExists(pid)) return { stale: true, reason: "dead-pid" };
  const liveStart = processStartTime(pid);
  if (ownerStart && liveStart && ownerStart !== String(liveStart)) {
    return { stale: true, reason: "recycled-pid" };
  }
  if (!ownerBoot || !ownerStart || !liveStart) {
    if (ttlMs > 0 && age > ttlMs) return { stale: true, reason: "ttl-expired" };
    return { stale: false, reason: "live-fallback" };
  }
  return { stale: false, reason: "live-holder" };
}

function sleepSync(ms) {
  if (!(ms > 0)) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function makeHandle(lockPath, identity) {
  let released = false;
  return {
    path: lockPath,
    owner: Object.assign({}, identity),
    release() {
      if (released) return false;
      released = true;
      const current = readLock(lockPath);
      if (!current || !sameIdentity(current, identity)) return false;
      try {
        fs.rmSync(lockPath, { force: true });
        return true;
      } catch (error) {
        return false;
      }
    },
  };
}

export function acquireLock(lockPath, options = {}) {
  const ttlMs = options.ttlMs === undefined ? DEFAULT_LOCK_TTL_MS : options.ttlMs;
  const attempts = options.attempts === undefined ? LOCK_RETRY_ATTEMPTS : options.attempts;
  const retryMs = options.retryMs === undefined ? LOCK_RETRY_MS : options.retryMs;
  const identity = options.identity
    ? Object.assign({}, options.identity)
    : ownIdentity(options.now);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  let lastReason = "uncontended";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, "wx", 0o600);
      try {
        fs.writeSync(fd, JSON.stringify(identity) + "\n");
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      return makeHandle(lockPath, identity);
    } catch (error) {
      if (!error || (error.code !== "EEXIST" && error.code !== "EPERM")) throw error;
      const bytes = readLockBytes(lockPath);
      const owner = parseLockBytes(bytes);
      const verdict = lockStaleness(owner, { now: options.now, ttlMs });
      lastReason = verdict.reason;
      if (verdict.stale) {
        // Compare-and-delete: only remove the exact payload inspected above, so
        // two stealers cannot delete a freshly acquired replacement lock.
        const reread = readLockBytes(lockPath);
        if (bytes && reread && reread.equals(bytes)) {
          try {
            fs.rmSync(lockPath, { force: true });
          } catch (error2) {
            // another process won the race; the next attempt re-inspects
          }
        }
        continue;
      }
      if (attempt < attempts) {
        // Jitter (+/-25%) desynchronises waiters that would otherwise retry in
        // lockstep and keep losing to the same holder.
        sleepSync(Math.max(1, Math.round(retryMs * (0.75 + Math.random() * 0.5))));
      }
    }
  }
  throw new StateError(
    "could not acquire lock " + lockPath + " after " + attempts + " x " + retryMs + "ms (jittered)"
    + " (last observed holder: " + lastReason + ")"
  );
}

// Diagnostics only. Never throws and never mutates the lock.
export function lockInfo(lockPath, options = {}) {
  const ttlMs = options.ttlMs === undefined ? DEFAULT_LOCK_TTL_MS : options.ttlMs;
  const bytes = readLockBytes(lockPath);
  if (bytes === null) {
    return { path: lockPath, present: false, owner: null, ours: false, stale: false, reason: "absent", ttlMs };
  }
  const owner = parseLockBytes(bytes);
  if (!owner) {
    return { path: lockPath, present: true, owner: null, ours: false, stale: true, reason: "unreadable", ttlMs };
  }
  const verdict = lockStaleness(owner, { now: options.now, ttlMs });
  return {
    path: lockPath,
    present: true,
    owner,
    ours: sameHolder(owner, ownIdentity(options.now)),
    stale: verdict.stale,
    reason: verdict.reason,
    ttlMs,
  };
}
