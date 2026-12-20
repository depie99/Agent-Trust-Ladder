// Tests for the ATL DSH host plugin (P2): registrations, gate decisions,
// routes, commands, Config, and fail-quiet behaviour against a fake ctx.
//
// The plugin must be importable by node --test with no DSH packages (the host
// provides tools/commands/jobs/connection at runtime; this test records them).
//
// node --test Agent-Trust-Ladder/dsh/test/host_plugin_test.mjs   (Node 22, no deps)

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { EVIDENCE_QUESTIONS, openLedger } from "../lib/ledger.mjs";
import { computeSnapshot } from "../lib/store.mjs";
import {
  DEFAULT_CONFIG,
  Config,
  apply,
  inject,
  name,
  normalizeConfig,
} from "../../plugins/atl-trust-host.mjs";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);

function mkRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "atl-p2-host-"));
}

// The tree hash is a git tree, so staleness needs a real repository. A repo
// with one committed file is the smallest thing that can go stale.
function gitRoot() {
  const root = mkRoot();
  const git = function (args) { execFileSync("git", args, { cwd: root, stdio: "ignore" }); };
  git(["init", "-q"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "ATL test"]);
  fs.writeFileSync(path.join(root, "app.js"), "export const value = 1;\n");
  fs.writeFileSync(path.join(root, "check.txt"), "fail\n");
  fs.writeFileSync(path.join(root, "check.mjs"), "import fs from \"node:fs\";\nprocess.exit(fs.readFileSync(\"check.txt\", \"utf8\").includes(\"pass\") ? 0 : 1);\n");
  git(["add", "-A"]);
  git(["commit", "-qm", "init"]);
  return root;
}

function cleanup(root) {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (error) { /* best effort */ }
}

async function seed(options) {
  const opts = options && typeof options === "object" ? options : {};
  const now = opts.now === undefined ? NOW : opts.now;
  const ledger = openLedger({ root: opts.root, now: function () { return now; }, ttlMs: 7 * DAY });
  const item = opts.item || "T-002";
  await ledger.setRung({ item: item, rung: "L3", by: "Rowan", title: "runtime/forms/**" });
  const answers = Number.isInteger(opts.answers) ? opts.answers : EVIDENCE_QUESTIONS.length;
  for (let i = 0; i < answers; i += 1) {
    await ledger.recordEvidence({
      item: item,
      question: EVIDENCE_QUESTIONS[i],
      answer: "answer " + i,
      artifact: ["evidence/" + i + ".md"],
      treeHash: null,
    });
  }
  return ledger;
}

function fakeJobs() {
  const specs = [];
  return {
    specs: specs,
    start: function (spec) {
      const row = { spec: spec, id: "job-" + String(specs.length + 1), progress: [], hooks: null };
      specs.push(row);
      const job = {
        id: row.id,
        append: function () {},
        updateProgress: function (line) { row.progress.push(line); },
      };
      row.hooks = spec.run(job);
      return row.id;
    },
    wait: async function (id) {
      const row = specs.find(function (candidate) { return candidate.id === id; });
      const outcome = await row.hooks.done;
      return { id: id, status: outcome.status, progress: row.progress[row.progress.length - 1] };
    },
    get: function (id) {
      const row = specs.find(function (candidate) { return candidate.id === id; });
      if (!row) return undefined;
      return { id: id, status: "running", progress: row.progress[row.progress.length - 1] };
    },
    list: function () { return []; },
  };
}

function fakeCtx() {
  const listeners = [];
  const commands = [];
  const routes = [];
  const tools = [];
  const jobs = fakeJobs();
  const ctx = {
    listeners: listeners,
    commandDefs: commands,
    routes: routes,
    toolDefs: tools,
    jobs: jobs,
    on: function (event, handler) {
      listeners.push({ event: event, handler: handler });
      return function () {};
    },
    commands: { register: function (definition) { commands.push(definition); return function () {}; } },
    tools: { register: function (definition) { tools.push(definition); return function () {}; } },
    connection: { fetch: { register: function (route) { routes.push(route); return function () {}; } } },
    effect: function (fn) { try { return fn(); } catch (error) { return function () {}; } },
  };
  return ctx;
}

function gateListener(ctx) {
  return ctx.listeners.find(function (row) { return row.event === "tools/pre-execute"; });
}

