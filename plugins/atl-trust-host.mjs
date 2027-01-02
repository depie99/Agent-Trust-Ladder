// ATL DSH host plugin: pre-execute gate, recheck job, snapshot/action/receipt routes, /trust /verify /gates.
// ============================================================================
// atl-trust-host.mjs - DSH host plugin (P2) for the ATL native surfaces.
//
// Cordis plugin module: export const name, inject, Config, apply(ctx, config).
// It is importable from the package root with node:test and no DSH packages.
//
// Surfaces wired here (docs/dsh-trust-surfaces.md):
//   R07/R08  tools/pre-execute participant (engine.evaluateGate)
//   R09/R19  ctx.jobs recheck worker with updateProgress("atl verify T-002 - 61%")
//   R20      toast data comes from the ledger through the snapshot
//   R22/R23  ctx.commands.register: /trust, /verify, /gates
//   web      ctx.connection.fetch.register: GET /api/atl/trust/snapshot,
//            POST /api/atl/trust/action, GET /api/atl/trust/receipt
//   R25      plugin Config schema: surface toggles
//
// Fail quiet: every registration is feature-detected and individually isolated.
// A host without a service keeps the tool-only behaviour, and a failing
// registration never breaks plugin loading. The gate participant returns next()
// on any ATL error and logs at most once.
// ============================================================================

import {
  classify,
  evaluateGate,
  evidenceHash,
  policy,
  openSessionLedger,
  recordGateDecision,
  recordSelection,
  recordToggle,
  recordToast,
  runRecheck,
  startRecheck,
} from "../dsh/lib/engine.mjs";
import { EVIDENCE_QUESTIONS } from "../dsh/lib/ledger.mjs";
import { computeSnapshot, readQuestions, resolveConfig } from "../dsh/lib/store.mjs";
import { formatGatesReport, formatTrustReport, formatVerifyText } from "../dsh/lib/format.mjs";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { exec } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

let parseHostPatch;
try {
  const pluginRequire = createRequire(import.meta.url);
  const parserPath = pluginRequire.resolve("@deepseek-ai/dsh-fs-patch");
  ({ parsePatch: parseHostPatch } = await import(pathToFileURL(parserPath)));
} catch (error) {
  if (process.env.DSH_HOST_DIR) {
    const hostRequire = createRequire(path.resolve(process.env.DSH_HOST_DIR, "package.json"));
    const parserPath = hostRequire.resolve("@deepseek-ai/dsh-fs-patch");
    ({ parsePatch: parseHostPatch } = await import(pathToFileURL(parserPath)));
  }
}
function parsePatchWithHost(patch) {
  if (!parseHostPatch) throw new Error("DSH host parser location is unavailable");
  return parseHostPatch(patch);
}

// A fresh project has no DSH trust ledger. Without one every surface hides and
// /trust has nothing to show, so the owner can never reach the feature. Create
// the empty store on demand: no evidence and no assessment, just an honest L0
// that the UI can render.
async function ensureSessionLedger(rootPath, config) {
  try {
    const ledger = openSessionLedger({ root: rootPath, config: config });
    const read = ledger.read();
    if (read.corrupt || fs.existsSync(ledger.paths.state)) return false;
    await ledger.update(state => state);
    return true;
  } catch {
    /* the caller's fail-quiet path stays in charge */
    return false;
  }
}

export const name = "atl-trust";
export const inject = ["tools", "commands", "jobs", "connection"];

export const DEFAULT_CONFIG = Object.freeze({
  gate: true,
  verdict: true,
  panel: true,
  ladderFile: "references/ladder.md",
  staleDays: 7,
  root: "",
  taskClass: "feature_work",
  verifyCommand: "",
});

function booleanOr(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

export function normalizeConfig(raw) {
  const input = raw && typeof raw === "object" ? raw : {};
  const staleDays = Number.isFinite(input.staleDays) ? Math.max(1, Math.min(365, Math.floor(input.staleDays))) : DEFAULT_CONFIG.staleDays;
  return {
    gate: booleanOr(input.gate, DEFAULT_CONFIG.gate),
    verdict: booleanOr(input.verdict, DEFAULT_CONFIG.verdict),
    panel: booleanOr(input.panel, DEFAULT_CONFIG.panel),
    ladderFile: typeof input.ladderFile === "string" && input.ladderFile.length > 0 ? input.ladderFile : DEFAULT_CONFIG.ladderFile,
    staleDays: staleDays,
    root: typeof input.root === "string" ? input.root : DEFAULT_CONFIG.root,
    taskClass: typeof input.taskClass === "string" && input.taskClass.length > 0 ? input.taskClass : DEFAULT_CONFIG.taskClass,
    verifyCommand: typeof input.verifyCommand === "string" ? input.verifyCommand.trim() : DEFAULT_CONFIG.verifyCommand,
  };
}

// A configured verifier runs the project's own checks in the repo root. Its exit
// status is the verdict; stale answers are re-bound only after it passes (engine
// verifyOnce). No command means the recheck is evidence-only and stale blocks.
export function makeVerifier(config, root) {
  const command = config && typeof config.verifyCommand === "string" ? config.verifyCommand.trim() : "";
  if (!command) return undefined;
  return async function verifier(context) {
    const treeHash = context && context.treeHash ? context.treeHash : null;
    return await new Promise((resolve) => {
      exec(command, { cwd: root, timeout: 600000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || stdout || error.message || "verifier failed").trim().slice(0, 500);
          resolve({ ok: false, detail: detail || "verifier failed", treeHash, passed: 0, total: 5 });
          return;
        }
        resolve({ ok: true, detail: null, treeHash, passed: 5, total: 5, verifierHash: verifierIdentity(command) });
      });
    });
  };
}

