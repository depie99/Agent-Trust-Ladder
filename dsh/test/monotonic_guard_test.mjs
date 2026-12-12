// Exercise the installed host registry and tool pipeline using inert tool bodies.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { EVIDENCE_QUESTIONS, openLedger } from "../lib/ledger.mjs";
const atlHost = process.env.ATL_BUILT_HOST
  ? pathToFileURL(path.resolve(process.env.ATL_BUILT_HOST))
  : new URL("../../plugins/atl-trust-host.mjs", import.meta.url);
const { apply } = await import(atlHost);

assert.ok(process.env.DSH_HOST_DIR, "Set DSH_HOST_DIR to the pinned DSH installation.");
const host = createRequire(path.resolve(process.env.DSH_HOST_DIR, "package.json"));
const dsh = createRequire(host.resolve("@deepseek-ai/dsh/package.json"));
const release = JSON.parse(readFileSync(new URL("../../release/version.json", import.meta.url), "utf8"));
assert.equal(dsh("./package.json").version, release.host);
const { Context } = await import(pathToFileURL(dsh.resolve("@deepseek-ai/cordis")));
const { ToolsService } = await import(pathToFileURL(dsh.resolve("@deepseek-ai/dsh-tools")));
const { NativeToolRegistry } = await import(pathToFileURL(dsh.resolve("@deepseek-ai/dsh-tools/pipeline")));
const { createScope, scopeTarget } = await import(pathToFileURL(dsh.resolve("@deepseek-ai/dsh-scope")));
const { PtcToolRegistry } = await import(pathToFileURL(dsh.resolve("@deepseek-ai/dsh-tool-registry-ptc")));

function fixture(t, options = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "atl-guard-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd: root });
  writeFileSync(path.join(root, "app.js"), "export const value = 1;\n");
  writeFileSync(path.join(root, "check.mjs"), "import assert from 'node:assert/strict'; import { value } from './app.js'; assert.equal(value, 1);\n");
  const ctx = new Context();
  const executed = [];
  const prompts = [];
  ctx.provide("systemPrompt", { tools() {} });
  new ToolsService(ctx);
  const nativeRoot = ctx.tools.setRoot(new NativeToolRegistry());
  ctx.provide("commands", { register() {} });
  ctx.provide("jobs", {});
  ctx.provide("connection", { fetch: { register() {} } });
  ctx.provide("workingDirectory", { get(session) { return session.header.cwd; } });
  ctx.provide("approval", { request(request) { prompts.push(request); return "allowed-once"; } });
  for (const name of ["read", "write", "apply_patch", "bash", "pwsh", "update_goal", "team_task_update"]) {
    ctx.tools.register({
      name, description: "Inert policy test tool", parameters: { type: "object" },
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      async execute(args) { executed.push({ name, args }); return "ran"; },
    });
  }
  ctx.plugin({
    name: "atl-test",
    inject: ["tools", "commands", "jobs", "connection"],
    apply: (atl) => apply(atl, { root, verifyCommand: "node check.mjs", ...options }),
  });
  function agent(id, origin) {
    const value = { session: { id, header: { cwd: root, origin } } };
    const scope = createScope(ctx, value);
    value.ctx = scope.ctx;
    t.after(() => scope.dispose());
    return value;
  }
  async function call(name, args, agent) {
    const result = await ctx.tools.execute({
      calls: [{ type: "tool-call", name, id: "call", arguments: JSON.stringify(args) }],
      signal: new AbortController().signal, agent,
    });
    return result.results[0].result;
  }
  function decision(kind) {
    ctx.on("tools/pre-execute", async () => ({ kind }), { prepend: true });
  }
  return { root, ctx, agent, call, decision, executed, prompts, nativeRoot };
}

function deny(result, code) {
  assert.equal(result.isError, true, JSON.stringify(result));
  assert.equal(result.error.info.code, code, JSON.stringify(result));
}

test("final guard survives a stopping allow and an approval grant", async (t) => {
  const f = fixture(t);
  const a = f.agent("main");
  f.decision("allow");
  deny(await f.call("write", { file_path: "src/auth/login.js" }, a), "ATL_TOOL_CEILING");
  deny(await f.call("apply_patch", { input: "*** Begin Patch\n*** Add File: docs/ok.md\n+ok\n*** Add File: src/auth/login.js\n+no\n*** End Patch" }, a), "ATL_TOOL_CEILING");
  deny(await f.call("apply_patch", { input: "*** Begin Patch\n*** Add File: docs/ok.md\n+ok\n *** Add File: src/auth/login.js\n+no\n*** End Patch" }, a), "ATL_TOOL_CEILING");
  deny(await f.call("apply_patch", { input: "*** Begin Patch\n*** Update File: app.js\n*** Move to: .trust/manager/state.json\n@@\n export const value = 1;\n*** End Patch" }, a), "ATL_TOOL_CEILING");
  deny(await f.call("write", { file_path: ".trust/manager/state.json" }, a), "ATL_TOOL_CEILING");
  deny(await f.call("write", { file_path: "../outside.js" }, a), "ATL_TOOL_CEILING");
  deny(await f.call("write", { file_path: "nested/app.js" }, undefined), "ATL_SESSION_REQUIRED");
  assert.deepEqual(f.executed, []);
  assert.equal((await f.call("write", { file_path: "nested/app.js" }, a)).isError, false);
  assert.equal((await f.call("read", { file_path: "app.js" })).isError, false);
  assert.equal(f.executed.length, 2);

  f.decision("ask");
  deny(await f.call("update_goal", { action: "complete", goal_id: "g1", revision: 1 }, a), "ATL_COMPLETION_UNVERIFIED");
  assert.equal(f.prompts.length, 1);
  assert.equal(f.executed.length, 2, "approval never runs an unverified completion");
});