async function decisionFor(ctx, exec, downstream = { kind: "next-sentinel" }) {
  const listener = gateListener(ctx);
  assert.ok(listener, "tools/pre-execute participant must be registered");
  let nextCalls = 0;
  const sentinel = Object.freeze(downstream);
  const decision = await listener.handler(exec, async function () {
    nextCalls += 1;
    return sentinel;
  });
  return { decision: decision, nextCalls: nextCalls, sentinel: sentinel };
}

function routeFor(ctx, routePath) {
  return ctx.routes.find(function (row) { return row.path === routePath; });
}

function commandFor(ctx, commandName) {
  return ctx.commandDefs.find(function (row) { return row.name === commandName; });
}

function getRequest(url) {
  return new Request(url, { method: "GET" });
}

function postRequest(url, body) {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("plugin module shape is a Cordis host plugin with a Standard Schema Config", function () {
  assert.equal(name, "atl-trust");
  assert.ok(Array.isArray(inject));
  ["tools", "commands", "jobs", "connection"].forEach(function (service) {
    assert.ok(inject.includes(service), "inject must declare " + service);
  });
  const defaults = Config({});
  assert.equal(defaults.gate, true);
  assert.equal(defaults.verdict, true);
  assert.equal(defaults.panel, true);
  assert.equal(Config({ pins: true }).pins, undefined);
  assert.equal(Config({ tuiField: true }).tuiField, undefined);
  assert.equal(defaults.ladderFile, "references/ladder.md");
  assert.deepEqual(Object.keys(DEFAULT_CONFIG).sort(), Object.keys(defaults).sort());
  assert.equal(Config({ gate: false }).gate, false);
  assert.throws(function () { Config({ gate: "yes" }); }, /invalid ATL config/);
  const invalid = Config["~standard"].validate({ staleDays: -1 });
  assert.ok(Array.isArray(invalid.issues) && invalid.issues.length > 0);
  assert.equal(Config["~standard"].version, 1);
  assert.equal(normalizeConfig({ root: 42 }).root, "");
});

test("apply registers one gate participant, three routes, and three commands", function () {
  const root = mkRoot();
  try {
    seed({ root: root });
    const ctx = fakeCtx();
    apply(ctx, { root: root });
    assert.equal(ctx.listeners.filter(function (row) { return row.event === "tools/pre-execute"; }).length, 1);
    assert.deepEqual(ctx.routes.map(function (row) { return row.path; }).sort(), [
      "/api/atl/trust/action",
      "/api/atl/trust/receipt",
      "/api/atl/trust/snapshot",
    ]);
    assert.deepEqual(ctx.commandDefs.map(function (row) { return row.name; }), ["trust", "verify", "gates"]);
    const snapshotRoute = routeFor(ctx, "/api/atl/trust/snapshot");
    assert.deepEqual(snapshotRoute.methods, ["GET"]);
    assert.equal(snapshotRoute.requestBody, "buffered");
  } finally {
    cleanup(root);
  }
});

test("fail quiet: missing/corrupt ledger and throwing arguments all return next()", async function () {
  const empty = mkRoot();
  const corrupt = mkRoot();
  try {
    const emptyCtx = fakeCtx();
    apply(emptyCtx, { root: empty });
    const missing = await decisionFor(emptyCtx, { name: "write", arguments: { file_path: "src/app.js" }, agent: { sessionId: "s1" } });
    assert.equal(missing.nextCalls, 1);
    assert.equal(missing.decision, missing.sentinel);

    fs.mkdirSync(path.join(corrupt, ".trust", "manager"), { recursive: true });
    fs.writeFileSync(path.join(corrupt, ".trust", "manager", "state.json"), "null");
    const corruptCtx = fakeCtx();
    apply(corruptCtx, { root: corrupt });
    const broken = await decisionFor(corruptCtx, { name: "write", arguments: { file_path: "src/app.js" }, agent: { sessionId: "s1" } });
    assert.equal(broken.nextCalls, 1);
    assert.equal(broken.decision, broken.sentinel);

    const throwing = {};
    Object.defineProperty(throwing, "file_path", { get: function () { throw new Error("engine boom"); } });
    await seed({ root: empty, now: NOW });
    const engineCtx = fakeCtx();
    apply(engineCtx, { root: empty });
    const crashed = await decisionFor(engineCtx, { name: "write", arguments: throwing, agent: { sessionId: "s1" } });
    assert.equal(crashed.nextCalls, 1);
    assert.equal(crashed.decision, crashed.sentinel);
    assert.equal(engineCtx.jobs.specs.length, 0);
  } finally {
    cleanup(empty);
    cleanup(corrupt);
  }
});

test("non-edit calls never gate; a gate-off config registers no participant", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const ctx = fakeCtx();
    apply(ctx, { root: root });
    const read = await decisionFor(ctx, { name: "read", arguments: { file_path: "src/app.js" }, agent: { sessionId: "s1" } });
    assert.equal(read.nextCalls, 1);
    const offCtx = fakeCtx();
    apply(offCtx, { root: root, gate: false });
    assert.equal(offCtx.listeners.filter(function (row) { return row.event === "tools/pre-execute"; }).length, 0);
  } finally {
    cleanup(root);
  }
});