function validateConfig(raw) {
  const input = raw === undefined || raw === null ? {} : raw;
  if (typeof input !== "object" || Array.isArray(input)) {
    return { issues: [{ message: "config must be an object", path: [] }] };
  }
  const issues = [];
  ["gate", "verdict", "panel"].forEach((key) => {
    if (input[key] !== undefined && typeof input[key] !== "boolean") {
      issues.push({ message: key + " must be a boolean", path: [key] });
    }
  });
  if (input.staleDays !== undefined && (!Number.isFinite(input.staleDays) || input.staleDays < 1)) {
    issues.push({ message: "staleDays must be a positive number", path: ["staleDays"] });
  }
  if (input.root !== undefined && typeof input.root !== "string") {
    issues.push({ message: "root must be a string", path: ["root"] });
  }
  if (input.ladderFile !== undefined && typeof input.ladderFile !== "string") {
    issues.push({ message: "ladderFile must be a string", path: ["ladderFile"] });
  }
  if (input.taskClass !== undefined && (typeof input.taskClass !== "string" || !Object.hasOwn(policy.TASK_CLASSES, input.taskClass))) {
    issues.push({ message: "taskClass must name a supported task class", path: ["taskClass"] });
  }
  if (input.verifyCommand !== undefined && typeof input.verifyCommand !== "string") {
    issues.push({ message: "verifyCommand must be a string", path: ["verifyCommand"] });
  }
  if (issues.length > 0) return { issues: issues };
  return { value: normalizeConfig(input) };
}

// A hand-written Standard Schema v1 validator (docs/user/develop/basic/config.md:
// "Cordis accepts any Standard Schema validator"). It is callable like a
// schemastery schema so a direct Config(raw) call also returns the resolved
// values, and it needs no host package at import time (keeps node --test green).
export function createConfigSchema() {
  const schema = function (raw) {
    const result = validateConfig(raw);
    if (result.issues) {
      const detail = result.issues.map((issue) => issue.path.join(".") + " " + issue.message).join("; ");
      throw new Error("invalid ATL config: " + detail);
    }
    return result.value;
  };
  schema["~standard"] = {
    version: 1,
    vendor: "atl-trust",
    validate: validateConfig,
  };
  return schema;
}

export const Config = createConfigSchema();

function errorMessage(error) {
  if (!error) return "unknown error";
  return error.message ? String(error.message) : String(error);
}

function sessionIdOf(value) {
  try {
    const agent = value && value.agent;
    if (!agent) return null;
    const direct = agent.sessionId !== undefined ? agent.sessionId
      : agent.session && agent.session.id !== undefined ? agent.session.id
      : null;
    return typeof direct === "string" ? direct : null;
  } catch (error) {
    return null;
  }
}

function makeLogger() {
  let logged = false;
  return function logOnce(where, error) {
    if (logged) return;
    logged = true;
    try {
      console.warn("[atl-trust] " + where + " unavailable: " + errorMessage(error));
    } catch (ignore) {
      // logging must never break the plugin
    }
  };
}

// Evidence intake: the one write the plugin itself owns. The five questions are
// fixed by the ledger; every answer must be non-empty, and a missing artifact
// is allowed only when the proof is a statement with no file behind it.
function normalizeAnswers(answers) {
  const rows = Array.isArray(answers) ? answers : [];
  const normalized = [];
  for (const row of rows) {
    const question = row && typeof row.question === "string" ? row.question : "";
    const answer = row && typeof row.answer === "string" ? row.answer.trim() : "";
    if (!EVIDENCE_QUESTIONS.includes(question)) {
      throw new Error("Unknown evidence question: " + JSON.stringify(question));
    }
    if (!answer) throw new Error("An empty answer is not evidence: " + question);
    const artifact = row && typeof row.artifact === "string" && row.artifact.trim().length > 0
      ? row.artifact.trim()
      : null;
    normalized.push({ question: question, answer: answer, artifact: artifact });
  }
  if (normalized.length === 0) throw new Error("at least one answer is required");
  return normalized;
}

async function recordAnswers(rootPath, config, itemId, answers) {
  const ledger = openSessionLedger({ root: rootPath, config: config });
  const rows = normalizeAnswers(answers).map((row) => ({
    ...row,
    artifactHash: row.artifact ? hashArtifactUnderRoot(rootPath, row.artifact) : undefined,
  }));
  const recorded = [];
  for (const row of rows) {
    await ledger.recordEvidence({
      item: itemId,
      question: row.question,
      answer: row.answer,
      artifact: row.artifact,
      artifactHash: row.artifactHash,
    });
    recorded.push(row.question);
  }
  return recorded;
}

