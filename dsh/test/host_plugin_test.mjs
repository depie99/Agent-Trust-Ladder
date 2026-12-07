// Tests for the ATL DSH host plugin (P2): registrations, gate decisions,
// routes, commands, Config, and fail-quiet behaviour against a fake ctx.
//
// The plugin must be importable by node --test with no DSH packages (the host
// provides tools/commands/jobs/connection at runtime; this test records them).
//
// node --test Agent-Trust-Ladder/dsh/test/host_plugin_test.mjs   (Node 22, no deps)

import test from "node:test";
import assert from "node:assert/strict";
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
  const jobs = fakeJobs();
  const ctx = {
    listeners: listeners,
    commandDefs: commands,
    routes: routes,
    jobs: jobs,
    on: function (event, handler) {
      listeners.push({ event: event, handler: handler });
      return function () {};
    },
    commands: { register: function (definition) { commands.push(definition); return function () {}; } },
    connection: { fetch: { register: function (route) { routes.push(route); return function () {}; } } },
    effect: function (fn) { try { return fn(); } catch (error) { return function () {}; } },
  };
  return ctx;
}

function gateListener(ctx) {
  return ctx.listeners.find(function (row) { return row.event === "tools/pre-execute"; });
}

async function decisionFor(ctx, exec) {
  const listener = gateListener(ctx);
  assert.ok(listener, "tools/pre-execute participant must be registered");
  let nextCalls = 0;
  const sentinel = Object.freeze({ kind: "next-sentinel" });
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
  assert.equal(defaults.pins, false);
  assert.equal(defaults.tuiField, true);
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

test("S1 through the plugin: stale edit is allowed after one recheck job (no card)", async function () {
  const root = mkRoot();
  try {
    await seed({ root: root, now: NOW - 8 * DAY });
    const ctx = fakeCtx();
    apply(ctx, { root: root, verifyCommand: 'node -e "process.exit(0)"' });
    const result = await decisionFor(ctx, {
      name: "write",
      arguments: { file_path: "src/app.js" },
      agent: { sessionId: "s1" },
    });
    assert.deepEqual(result.decision, { kind: "allow" });
    assert.equal(result.nextCalls, 0);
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
    assert.equal(body.config.surfaces.length, 5);
    assert.equal(body.config.surfaces.find(function (surface) { return surface.id === "pins"; }).stretch, true);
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
    assert.equal(toggle.status, 200);
    const toggled = await toggle.json();
    assert.equal(toggled.config.anyStretchEnabled, true);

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
    assert.match(trust.text, /ATL trust - rung L3 - bound by class/);

    const receipt = await commandFor(ctx, "trust").handler({ rawInput: "receipt T-002", agent: { sessionId: "s1" } });
    assert.equal(receipt.kind, "success");
    assert.match(receipt.text, /^# Trust receipt/);

    const verify = await commandFor(ctx, "verify").handler({ rawInput: "T-002", agent: { sessionId: "s1" } });
    assert.equal(verify.kind, "success");
    assert.match(verify.text, /^Re-running receipt T-002 on the current tree as a job\.$/);
    assert.equal(ctx.jobs.specs.length, 1);

    const gates = await commandFor(ctx, "gates").handler({ rawInput: "", agent: { sessionId: "s1" } });
    assert.equal(gates.kind, "success");
    assert.equal(gates.text, "1 open gate: edit src/app.js (needs L3).");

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