test("S1 through the plugin: a passing recheck preserves a downstream denial", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root, now: NOW - 8 * DAY });
    const ctx = fakeCtx();
    apply(ctx, { root: root, verifyCommand: 'node -e "process.exit(0)"' });
    const result = await decisionFor(ctx, {
      name: "write",
      arguments: { file_path: "src/app.js" },
      agent: { sessionId: "s1" },
    }, { kind: "deny", reason: "Host denied the call" });
    assert.equal(result.decision, result.sentinel);
    assert.equal(result.nextCalls, 1);
    assert.equal(ctx.jobs.specs.length, 1);
    assert.ok(ctx.jobs.specs[0].progress.includes("atl verify T-002 \u00b7 61%"));
  } finally {
    cleanup(root);
  }
});

test("S2 through the plugin: a failing recheck asks with a localized displayReason object", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root, answers: 1 });
    const ctx = fakeCtx();
    apply(ctx, { root: root });
    const result = await decisionFor(ctx, {
      name: "edit",
      arguments: { file_path: "src/app.js" },
      agent: { sessionId: "s1" },
    });
    assert.equal(result.decision.kind, "ask");
    assert.equal(result.nextCalls, 0);
    assert.equal(typeof result.decision.displayReason, "object");
    assert.equal(typeof result.decision.displayReason.en, "string");
    assert.match(result.decision.displayReason.en, /Needs L3/);
    assert.equal(ctx.jobs.specs.length, 1);
  } finally {
    cleanup(root);
  }
});

test("GET /api/atl/trust/snapshot returns the projection with no-store JSON", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const ctx = fakeCtx();
    apply(ctx, { root: root });
    const route = routeFor(ctx, "/api/atl/trust/snapshot");
    const response = await route.fetch(getRequest("http://127.0.0.1:3080/api/atl/trust/snapshot?session=s1"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("content-type") || "", /application\/json/);
    const body = await response.json();
    assert.equal(body.healthy, true);
    assert.equal(body.sessionId, "s1");
    assert.equal(body.verdict.itemId, "T-002");
    assert.equal(body.config.surfaces.length, 3);
    assert.equal(body.config.surfaces.find(function (surface) { return surface.id === "pins"; }), undefined);
  } finally {
    cleanup(root);
  }
});

test("a fresh project gets an honest empty ledger from the snapshot route", async function () {
  const root = mkRoot();
  try {
    const statePath = path.join(root, ".trust", "manager", "dsh", "state.json");
    assert.equal(fs.existsSync(statePath), false, "a fresh project has no DSH ledger");
    const ctx = fakeCtx();
    apply(ctx, { root: root });
    const route = routeFor(ctx, "/api/atl/trust/snapshot");
    const response = await route.fetch(getRequest("http://127.0.0.1:3080/api/atl/trust/snapshot?session=s9"));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.healthy, true, "the created empty store is healthy enough to render L0");
    assert.equal(body.rung.level, 0);
    assert.match(body.rung.boundBy, /^assessed L0/);
    assert.equal(body.verdict.itemId, null, "bootstrap invents no assessment");
    assert.equal(fs.existsSync(statePath), true, "the ledger file is created");
  } finally {
    cleanup(root);
  }
});