// An invented artifact path is the cheapest way to fabricate evidence: before a
// proof is stamped, its artifact must exist as a file under the workspace root,
// and its sha256 goes into the evidence entry so later edits to the file are
// detectable. Direct ledger writers (seed, conformance) keep their own contract.
function hashArtifactUnderRoot(rootPath, artifact) {
  const rootDir = path.resolve(rootPath);
  const resolved = path.resolve(rootDir, artifact);
  if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) {
    throw new Error("artifact escapes the workspace root: " + artifact);
  }
  let stats;
  try {
    stats = fs.statSync(resolved);
  } catch (error) {
    throw new Error("artifact does not exist under the workspace root: " + artifact);
  }
  if (!stats.isFile()) throw new Error("artifact is not a file: " + artifact);
  // A symlink inside the root may point outside it: compare real paths so a
  // link cannot smuggle out-of-root bytes into a stamped proof.
  let rootReal = rootDir;
  let real = resolved;
  try {
    rootReal = fs.realpathSync(rootDir);
    real = fs.realpathSync(resolved);
  } catch (error) {
    throw new Error("artifact path could not be resolved: " + artifact);
  }
  if (real !== rootReal && !real.startsWith(rootReal + path.sep)) {
    throw new Error("artifact escapes the workspace root: " + artifact);
  }
  return createHash("sha256").update(fs.readFileSync(real)).digest("hex");
}

let rootAccessErrorLogged = false;

function logRootAccessError(error) {
  if (rootAccessErrorLogged) return;
  rootAccessErrorLogged = true;
  try {
    console.warn("[atl-trust] workspace registry unavailable: " + errorMessage(error));
  } catch (ignore) {
    // logging must never break the plugin
  }
}

// Resolve the project root from the host workspace registry without touching
// the guarded context property. On a live Cordis host (0.2.3-alpha.4) reading
// a service that is not in `inject` throws synchronously, so a
// `ctx.workspaceRegistry || ...` fallback never reaches the reflector; #139
// fixed the same read in the panel. `reflect.get(name, false)` is the
// non-throwing door and keeps the service optional, so a host without a
// registry still gets the tool-only behaviour instead of a hard dependency.
function workspaceRootOf(ctx, onError, requireStarted, operation, sessionId) {
  if (!ctx) return "";
  let registry = null;
  try {
    registry = typeof ctx.reflect?.get === "function"
      ? ctx.reflect.get("workspaceRegistry", requireStarted === true)
      : ctx.workspaceRegistry;
  } catch (error) {
    onError(error);
    return "";
  }
  if (!registry) return "";
  try {
    const rows = typeof registry.list === "function" ? registry.list() : (Array.isArray(registry.workspaces) ? registry.workspaces : []);
    if (operation?.agent || sessionId) {
      const owner = sessionId && rows.find((row) => Array.isArray(row?.sessionIds) && row.sessionIds.includes(sessionId));
      if (typeof owner?.path === "string" && path.isAbsolute(owner.path)) return owner.path;
      const session = operation?.agent?.session ?? (sessionId ? ctx.get?.("sessions", false)?.get(sessionId) : undefined);
      const cwd = workingDirectoryOf(ctx, session);
      if (!cwd || !path.isAbsolute(cwd)) return "";
      const canonicalCwd = canonicalDirectory(cwd);
      if (!canonicalCwd) return "";
      let closest = "";
      for (const row of rows) {
        if (typeof row?.path !== "string" || !path.isAbsolute(row.path)) continue;
        const candidate = canonicalDirectory(row.path);
        if (candidate && candidate.length > closest.length && relativeTarget(candidate, canonicalCwd) !== null) {
          closest = candidate;
        }
      }
      return closest;
    }
    const row = rows.find((item) => item && (item.active === true || item.selected === true)) || rows[0];
    return row && typeof row.path === "string" ? row.path : "";
  } catch (error) {
    onError(error);
    return "";
  }
}

function workingDirectoryOf(ctx, session) {
  return session && (ctx.get?.("workingDirectory", false)?.get(session) ?? session.header?.cwd);
}

function canonicalDirectory(directory) {
  try {
    return fs.realpathSync(directory);
  } catch {
    return "";
  }
}

export function apply(ctx, rawConfig) {
  const logOnce = makeLogger();
  // A bundle must never take the host down: anything that throws here is logged
  // once and the host keeps booting without the ATL surfaces (fail quiet).
  try {
    const config = normalizeConfig(rawConfig);
    const previewRoots = readPreviewRoots();
    const root = function (operation, sessionId = sessionIdOf(operation)) {
      return config.root || workspaceRootOf(ctx, logRootAccessError, false, operation, sessionId);
    };
    // Activation asks only for a started service: before init finishes the
    // registry is provided but not usable, and that is not an error to report.
    const initialRoot = config.root.length > 0 ? config.root : workspaceRootOf(ctx, logRootAccessError, true);
    // Activation owns the one write; the snapshot route only waits for it.
    // The seed is per apply(): a second workspace (or a second instance in one
    // process) must seed its own ledger instead of inheriting the first one's
    // promise and silently skipping its write.
    const seed = { pending: initialRoot ? ensureSessionLedger(initialRoot, config) : null };
    // The workspace service is provided before its async init finishes, so a
    // plugin that activates early sees a registry that is "not started yet".
    // Wait for the service to become active, then seed once. Deferring keeps
    // the write in activation instead of turning the first GET into a write,
    // and a fresh workspace is no longer left without a ledger.
    if (!initialRoot && typeof ctx.inject === "function") {
      try {
        ctx.inject(["workspaceRegistry"], function (scoped) {
          if (seed.pending) return;
          const resolved = workspaceRootOf(scoped, logRootAccessError);
          if (resolved) seed.pending = ensureSessionLedger(resolved, config);
        });
      } catch (error) {
        logOnce("workspace activation", error);
      }
    }
    registerDelegationMask(ctx, config, logOnce);
    const checkGuard = registerGuard(ctx, config, root, logOnce);
    registerGate(ctx, config, root, logOnce, checkGuard);
    registerRoutes(ctx, config, root, logOnce, previewRoots, seed);
    registerCommands(ctx, config, root, logOnce);
    registerTools(ctx, config, root, logOnce);
  } catch (error) {
    logOnce("apply", error);
  }
}