test("the normal waterfall does not ask for a hard ceiling violation", async (t) => {
  const f = fixture(t);
  const a = f.agent("main");
  deny(await f.call("write", { file_path: path.join("src", "auth", "login.js") }, a), "ATL_TOOL_CEILING");
  deny(await f.call("pwsh", { command: "git reset --hard" }, a), "ATL_TOOL_CEILING");
  assert.deepEqual(f.prompts, []);
  assert.deepEqual(f.executed, []);
});

test("the configured task-class ceiling still applies to generic commands", async (t) => {
  const f = fixture(t, { taskClass: "production_ops" });
  const a = f.agent("main");
  f.decision("allow");
  deny(await f.call("bash", { command: "npm test" }, a), "ATL_TOOL_CEILING");
  assert.equal((await f.call("read", { file_path: "app.js" }, a)).isError, false);
  assert.deepEqual(f.executed.map(({ name }) => name), ["read"]);
});

test("completion requires current evidence for the exact tool, target, revision and session", async (t) => {
  const f = fixture(t);
  const a = f.agent("main");
  const sibling = f.agent("other");
  f.decision("allow");
  const goal = { action: "complete", goal_id: "same", revision: 2 };
  const task = { action: "complete", task_id: "same", expected_revision: 2 };
  deny(await f.call("update_goal", goal), "ATL_SESSION_REQUIRED");
  deny(await f.call("team_task_update", task, a), "ATL_COMPLETION_UNVERIFIED");
  assert.equal((await f.call("update_goal", { ...goal, action: "edit" }, a)).isError, false);
  const ledger = openLedger({ root: f.root });
  for (const item of ["goal:same:2", "team-task:same:2"]) {
    for (const question of EVIDENCE_QUESTIONS) {
      await ledger.recordEvidence({ item, question, answer: "Observed in the fixture." });
    }
  }
  assert.equal((await f.call("atl_trust_verify", { item: "goal:same:2" }, a)).value.ok, true);
  const completed = await f.call("update_goal", goal, a);
  assert.equal(completed.isError, false, JSON.stringify({ completed, event: (await ledger.log({ item: "goal:same:2" })).at(-1) }));
  deny(await f.call("update_goal", goal, sibling), "ATL_COMPLETION_UNVERIFIED");
  deny(await f.call("update_goal", { ...goal, revision: 3 }, a), "ATL_COMPLETION_UNVERIFIED");
  deny(await f.call("team_task_update", task, a), "ATL_COMPLETION_UNVERIFIED");
  assert.equal((await f.call("atl_trust_verify", { item: "team-task:same:2" }, a)).value.ok, true);
  assert.equal((await f.call("team_task_update", task, a)).isError, false);
  await ledger.recordEvidence({ item: "goal:same:2", question: "why", answer: "Changed after verification." });
  deny(await f.call("update_goal", goal, a), "ATL_COMPLETION_UNVERIFIED");
  appendFileSync(path.join(f.root, "app.js"), "// next change\n");
  deny(await f.call("update_goal", goal, a), "ATL_COMPLETION_UNVERIFIED");
  deny(await f.call("team_task_update", task, a), "ATL_COMPLETION_UNVERIFIED");
  assert.equal(f.executed.length, 3);
  appendFileSync(ledger.paths.receipts, "{truncated\n");
  deny(await f.call("team_task_update", task, a), "ATL_POLICY_UNAVAILABLE");
});

test("delegated mask hides native and PTC bindings and leaves a sibling intact", async (t) => {
  const f = fixture(t);
  const child = f.agent("child", "subagent");
  const sibling = f.agent("sibling");
  f.decision("allow");
  deny(await f.call("write", { file_path: "app.js" }, child), "ATL_TOOL_CEILING");

  await f.ctx.serial(scopeTarget(child, child), "agent/created", { agent: child, source: "startup" });
  assert.equal(f.ctx.tools.get("write", child), undefined);
  assert.equal(f.ctx.tools.get("write", sibling)?.name, "write");
  assert.equal(f.ctx.tools.get("read", child)?.name, "read");
  deny(await f.call("team_task_update", { action: "complete", task_id: "task", expected_revision: 1 }, child), "ATL_TOOL_CEILING");
  await f.nativeRoot();
  const ptc = new PtcToolRegistry(f.ctx, { name: "run_code" });
  f.ctx.tools.setRoot(ptc);
  assert.equal(ptc.bindings(child).some((entry) => entry.name === "write"), false);
  assert.equal(ptc.bindings(sibling).some((entry) => entry.name === "write"), true);
  f.ctx.emit(scopeTarget(child, child), "agent/disposed", { agent: child });
  assert.equal(ptc.bindings(child).some((entry) => entry.name === "write"), true);
});