test("POST /api/atl/trust/action: recheck, select-item, toggle, approve/reject, unknown -> 400", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const ctx = fakeCtx();
    apply(ctx, { root: root });
    const route = routeFor(ctx, "/api/atl/trust/action");
    const recheck = await route.fetch(postRequest("http://127.0.0.1:3080/api/atl/trust/action", { action: "recheck", sessionId: "s1" }));
    assert.equal(recheck.status, 200);
    const recheckBody = await recheck.json();
    assert.equal(typeof recheckBody.jobId, "string");
    assert.equal(recheckBody.itemId, "T-002");
    assert.equal(ctx.jobs.specs.length, 1);

    const select = await route.fetch(postRequest("http://127.0.0.1:3080/api/atl/trust/action", { action: "select-item", itemId: "T-002", sessionId: "s1" }));
    assert.equal(select.status, 200);
    assert.equal((await select.json()).ok, true);

    const toggle = await route.fetch(postRequest("http://127.0.0.1:3080/api/atl/trust/action", { action: "toggle", id: "pins", enabled: true, sessionId: "s1" }));
    assert.equal(toggle.status, 400);
    const tui = await route.fetch(postRequest("http://127.0.0.1:3080/api/atl/trust/action", { action: "toggle", id: "tuiField", enabled: true, sessionId: "s1" }));
    assert.equal(tui.status, 400);
    const panel = await route.fetch(postRequest("http://127.0.0.1:3080/api/atl/trust/action", { action: "toggle", id: "panel", enabled: false, sessionId: "s1" }));
    assert.equal(panel.status, 200);
    assert.equal((await panel.json()).config.surfaces.find((surface) => surface.id === "panel").enabled, false);

    const approve = await route.fetch(postRequest("http://127.0.0.1:3080/api/atl/trust/action", { action: "approve", itemId: "T-002", toolName: "write", sessionId: "s1" }));
    assert.equal(approve.status, 200);
    assert.equal((await approve.json()).action, "approve");
    const reject = await route.fetch(postRequest("http://127.0.0.1:3080/api/atl/trust/action", { action: "reject", itemId: "T-002", sessionId: "s1" }));
    assert.equal(reject.status, 200);

    const unknown = await route.fetch(postRequest("http://127.0.0.1:3080/api/atl/trust/action", { action: "explode" }));
    assert.equal(unknown.status, 400);
    assert.match((await unknown.json()).error, /Unknown action/);
    const badToggle = await route.fetch(postRequest("http://127.0.0.1:3080/api/atl/trust/action", { action: "toggle", id: "nope" }));
    assert.equal(badToggle.status, 400);
    const badSelect = await route.fetch(postRequest("http://127.0.0.1:3080/api/atl/trust/action", { action: "select-item" }));
    assert.equal(badSelect.status, 400);
  } finally {
    cleanup(root);
  }
});

test("GET /api/atl/trust/receipt emits the P1 v1 markdown", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const ctx = fakeCtx();
    apply(ctx, { root: root });
    const route = routeFor(ctx, "/api/atl/trust/receipt");
    const response = await route.fetch(getRequest("http://127.0.0.1:3080/api/atl/trust/receipt?item=T-002"));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.itemId, "T-002");
    assert.equal(body.mode, "local");
    assert.match(body.markdown, /^# Trust receipt/);
    assert.match(body.markdown, /## Evidence/);
    const bad = await route.fetch(getRequest("http://127.0.0.1:3080/api/atl/trust/receipt"));
    assert.equal(bad.status, 400);
  } finally {
    cleanup(root);
  }
});