// ---- #113: final pre-dispatch authorization -----------------------------

function verifierIdentity(command) {
  return createHash("sha256").update(command).digest("hex");
}

function isDelegated(agent) {
  return agent?.session?.header?.origin === "subagent";
}

export function guardDenial(reason, code = "ATL_TOOL_CEILING") {
  return { reason, info: { name: "AtlPolicyError", code } };
}

// #174: a refusal backed by a real task-class ceiling comparison shares one
// message so the operator sees which class bound the action and both levels.
export function ceilingRefusalMessage(taskClass, ceiling, requiredLevel) {
  return "ATL's " + taskClass + " ceiling L" + ceiling + " does not delegate this action." +
    " This action requires L" + requiredLevel + ".";
}

function relativeTarget(root, target) {
  const relative = path.relative(root, target);
  return path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep)
    ? null
    : relative.split(path.sep).join("/");
}

// New files have no real path yet. Resolve their deepest existing ancestor
// so ordinary creates and paths through existing symlinks use the same check.
function resolveTarget(target) {
  try {
    return fs.realpathSync(target);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const parent = path.dirname(target);
    if (parent === target) throw error;
    if (fs.lstatSync(target, { throwIfNoEntry: false })) throw error;
    return path.join(resolveTarget(parent), path.basename(target));
  }
}

function verifiedCompletion(root, config, target, sessionId) {
  if (!target || !sessionId || !config.verifyCommand) return false;
  const ledger = openSessionLedger({ root, config });
  const read = ledger.read();
  const record = Object.hasOwn(read.state.items, target) ? read.state.items[target] : null;
  if (read.corrupt || !record) return false;

  const verification = ledger.readLog({ item: target, strict: true })
    .findLast((event) => event.type === "recheck-start" || event.type === "recheck-end");
  const receipt = verification?.payload;
  if (verification?.type !== "recheck-end" || receipt?.ok !== true || receipt.verified !== true ||
      receipt.sessionId !== sessionId || receipt.verifierHash !== verifierIdentity(config.verifyCommand) ||
      receipt.evidenceHash !== evidenceHash(record)) return false;

  const tree = ledger.treeHash();
  if (!tree || tree !== receipt.treeHash || ledger.read().revision !== read.revision) return false;
  const ttlMs = config.staleDays * 86400000;
  const now = Date.now();
  if (!Number.isFinite(verification.ts) || verification.ts > now || now - verification.ts > ttlMs) return false;
  return readQuestions(record, { treeHash: tree, now, ttlMs })
    .every((question) => question.status === "ok" && question.answer.trim() && question.treeHash === tree);
}

function hardDenial(ctx, config, root, exec, checkReceipt) {
  const { name, arguments: args, agent } = exec;
  const completionField = args?.action !== "complete" ? null
    : name === "update_goal" ? "goal_id" : name === "team_task_update" ? "task_id" : null;
  const action = classify({ toolName: name, args });
  if (!completionField && action.requiredLevel === 0) return undefined;
  if (!agent) return guardDenial("ATL requires a workspace session for this action.", "ATL_SESSION_REQUIRED");
  const requiredLevel = completionField ? policy.EDIT_REQUIRED_LEVEL : action.requiredLevel;
  if (isDelegated(agent) && requiredLevel > 2) {
    return guardDenial("ATL caps delegated sessions at L2. This action requires L" + requiredLevel + ".");
  }
  if (policy.IRREVERSIBILITY_CAP < requiredLevel && action.irreversible) {
    return guardDenial("ATL does not delegate this irreversible action.");
  }

  const workspace = root(exec);
  if (!workspace || !path.isAbsolute(workspace) || exec.environment) {
    return guardDenial("ATL cannot resolve a local workspace for this action.", "ATL_WORKSPACE_REQUIRED");
  }
  const ledgerRoot = fs.realpathSync(workspace);
  const cwd = workingDirectoryOf(ctx, agent.session);
  if (!cwd || !path.isAbsolute(cwd)) {
    return guardDenial("ATL cannot resolve the session working directory.", "ATL_WORKSPACE_REQUIRED");
  }
  const sessionRoot = fs.realpathSync(cwd);
  if (relativeTarget(ledgerRoot, sessionRoot) === null) {
    return guardDenial("ATL policy for this workspace does not cover the session directory.", "ATL_WORKSPACE_REQUIRED");
  }
  const paths = policy.pathsForAction(name, args, parsePatchWithHost);
  if (action.action === "edit" && paths.length === 0) {
    return guardDenial("ATL cannot determine the edit targets.");
  }
  for (const target of paths) {
    const resolved = path.resolve(sessionRoot, target);
    const requested = relativeTarget(ledgerRoot, resolved);
    const canonical = relativeTarget(ledgerRoot, resolveTarget(resolved));
    if ([requested, canonical].some((candidate) =>
      candidate === null || candidate.toLowerCase().split("/")[0] === ".trust")) {
      return guardDenial("ATL does not delegate edits outside the workspace or to its trust ledger.");
    }
    for (const candidate of [requested, canonical]) {
      const taskClass = policy.taskClassForPath(candidate);
      const ceiling = policy.classCeiling(taskClass);
      if (requiredLevel > ceiling) {
        return guardDenial(ceilingRefusalMessage(taskClass, ceiling, requiredLevel));
      }
    }
  }
  // An unsupported declared class never reached a real ceiling comparison
  // (its fallback ceiling could not support formatted levels), so it keeps a
  // dedicated honest reason instead of a #174 message that would contradict
  // itself (#174, OCR).
  if (!Object.hasOwn(policy.TASK_CLASSES, config.taskClass)) {
    return guardDenial("ATL does not support the workspace's declared task class " + config.taskClass + ".");
  }
  const configCeiling = policy.classCeiling(config.taskClass);
  const actionCeiling = policy.classCeiling(action.taskClass);
  const ceiling = Math.min(configCeiling, actionCeiling);
  // Name the class that bound the comparison: the workspace's declared class
  // unless the action's own class caps lower (#174).
  if (requiredLevel > ceiling) {
    return guardDenial(ceilingRefusalMessage(
      actionCeiling < configCeiling ? action.taskClass : config.taskClass, ceiling, requiredLevel));
  }
  if (completionField && checkReceipt) {
    const target = args[completionField];
    const goal = name === "update_goal";
    const kind = goal ? "goal" : "team-task";
    const revision = goal ? args.revision : args.expected_revision;
    if (sessionRoot === ledgerRoot && typeof target === "string" && target &&
        Number.isSafeInteger(revision) && revision > 0 &&
        verifiedCompletion(ledgerRoot, config, kind + ":" + target + ":" + revision, sessionIdOf(exec))) {
      return undefined;
    }
    return guardDenial("ATL requires a current verifier receipt for this exact completion target and session.", "ATL_COMPLETION_UNVERIFIED");
  }
  return undefined;
}

