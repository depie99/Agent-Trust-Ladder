// Host owner approval (#12, #14). DSH 0.2.3 approval requests need a live
// Agent and an open turn, so a slash command must never call
// ctx.approval.request(). The host-native decision surface is the
// `atl-approve` action card: register the kind, teach the model how to offer
// it, record approve/deny, and run the ATL owner gate only on approve.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyHostIntegrations, approveTask, approvalCardSkill, APPROVAL_CARD_ACTION } from "../plugins/deepseek-host.mjs";
import { writePluginSettings } from "../plugins/plugin-settings.mjs";

// The approval card is an opt-in surface; keep the test off the real ATL home.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "atl-host-approvals-"));
process.env.ATL_HOME = path.join(scratch, "home");
writePluginSettings({ surfaces: { approvalCard: true } });

const project = "/tmp/proj-a";
const registry = { workspaceRegistry: { list: async () => [{ path: project }] } };
const makeHost = (calls, gate = "approved") => ({
  call: async (name, payload) => {
    calls.push({ name, args: payload.args });
    return gate === "approved"
      ? { status: "completed", stdout: "approved" }
      : { status: "failed", stderr: "owner gate refused" };
  },
});

// 1. The command path never misuses the host approval service.
let approvalAsked = false;
const commandCtx = {
  ...registry,
  approval: { request: async () => { approvalAsked = true; throw new Error("outside an open turn"); } },
};
const calls = [];
assert.equal(await approveTask(commandCtx, makeHost(calls), "T-001", "ship it", undefined), "approved");
assert.equal(approvalAsked, false, "a command never calls approval.request outside a model turn");
assert.deepEqual(calls[0].args, ["approve", "T-001", "--note", "ship it"], "the command targets the task and keeps the note");

const noSurfaceCalls = [];
assert.equal(await approveTask(registry, makeHost(noSurfaceCalls), "T-002", "", undefined), "approved");
assert.equal(noSurfaceCalls.length, 1, "the CLI owner gate runs directly");
await assert.rejects(() => approveTask(registry, makeHost([]), "", "", undefined), /usage: \/atl-approve/);

// 2. The action-card kind and its skill.
function fixture({ withCards = true, gate = "approved" } = {}) {
  const state = { kind: null, skill: null, records: [], calls: [] };
  const ctx = {
    ...registry,
    commands: { register: () => () => {} },
    ...(withCards ? {
      actionCards: {
        register: (kind) => { state.kind = kind; return () => {}; },
        record: (agent, decision) => state.records.push({ agent, decision }),
      },
      skills: { register: (skill) => { state.skill = skill; return () => {}; } },
    } : {}),
  };
  return { ctx, state, host: makeHost(state.calls, gate) };
}

const { ctx, state, host } = fixture();
const report = applyHostIntegrations(ctx, host);
assert.equal(report.actionCards, true, "a host action-cards service registers the ATL kind");
assert.equal(state.kind.action, APPROVAL_CARD_ACTION);
assert.deepEqual(Object.keys(state.kind.verbs).sort(), ["approve", "deny"]);
assert.equal(state.kind.details.safeParse({ taskId: "T-001" }).success, true);
assert.deepEqual(state.kind.details.safeParse({ taskId: " T-001 ", note: " ship it " }).data, { taskId: "T-001", note: "ship it" });
assert.equal(state.kind.details.safeParse({ taskId: "" }).success, false, "an empty task id is refused");
assert.equal(state.kind.details.safeParse({ taskId: "bad id" }).success, false, "an unsafe task id is refused");
assert.equal(approvalCardSkill.name, "atl-approval-card", "the model-facing skill ships with the kind");
assert.match(approvalCardSkill.content, /```action-card/, "the skill teaches the action-card block");
assert.equal(approvalCardSkill.invocation.modelInvocable, true);
assert.equal(approvalCardSkill.invocation.userInvocable, false);
assert.equal(state.skill.name, "atl-approval-card");

const agent = { id: "agent-1" };
const approved = await state.kind.act(agent, { cardId: "card-1", action: APPROVAL_CARD_ACTION, details: { taskId: "T-001" } }, "approve", { note: "ship it" });
assert.equal(approved.status, "settled");
assert.equal(approved.decision.phase, "approved");
assert.deepEqual(state.calls[0].args, ["approve", "T-001", "--note", "ship it"], "the card runs the ATL owner gate with the note");
assert.deepEqual(state.records.at(-1).decision, { cardId: "card-1", action: APPROVAL_CARD_ACTION, phase: "approved", data: { taskId: "T-001" } });

const deny = fixture();
applyHostIntegrations(deny.ctx, deny.host);
const denied = await deny.state.kind.act(agent, { cardId: "card-2", details: { taskId: "T-002" } }, "deny", undefined);
assert.equal(denied.status, "settled");
assert.equal(denied.decision.phase, "denied");
assert.equal(deny.state.records.length, 1, "denial is recorded");
assert.equal(deny.state.calls.length, 0, "denial never runs the owner gate");

const fail = fixture({ gate: "failed" });
applyHostIntegrations(fail.ctx, fail.host);
const failed = await fail.state.kind.act(agent, { cardId: "card-3", details: { taskId: "T-003" } }, "approve", undefined);
assert.equal(failed.status, "refused", "a failed owner gate is reported, not claimed as approved");
assert.equal(fail.state.records.at(-1).decision.phase, "failed");
assert.equal(fail.state.kind.openPhases.includes("failed"), true, "a failed card can be retried");

const invalid = await fail.state.kind.act(agent, { cardId: "card-4", details: { taskId: "bad id" } }, "approve", undefined);
assert.equal(invalid.status, "refused");
assert.equal(invalid.reason, "invalid-task");

const bare = fixture({ withCards: false });
assert.equal(applyHostIntegrations(bare.ctx, bare.host).actionCards, false, "a clean profile degrades without action cards");

console.log("PASS: owner approval runs through the ATL gate, registers the host action card, records approve/deny, and degrades cleanly");