test("commands return the documented result shape and exact SPEC strings", async function () {
  const root = mkRoot();
  try {
    const ledger = await seed({ root: root });
    await ledger.append({
      type: "gate",
      item: "T-002",
      payload: { status: "pending", toolName: "write", action: "edit", path: "src/app.js", needs: 3, earned: 2, itemId: "T-002", sessionId: "s1" },
    });
    const ctx = fakeCtx();
    apply(ctx, { root: root });

    const trust = await commandFor(ctx, "trust").handler({ rawInput: "", agent: { sessionId: "s1" } });
    assert.equal(trust.kind, "success");
    assert.match(trust.text.split("\n")[0], /^ATL trust - rung L[0-5]/);
    assert.doesNotMatch(trust.text, /Opened the Trust tab/);
    assert.match(trust.text, /ATL trust - rung L2 - bound by freshness/);

    const receipt = await commandFor(ctx, "trust").handler({ rawInput: "receipt T-002", agent: { sessionId: "s1" } });
    assert.equal(receipt.kind, "success");
    assert.match(receipt.text, /^# Trust receipt/);

    const verify = await commandFor(ctx, "verify").handler({ rawInput: "T-002", agent: { sessionId: "s1" } });
    assert.equal(verify.kind, "success");
    assert.match(verify.text, /^Re-running receipt T-002 on the current tree as a job\.$/);
    assert.equal(ctx.jobs.specs.length, 1);

    const gates = await commandFor(ctx, "gates").handler({ rawInput: "", agent: { sessionId: "s1" } });
    assert.equal(gates.kind, "success");
    assert.equal(gates.text, "1 open gate: edit src/app.js (needs L3).\nT-002 stale evidence: what-changed, why, what-could-break, downstream-impact, objective-achieved");

    const description = commandFor(ctx, "trust").description;
    assert.equal(typeof description, "string");
    assert.ok(description.length > 0);
  } finally {
    cleanup(root);
  }
});

test("apply never throws when the host lacks every optional service", function () {
  const bare = {};
  assert.doesNotThrow(function () { apply(bare, {}); });
  assert.doesNotThrow(function () { apply(bare, null); });
  assert.doesNotThrow(function () { apply(bare, "not-a-config"); });
  assert.doesNotThrow(function () { apply(bare, { root: 42, gate: "yes", pins: [] }); });
  const noCommands = { on: function () { return function () {}; }, connection: { fetch: { register: function () { return function () {}; } } }, jobs: null };
  assert.doesNotThrow(function () { apply(noCommands, {}); });
});

// The live host is a guarded Cordis context: reading a service that is not in
// `inject` throws. A config.root test never reaches the registry read, so this
// covers the path the alpha.4 profile actually takes: empty root, live proxy.
test("with an empty root, resolves the registry through the reflector and never reads the guarded property", async function () {
  const root = mkRoot();
  try {
    let proxyReads = 0;
    const reflectCalls = [];
    const ctx = fakeCtx();
    ctx.reflect = {
      get: function (name, strict) {
        reflectCalls.push({ name: name, strict: strict });
        return { list: function () { return [{ path: root }]; } };
      },
    };
    Object.defineProperty(ctx, "workspaceRegistry", {
      configurable: true,
      get: function () {
        proxyReads += 1;
        throw new Error('cannot get property "workspaceRegistry" without inject');
      },
    });

    apply(ctx, {});
    const response = await routeFor(ctx, "/api/atl/trust/snapshot").fetch(getRequest("http://127.0.0.1:3080/api/atl/trust/snapshot"));
    const body = await response.json();

    assert.equal(proxyReads, 0, "the guarded proxy property must never be read");
    assert.ok(reflectCalls.length > 0, "the registry must come from the reflector");
    assert.ok(reflectCalls.every(function (call) { return call.name === "workspaceRegistry"; }));
    assert.ok(reflectCalls.some(function (call) { return call.strict === false; }), "request-time resolution must not require an active inject declaration");
    assert.equal(body.healthy, true);
    assert.equal(body.error, undefined);
    assert.ok(fs.existsSync(path.join(root, ".trust", "manager", "dsh", "state.json")), "activation seeds the ledger at the resolved root");
  } finally {
    cleanup(root);
  }
});

test("an unreachable registry logs the real error instead of only reporting no active workspace", async function () {
  const root = mkRoot();
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = function (line) { warnings.push(String(line)); };
  try {
    const ctx = fakeCtx();
    ctx.reflect = { get: function () { throw new Error("registry lookup exploded"); } };

    apply(ctx, { root: "" });
    const response = await routeFor(ctx, "/api/atl/trust/snapshot").fetch(getRequest("http://127.0.0.1:3080/api/atl/trust/snapshot"));
    const body = await response.json();

    assert.equal(body.healthy, false);
    assert.equal(body.error, "No active workspace.");
    assert.ok(
      warnings.some(function (line) { return line.includes("workspace registry unavailable") && line.includes("registry lookup exploded"); }),
      "the swallowed access error must be logged once: " + JSON.stringify(warnings),
    );
  } finally {
    console.warn = originalWarn;
    cleanup(root);
  }
});

test("defers the ledger seed when the workspace service is still starting", async function () {
  const root = mkRoot();
  try {
    let started = false;
    const deferred = [];
    const ctx = fakeCtx();
    ctx.reflect = {
      get: function () {
        return {
          list: function () {
            if (!started) throw new Error("workspace registry is not started yet");
            return [{ path: root }];
          },
        };
      },
    };
    ctx.inject = function (deps, callback) { deferred.push({ deps: deps, callback: callback }); };

    apply(ctx, {});

    assert.equal(deferred.length, 1, "activation must wait for the workspace service");
    assert.deepEqual(deferred[0].deps, ["workspaceRegistry"]);
    const early = await (await routeFor(ctx, "/api/atl/trust/snapshot").fetch(getRequest("http://127.0.0.1:3080/api/atl/trust/snapshot"))).json();
    assert.equal(early.healthy, false);
    assert.equal(early.error, "No active workspace.");

    started = true;
    deferred[0].callback(ctx);
    const seeded = await (await routeFor(ctx, "/api/atl/trust/snapshot").fetch(getRequest("http://127.0.0.1:3080/api/atl/trust/snapshot"))).json();
    assert.equal(seeded.healthy, true, "the deferred activation seeds once the registry is up");
    assert.ok(fs.existsSync(path.join(root, ".trust", "manager", "dsh", "state.json")));
  } finally {
    cleanup(root);
  }
});

// The producer the plugin never had: five real proofs, written through the
// agent tool, must arm the gate, go stale when the tree moves, and come back
// only when the project's own check runs. No seed, no fake data.
test("evidence intake: record through the tool, the gate arms, the tree moves, verify promotes", async function () {
    const root = gitRoot();
  try {
    const ctx = fakeCtx();
    apply(ctx, { root: root, verifyCommand: "node check.mjs" });
    const write = { name: "write", arguments: { file_path: "app.js" }, agent: { sessionId: "s1" } };
    // Proof artifacts must be real files under the workspace root: the record
    // path hashes them into the evidence entry and rejects invented paths.
    fs.mkdirSync(path.join(root, "evidence"), { recursive: true });
    const proofs = [
      { question: "what-changed", answer: "Bumped value to 2.", artifact: "evidence/what-changed.md" },
      { question: "why", answer: "The task asked for it.", artifact: "evidence/why.md" },
      { question: "what-could-break", answer: "Only app.js reads value.", artifact: "evidence/what-could-break.md" },
      { question: "downstream-impact", answer: "No other module imports it.", artifact: "evidence/downstream-impact.md" },
      { question: "objective-achieved", answer: "node --test passes.", artifact: "evidence/objective-achieved.md" },
    ];
    for (const proof of proofs) fs.writeFileSync(path.join(root, proof.artifact), "proof: " + proof.question + "\n");

    const noItem = await decisionFor(ctx, write);
    assert.equal(noItem.nextCalls, 1, "without an item the gate has nothing to ask about");

    const record = ctx.toolDefs.find(function (tool) { return tool.name === "atl_trust_record"; });
    assert.ok(record, "the agent door must be registered");
    const saved = await record.execute({ item: "T-900", answers: proofs }, {});
    assert.equal(saved.recorded.length, 5);
    assert.equal(saved.complete, true);
    assert.match(saved.next, /atl_trust_verify/, "recording must point at the check that sits the ladder");
    const stored = openLedger({ root: root, now: function () { return Date.now(); }, ttlMs: 7 * DAY }).read().state.items["T-900"].evidence;
    for (const entry of stored) {
      assert.match(entry.artifactHash, /^[0-9a-f]{64}$/, "each recorded proof carries the sha256 of its artifact file");
    }

    const afterRecord = await computeSnapshot({ root: root, sessionId: "s1" });
    assert.equal(afterRecord.verdict.itemId, "T-900");
    assert.equal(afterRecord.verdict.status, "verified");
    assert.equal(afterRecord.questions.filter(function (row) { return row.status === "ok"; }).length, 5);
    const armed = await decisionFor(ctx, write);
    assert.equal(armed.nextCalls, 0, "self-recorded proofs hold the edit until a verifier runs");
    assert.equal(armed.decision.kind, "ask");
    assert.match(armed.decision.reason, /self-attested/);

    // The tree moves: the proofs are now about the old tree and the gate holds.
    fs.writeFileSync(path.join(root, "app.js"), "export const value = 2;\n");
    const stale = await computeSnapshot({ root: root, sessionId: "s1" });
    assert.equal(stale.verdict.status, "stale");
    const held = await decisionFor(ctx, write);
    assert.equal(held.nextCalls, 0, "stale proofs must hold the edit");
    assert.equal(held.decision && held.decision.kind, "ask");

    // The project's own check is the only thing that re-binds them.
    fs.writeFileSync(path.join(root, "check.txt"), "pass\n");
    const verify = ctx.toolDefs.find(function (tool) { return tool.name === "atl_trust_verify"; });
    assert.ok(verify, "the verify door must be registered");
    const outcome = await verify.execute({ item: "T-900" }, {});
    assert.equal(outcome.ok, true);
    assert.equal(outcome.rung, "L3");
    const promoted = await computeSnapshot({ root: root, sessionId: "s1" });
    assert.equal(promoted.rung.level, 3);
    const allowed = await decisionFor(ctx, write);
    assert.equal(allowed.nextCalls, 1, "a passed check restores the earned rung");
  } finally {
    cleanup(root);
  }
});

test("record-evidence route writes the tab's answers and rejects empty ones", async function () {
  const root = mkRoot();
  try {
    const ctx = fakeCtx();
    apply(ctx, { root: root });
    const url = "http://127.0.0.1:3080/api/atl/trust/action";
    const answers = [
      { question: "what-changed", answer: "Added a field." },
      { question: "why", answer: "The task asked for it." },
      { question: "what-could-break", answer: "Only the form." },
      { question: "downstream-impact", answer: "None." },
      { question: "objective-achieved", answer: "The test passes." },
    ];
    const response = await routeFor(ctx, "/api/atl/trust/action").fetch(postRequest(url, {
      action: "record-evidence", itemId: "T-901", sessionId: "s1", answers: answers,
    }));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.complete, true);
    assert.equal(body.recorded.length, 5);
    const snapshot = await computeSnapshot({ root: root, sessionId: "s1" });
    assert.equal(snapshot.verdict.itemId, "T-901");
    assert.equal(snapshot.trustTab.receipts.length, 1);
    assert.equal(snapshot.trustTab.selectedBySession, true, "the recording session owns the receipt");
    const otherSession = await computeSnapshot({ root: root, sessionId: "s2" });
    assert.equal(otherSession.trustTab.itemId, "T-901");
    assert.equal(otherSession.trustTab.selectedBySession, false, "another session sees the workspace's latest receipt, not its own");

    const empty = await routeFor(ctx, "/api/atl/trust/action").fetch(postRequest(url, {
      action: "record-evidence", itemId: "T-902", answers: [{ question: "why", answer: "   " }],
    }));
    assert.equal(empty.status, 400);
    const failure = await empty.json();
    assert.match(failure.error, /empty answer/);
  } finally {
    cleanup(root);
  }
});