function registerDelegationMask(ctx, config, logOnce) {
  if (!config.gate || typeof ctx?.tools?.guard !== "function" || typeof ctx.on !== "function") return;
  // The host unwinds scoped effects at agent disposal. Also release them on
  // ATL unload so a disabled or reloaded plugin leaves no stale restrictions.
  const masks = new Map();
  const deny = [...policy.EDITABLE_TOOL_NAMES].filter((name) =>
    name !== "str_replace_editor" && name !== "str_replace_based_edit_tool");
  ctx.on("agent/created", ({ agent }) => {
    if (!isDelegated(agent) || masks.has(agent)) return;
    try {
      masks.set(agent, agent.ctx.tools.restrict({ deny }));
    } catch (error) {
      logOnce("delegation mask", error);
    }
  });
  ctx.on("agent/disposed", ({ agent }) => {
    const dispose = masks.get(agent);
    masks.delete(agent);
    dispose?.();
  });
  ctx.effect?.(() => () => {
    for (const dispose of masks.values()) dispose();
    masks.clear();
  });
}

function registerGuard(ctx, config, root, logOnce) {
  if (!config.gate || typeof ctx?.tools?.guard !== "function") return undefined;
  const check = (exec, checkReceipt = true) => {
    try {
      return hardDenial(ctx, config, root, exec, checkReceipt);
    } catch (error) {
      logOnce("guard", error);
      return guardDenial("ATL could not read the policy inputs for this action.", "ATL_POLICY_UNAVAILABLE");
    }
  };
  ctx.tools.guard((exec) => check(exec));
  return check;
}

// ---- R07/R08: the tools/pre-execute participant ---------------------------

function registerGate(ctx, config, root, logOnce, checkGuard) {
  if (!config.gate) return;
  if (!ctx || typeof ctx.on !== "function") {
    logOnce("gate", new Error("ctx.on is missing"));
    return;
  }
  try {
    ctx.on("tools/pre-execute", async function (exec, next) {
      // Stop hard denials before ATL can offer an approval. The final guard
      // still runs when an earlier host listener short-circuits this waterfall.
      const denial = checkGuard?.(exec, false);
      if (denial) return { kind: "deny", ...denial };
      try {
        const activeRoot = root(exec);
        if (typeof exec?.name === "string" && activeRoot) {
          const decision = await evaluateGate({
            toolName: exec.name,
            args: exec.arguments,
            root: activeRoot,
            sessionId: sessionIdOf(exec),
            config,
            ctx,
            deps: { verify: makeVerifier(config, activeRoot) },
          });
          if (decision && decision.kind !== "allow") return decision;
        }
      } catch (error) {
        logOnce("gate", error);
      }
      // An ATL pass clears only ATL's restriction. Preserve the host verdict
      // and propagate downstream failures without invoking another policy twice.
      return next();
    });
  } catch (error) {
    logOnce("gate", error);
  }
}

// ---- web routes: snapshot, action, receipt --------------------------------

function parsePercent(text) {
  if (typeof text !== "string") return null;
  const match = /(\d{1,3})\s*%/.exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
}