test("atl_trust_record rejects invented and escaping artifact paths", async function () {
  // An invented artifact path is the cheapest way to fabricate evidence: the
  // record path must prove the file exists under the workspace root before it
  // stamps the proof, and hash it so later edits to the file are detectable.
  const root = gitRoot();
  try {
    const ctx = fakeCtx();
    apply(ctx, { root: root, verifyCommand: "" });
    const record = ctx.toolDefs.find(function (tool) { return tool.name === "atl_trust_record"; });
    assert.ok(record, "the agent door must be registered");

    const invented = await record.execute({ item: "T-910", answers: [
      { question: "what-changed", answer: "Changed something.", artifact: "evidence/invented.md" },
    ] }, {}).then(
      function (value) { return { resolved: value }; },
      function (error) { return { error: error.message }; },
    );
    assert.match(invented.error, /does not exist under the workspace root/, "an invented path must be rejected");
    assert.match(invented.error, /evidence\/invented\.md/, "the rejection names the path");

    fs.writeFileSync(path.join(root, "real-proof.md"), "real proof bytes\n");
    const escaping = await record.execute({ item: "T-910", answers: [
      { question: "why", answer: "Why.", artifact: "../outside.md" },
    ] }, {}).then(
      function (value) { return { resolved: value }; },
      function (error) { return { error: error.message }; },
    );
    assert.match(escaping.error, /escapes the workspace root/, "a path outside the root must be rejected");

    await assert.rejects(record.execute({ item: "T-911", answers: [
      { question: "what-changed", answer: "Changed something.", artifact: "real-proof.md" },
      { question: "why", answer: "Why.", artifact: "invented.md" },
    ] }, {}), /invented\.md/);
    const ledger = openLedger({ root });
    assert.equal(ledger.read().state.items["T-911"], undefined, "a rejected evidence submission saves no preceding answers");

    const saved = await record.execute({ item: "T-910", answers: [
      { question: "what-changed", answer: "Changed something.", artifact: "real-proof.md" },
    ] }, {});
    assert.equal(saved.recorded.length, 1);
    const entry = openLedger({ root: root, now: function () { return Date.now(); }, ttlMs: 7 * DAY })
      .read().state.items["T-910"].evidence[0];
    assert.deepEqual(entry.artifact, ["real-proof.md"]);
    assert.equal(entry.artifactHash, createHash("sha256").update("real proof bytes\n").digest("hex"));
  } finally {
    cleanup(root);
  }
});