// Dev-only fixture switch for break-ui: ATL_PREVIEW_ROOTS is a JSON map of
// { name: absolute directory } roots inside the host cwd. It is never set in
// production; when absent the route is the normal single-root snapshot.
function readPreviewRoots() {
  const raw = process.env.ATL_PREVIEW_ROOTS;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const base = process.cwd();
    const out = {};
    for (const [name, dir] of Object.entries(parsed || {})) {
      if (typeof dir !== "string") continue;
      const resolved = path.resolve(dir);
      if (resolved !== base && !resolved.startsWith(base + path.sep)) continue;
      if (!fs.existsSync(resolved)) continue;
      out[name] = resolved;
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch (error) {
    return null;
  }
}

function routeSessionId(url) {
  return url.searchParams.get("session") || url.searchParams.get("sessionId") || null;
}

function registerRoutes(ctx, config, root, logOnce, previewRoots, seed) {
  const connection = ctx && ctx.connection;
  const fetch = connection && connection.fetch;
  if (!fetch || typeof fetch.register !== "function") {
    logOnce("routes", new Error("ctx.connection.fetch.register is missing"));
    return;
  }
  const json = function (value, status) {
    return Response.json(value, { status: status || 200, headers: { "cache-control": "no-store" } });
  };
  const register = function (path, methods, handler) {
    try {
      fetch.register({
        path: path,
        methods: methods,
        requestBody: "buffered",
        async fetch(request) {
          try {
            return await handler(request);
          } catch (error) {
            return json({ error: errorMessage(error) }, 400);
          }
        },
      });
    } catch (error) {
      logOnce("route " + path, error);
    }
  };

  register("/api/atl/trust/snapshot", ["GET"], async function (request) {
    const url = new URL(request.url);
    const sessionId = routeSessionId(url);
    const preview = url.searchParams.get("preview") || "";
    const previewRoot = previewRoots && preview ? previewRoots[preview] : null;
    const activeRoot = previewRoot || root(null, sessionId);
    if (!activeRoot) return json({ healthy: false, version: 1, error: "No active workspace." }, 200);
    if (seed && seed.pending) { try { await seed.pending; } catch { /* the read stays fail-quiet */ } }
    const computed = await computeSnapshot({ root: activeRoot, sessionId: sessionId, config: config });
    const snapshot = previewRoots ? Object.assign({}, computed, {
      preview: { options: Object.keys(previewRoots), current: preview || Object.keys(previewRoots)[0] },
    }) : computed;
    return json(overlayJobProgress(snapshot, ctx));
  });

  register("/api/atl/trust/action", ["POST"], async function (request) {
    let body = {};
    try {
      body = await request.json();
    } catch (error) {
      body = {};
    }
    const action = body && typeof body.action === "string" ? body.action : "";
    const sessionId = (typeof body?.sessionId === "string" && body.sessionId)
      || (typeof body?.session === "string" && body.session)
      || routeSessionId(new URL(request.url));
    const activeRoot = root(null, sessionId);
    if (!activeRoot) return json({ error: "No active workspace." }, 400);
    if (action === "recheck") {
      const snapshot = await computeSnapshot({ root: activeRoot, sessionId: sessionId, config: config });
      const itemId = typeof body.itemId === "string" && body.itemId.length > 0 ? body.itemId : snapshot.verdict.itemId;
      if (!itemId) return json({ error: "No receipt to recheck." }, 400);
      const started = startRecheck(itemId, { root: activeRoot, sessionId: sessionId, config: config, ctx: ctx, verify: makeVerifier(config, activeRoot) });
      return json({ jobId: started.jobId, itemId: itemId, label: started.label });
    }
    if (action === "record-evidence") {
      const itemId = typeof body.itemId === "string" ? body.itemId.trim() : "";
      if (!itemId) return json({ error: "itemId is required." }, 400);
      let recorded = [];
      try {
        recorded = await recordAnswers(activeRoot, config, itemId, body.answers);
      } catch (error) {
        return json({ error: errorMessage(error) }, 400);
      }
      // The session that recorded the proofs owns the selection, so its tab
      // says "Receipt T-001" while other sessions honestly see the workspace's
      // latest receipt.
      if (sessionId) {
        try { await recordSelection({ root: activeRoot, itemId: itemId, sessionId: sessionId }); } catch (error) { /* selection is best effort */ }
      }
      const snapshot = await computeSnapshot({ root: activeRoot, sessionId: sessionId, config: config });
      const complete = EVIDENCE_QUESTIONS.every(function (key) {
        return snapshot.questions.some(function (row) { return row && row.key === key && row.status === "ok"; });
      });
      return json({ ok: true, itemId: itemId, recorded: recorded, complete: complete });
    }
    if (action === "select-item") {
      const itemId = typeof body.itemId === "string" && body.itemId.length > 0 ? body.itemId : null;
      if (!itemId) return json({ error: "itemId is required." }, 400);
      await recordSelection({ root: activeRoot, itemId: itemId, sessionId: sessionId });
      const snapshot = await computeSnapshot({ root: activeRoot, sessionId: sessionId, config: config });
      return json({ ok: true, itemId: itemId, verdict: snapshot.verdict });
    }
    if (action === "toggle") {
      const id = typeof body.id === "string" ? body.id : "";
      const surface = resolveConfig({ pluginConfig: config }).surfaces.find((row) => row.id === id);
      if (!surface) return json({ error: "Unknown toggle." }, 400);
      await recordToggle({ root: activeRoot, id: id, enabled: body.enabled !== false, sessionId: sessionId });
      const snapshot = await computeSnapshot({ root: activeRoot, sessionId: sessionId, config: config });
      return json({ ok: true, config: snapshot.config });
    }
    if (action === "approve" || action === "reject") {
      await recordGateDecision({
        root: activeRoot,
        itemId: typeof body.itemId === "string" ? body.itemId : null,
        decision: action,
        toolName: typeof body.toolName === "string" ? body.toolName : null,
        sessionId: sessionId,
      });
      return json({ ok: true, action: action });
    }
    return json({ error: "Unknown action." }, 400);
  });

  register("/api/atl/trust/receipt", ["GET"], async function (request) {
    const url = new URL(request.url);
    const itemId = url.searchParams.get("item") || "";
    if (!itemId) return json({ error: "item is required." }, 400);
    const preview = url.searchParams.get("preview") || "";
    const previewRoot = previewRoots && preview ? previewRoots[preview] : null;
    const activeRoot = previewRoot || root(null, routeSessionId(url));
    if (!activeRoot) return json({ error: "No active workspace." }, 400);
    const ledger = openSessionLedger({ root: activeRoot, config: config });
    const read = ledger.read();
    const record = read.state && read.state.items ? read.state.items[itemId] : null;
    return json({
      itemId: itemId,
      title: record && record.title ? record.title : null,
      rung: record && record.rung ? record.rung : null,
      treeHash: ledger.treeHash(),
      mode: ledger.mode,
      markdown: ledger.receiptMarkdown(itemId),
    });
  });
}

function overlayJobProgress(snapshot, ctx) {
  if (!snapshot || !snapshot.recheck || snapshot.recheck.jobId === null || snapshot.recheck.jobId === undefined) return snapshot;
  const jobs = ctx && ctx.jobs;
  if (!jobs || typeof jobs.get !== "function") return snapshot;
  try {
    const view = jobs.get(snapshot.recheck.jobId);
    if (!view || typeof view !== "object") return snapshot;
    const status = typeof view.status === "string" ? view.status : "running";
    if (status === "completed" || status === "killed" || status === "failed") {
      return Object.assign({}, snapshot, { recheck: null });
    }
    const percent = parsePercent(view.progress);
    if (percent === null) return snapshot;
    const recheck = Object.assign({}, snapshot.recheck, { percent: percent });
    return Object.assign({}, snapshot, {
      recheck: recheck,
      jobs: [{ id: recheck.jobId, label: recheck.label, progressLine: recheck.label + " \u00b7 " + String(percent) + "%" }],
    });
  } catch (error) {
    return snapshot;
  }
}

// ---- R22/R23: commands ----------------------------------------------------

function registerCommands(ctx, config, root, logOnce) {
  const commands = ctx && ctx.commands;
  if (!commands || typeof commands.register !== "function") {
    logOnce("commands", new Error("ctx.commands.register is missing"));
    return;
  }
  const register = function (definition) {
    try {
      commands.register(definition);
    } catch (error) {
      logOnce("command " + definition.name, error);
    }
  };

  register({
    name: "trust",
    description: "Open the ATL trust profile in the side pane (/trust [receipt] <item>)",
    input: { hint: "[receipt] <item>" },
    handler: async function (invocation) {
      const raw = invocation && typeof invocation.rawInput === "string" ? invocation.rawInput.trim() : "";
      const sessionId = sessionIdOf(invocation);
      try {
        const activeRoot = root(invocation, sessionId);
        if (!activeRoot) return { kind: "error", text: "No active workspace." };
        await ensureSessionLedger(activeRoot, config);
        if (/^receipt/i.test(raw)) {
          const snapshot = await computeSnapshot({ root: activeRoot, sessionId: sessionId, config: config });
          const itemId = raw.replace(/^receipt/i, "").trim() || snapshot.verdict.itemId;
          if (!itemId) return { kind: "error", text: "No receipt selected. Record evidence first." };
          const ledger = openSessionLedger({ root: activeRoot, config: config });
          return { kind: "success", text: ledger.receiptMarkdown(itemId) };
        }
        if (raw.length > 0) {
          try { await recordSelection({ root: activeRoot, itemId: raw, sessionId: sessionId }); } catch (error) { /* selection is best effort */ }
        }
        const snapshot = await computeSnapshot({ root: activeRoot, sessionId: sessionId, config: config });
        const text = formatTrustReport(snapshot, { ledgerRoot: activeRoot });
        try { await recordToast({ root: activeRoot, text: text, tone: "success", sessionId: sessionId }); } catch (error) { logOnce("toast trust", error); }
        return { kind: "success", text: text };
      } catch (error) {
        logOnce("command trust", error);
        return { kind: "error", text: "ATL trust store is unavailable: " + errorMessage(error) };
      }
    },
  });

  register({
    name: "verify",
    description: "Re-run stale receipts as a job (/verify <item>)",
    input: { hint: "<item>" },
    handler: async function (invocation) {
      const raw = invocation && typeof invocation.rawInput === "string" ? invocation.rawInput.trim() : "";
      const sessionId = sessionIdOf(invocation);
      try {
        const activeRoot = root(invocation, sessionId);
        if (!activeRoot) return { kind: "error", text: "No active workspace." };
        const snapshot = await computeSnapshot({ root: activeRoot, sessionId: sessionId, config: config });
        const itemId = raw || snapshot.verdict.itemId;
        if (!itemId) return { kind: "error", text: "No receipt to re-run." };
        startRecheck(itemId, { root: activeRoot, sessionId: sessionId, config: config, ctx: ctx, verify: makeVerifier(config, activeRoot) });
        return { kind: "success", text: formatVerifyText(snapshot, itemId) };
      } catch (error) {
        logOnce("command verify", error);
        return { kind: "error", text: "ATL recheck is unavailable: " + errorMessage(error) };
      }
    },
  });

  register({
    name: "gates",
    description: "List open gates",
    handler: async function (invocation) {
      const sessionId = sessionIdOf(invocation);
      try {
        const activeRoot = root(invocation, sessionId);
        if (!activeRoot) return { kind: "error", text: "No active workspace." };
        const snapshot = await computeSnapshot({ root: activeRoot, sessionId: sessionId, config: config });
        const text = formatGatesReport(snapshot);
        try { await recordToast({ root: activeRoot, text: text, tone: "success", sessionId: sessionId }); } catch (error) { logOnce("toast gates", error); }
        return { kind: "success", text: text };
      } catch (error) {
        logOnce("command gates", error);
        return { kind: "error", text: "ATL gates are unavailable: " + errorMessage(error) };
      }
    },
  });
}

// ---- Evidence intake tools -------------------------------------------------
// The plugin used to be a viewer: receipts came only from the conformance
// seeder because no surface could write an answer. These two tools are the
// producer. `atl_trust_record` writes the five proofs (the first write creates
// the item, which is what arms the gate); `atl_trust_verify` runs the project's
// own check and returns the rung it earned. No seed, no fake data.
function registerTools(ctx, config, root, logOnce) {
  const tools = ctx && ctx.tools;
  if (!tools || typeof tools.register !== "function") return;
  const register = function (definition) {
    try {
      tools.register(definition);
    } catch (error) {
      logOnce("tool " + definition.name, error);
    }
  };
  const output = {
    schema: { type: "object", additionalProperties: true },
    render: function (_args, value) { return [{ type: "text", text: JSON.stringify(value) }]; },
  };

  register({
    name: "atl_trust_record",
    description:
      "Record ATL trust proofs for an item. Each answer must describe what actually happened; "
      + "`artifact` is a real path to the evidence (diff, note, check, scope) relative to the workspace root. "
      + "The first proof creates the item and arms the gate. Recording does not raise the rung by itself: "
      + "call atl_trust_verify to run the project's check and sit the ladder.",
    parameters: {
      type: "object",
      properties: {
        item: { type: "string", description: "Item/task id, for example T-002." },
        answers: {
          type: "array",
          items: {
            type: "object",
            properties: {
              question: { type: "string", enum: EVIDENCE_QUESTIONS.slice() },
              answer: { type: "string", description: "What actually happened, in one or two sentences." },
              artifact: { type: "string", description: "Path to the proof artifact, relative to the workspace root." },
            },
            required: ["question", "answer"],
          },
        },
      },
      required: ["item", "answers"],
    },
    output: output,
    execute: async function (args, exec) {
      const activeRoot = root(exec);
      if (!activeRoot) throw new Error("No active workspace.");
      const item = args && typeof args.item === "string" ? args.item.trim() : "";
      if (!item) throw new Error("item is required.");
      const recorded = await recordAnswers(activeRoot, config, item, args && args.answers);
      const snapshot = await computeSnapshot({ root: activeRoot, sessionId: sessionIdOf(exec), config: config });
      const complete = EVIDENCE_QUESTIONS.every(function (key) {
        return snapshot.questions.some(function (row) { return row && row.key === key && row.status === "ok"; });
      });
      return {
        item: item,
        recorded: recorded,
        complete: complete,
        rung: snapshot.rung ? snapshot.rung.label : null,
        next: complete
          ? "call atl_trust_verify to run the check and sit the ladder"
          : "record the remaining proofs, then call atl_trust_verify",
      };
    },
  });

  register({
    name: "atl_trust_verify",
    description:
      "Run the ATL evidence check for an item: the project's configured verifyCommand (or, when none is "
      + "set, an evidence-only freshness check that caps the rung at L2), bind the answers to the current "
      + "tree, and return the rung earned. For completion, use goal:<goal_id>:<revision> or team-task:<task_id>:<revision> in the calling session.",
    // The project's own check can be a full test suite; give it the same ceiling
    // the recheck verifier has instead of the default tool timeout.
    timeoutMs: 600000,
    parameters: {
      type: "object",
      properties: {
        item: { type: "string", description: "Item/task id; defaults to the newest receipt." },
      },
    },
    output: output,
    execute: async function (args, exec) {
      const activeRoot = root(exec);
      if (!activeRoot) throw new Error("No active workspace.");
      let item = args && typeof args.item === "string" ? args.item.trim() : "";
      if (!item) {
        const current = await computeSnapshot({ root: activeRoot, sessionId: sessionIdOf(exec), config: config });
        item = current.verdict && current.verdict.itemId ? String(current.verdict.itemId) : "";
      }
      if (!item) throw new Error("No receipt to verify; record at least one proof first.");
      const verdict = await runRecheck(item, {
        root: activeRoot,
        sessionId: sessionIdOf(exec),
        config: config,
        ctx: ctx,
        verify: makeVerifier(config, activeRoot),
      });
      const snapshot = await computeSnapshot({ root: activeRoot, sessionId: sessionIdOf(exec), config: config });
      return {
        item: item,
        ok: Boolean(verdict && verdict.ok),
        detail: verdict && verdict.detail ? String(verdict.detail)
          : (verdict && verdict.verified === false ? "self-attested: no verifier configured, the rung is capped at L2" : null),
        passed: verdict && Number.isFinite(verdict.passed) ? verdict.passed : 0,
        total: verdict && Number.isFinite(verdict.total) ? verdict.total : EVIDENCE_QUESTIONS.length,
        rung: snapshot.rung ? snapshot.rung.label : null,
        verdict: snapshot.verdict,
      };
    },
  });
}

export { classify, evaluateGate, computeSnapshot };