test("store and plugin see the same snapshot for the same session", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root });
    const ctx = fakeCtx();
    apply(ctx, { root: root });
    const direct = await computeSnapshot({ root: root, sessionId: "s1", now: NOW });
    const response = await routeFor(ctx, "/api/atl/trust/snapshot").fetch(getRequest("http://127.0.0.1:3080/api/atl/trust/snapshot?session=s1"));
    const body = await response.json();
    assert.equal(body.verdict.itemId, direct.verdict.itemId);
    assert.equal(body.rung.level, direct.rung.level);
    assert.equal(body.healthy, direct.healthy);
  } finally {
    cleanup(root);
  }
});

test("multi-workspace guard and gate honor ownership, nested cwd, and explicit root", async function () {
  const first = mkRoot();
  const second = mkRoot();
  const nested = fs.mkdtempSync(path.join(second, "worktree-"));
  const outside = mkRoot();
  try {
    await seed({ root: first });
    const rows = [
      { path: first, sessionIds: [] },
      { path: second, sessionIds: ["owned"] },
      { path: nested, sessionIds: [] },
    ];
    const ctx = fakeCtx();
    ctx.workspaceRegistry = { list: () => rows };
    ctx.get = (name) => name === "workingDirectory" ? { get: (session) => session.cwd } : undefined;
    let guard;
    ctx.tools.guard = (check) => { guard = check; };
    apply(ctx, {});
    const execution = (id, cwd, name = "bash", args = { command: "echo test" }) => ({
      name, arguments: args, agent: { session: { id, cwd, header: { cwd: outside } } },
    });

    assert.equal(guard(execution("owned", nested, "write", { file_path: "../file.txt" })), undefined);
    const unowned = execution("unowned", nested);
    assert.equal(guard(unowned), undefined);
    assert.equal((await decisionFor(ctx, unowned)).nextCalls, 1);
    assert.equal(guard(execution("unowned", nested, "write", { file_path: "../file.txt" })).info.code, "ATL_TOOL_CEILING");
    assert.equal(guard(execution("unknown", outside)).info.code, "ATL_WORKSPACE_REQUIRED");
    assert.equal(guard(execution("owned", outside)).info.code, "ATL_WORKSPACE_REQUIRED");

    apply(ctx, { root: first });
    assert.equal(guard(execution("owned", nested)).info.code, "ATL_WORKSPACE_REQUIRED");
    assert.equal(guard(execution("owned", first)), undefined);
  } finally {
    cleanup(first);
    cleanup(second);
    cleanup(outside);
  }
});

test("multi-workspace routes and commands keep session reads and mutations in one ledger", async function () {
  const first = mkRoot();
  const second = mkRoot();
  const origin = "http://127.0.0.1:3080";
  try {
    await seed({ root: first, item: "first-item" });
    await seed({ root: second, item: "second-item" });
    const ctx = fakeCtx();
    ctx.workspaceRegistry = { list: () => [
      { path: first, sessionIds: [] },
      { path: second, sessionIds: ["owned"] },
    ] };
    ctx.get = (name) => name === "sessions"
      ? new Map([["live", { header: { cwd: second } }]])
      : undefined;
    apply(ctx, {});
    const snapshotRoute = routeFor(ctx, "/api/atl/trust/snapshot");
    const actionRoute = routeFor(ctx, "/api/atl/trust/action");
    const receiptRoute = routeFor(ctx, "/api/atl/trust/receipt");
    const snapshot = async (query) => (await snapshotRoute.fetch(getRequest(origin + snapshotRoute.path + query))).json();

    assert.equal((await snapshot("")).verdict.itemId, "first-item");
    assert.equal((await snapshot("?session=owned")).verdict.itemId, "second-item");
    assert.equal((await snapshot("?sessionId=live")).verdict.itemId, "second-item");
    assert.equal((await snapshot("?session=unknown")).healthy, false);
    const denied = await actionRoute.fetch(postRequest(origin + actionRoute.path, {
      action: "toggle", id: "panel", enabled: false, sessionId: "unknown",
    }));
    assert.equal(denied.status, 400);
    const toggled = await actionRoute.fetch(postRequest(origin + actionRoute.path, {
      action: "toggle", id: "panel", enabled: false, sessionId: "owned",
    }));
    assert.equal(toggled.status, 200);
    assert.equal((await snapshot("?session=owned")).config.surfaces.find((surface) => surface.id === "panel").enabled, false);
    assert.equal((await snapshot("")).config.surfaces.find((surface) => surface.id === "panel").enabled, true);
    const receipt = await receiptRoute.fetch(getRequest(origin + receiptRoute.path + "?item=second-item&session=owned"));
    assert.equal((await receipt.json()).rung, "L3");
    const report = await commandFor(ctx, "trust").handler({
      rawInput: "receipt second-item", agent: { sessionId: "owned" },
    });
    assert.equal(report.kind, "success");
    assert.match(report.text, /second-item/);
  } finally {
    cleanup(first);
    cleanup(second);
  }
});
