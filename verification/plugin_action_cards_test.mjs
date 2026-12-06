// Host action cards (#12, #14): register the `atl-approve` kind, teach the
// model how to offer it, and record the user's decision while running the ATL
// owner gate. Verified against the DSH 0.2.3-alpha.3 action-cards contract.
import assert from "node:assert/strict";
import { applyHostIntegrations, approvalCardSkill, APPROVAL_CARD_ACTION } from "../plugins/deepseek-host.mjs";

const project = "/tmp/proj-a";
function fixture({ withCards = true, gate = "approved" } = {}) {
  const state = { kind: null, skill: null, records: [], calls: [] };
  const ctx = {
    workspaceRegistry: { list: async () => [{ path: project }] },
    commands: { register: () => () => {} },
    ...(withCards ? {
      actionCards: {
        register: (kind) => { state.kind = kind; return () => {}; },
        record: (agent, decision) => state.records.push({ agent, decision }),
      },
      skills: { register: (skill) => { state.skill = skill; return () => {}; } },
    } : {}),
  };
  const host = {
    call: async (name, payload) => {
      state.calls.push({ name, args: payload.args });
      return gate === "approved"
        ? { status: "completed", stdout: "approved" }
        : { status: "failed", stderr: "owner gate refused" };
    },
  };
  return { ctx, state, host };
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
assert.equal(approvalCardSkill.name, 'atl-approval-card', "the model-facing skill ships with the kind");
assert.match(approvalCardSkill.content, /```action-card/, "the skill teaches the action-card block");
assert.equal(approvalCardSkill.invocation.modelInvocable, true);
assert.equal(approvalCardSkill.invocation.userInvocable, false);
assert.equal(state.skill.name, 'atl-approval-card');

const agent = { id: 'agent-1' };
const approved = await state.kind.act(agent, { cardId: 'card-1', action: APPROVAL_CARD_ACTION, details: { taskId: 'T-001' } }, 'approve', { note: 'ship it' });
assert.equal(approved.status, 'settled');
assert.equal(approved.decision.phase, 'approved');
assert.deepEqual(state.calls[0].args, ['approve', 'T-001', '--note', 'ship it'], 'the card runs the ATL owner gate with the note');
assert.deepEqual(state.records.at(-1).decision, { cardId: 'card-1', action: APPROVAL_CARD_ACTION, phase: 'approved', data: { taskId: 'T-001' } });

const deny = fixture();
applyHostIntegrations(deny.ctx, deny.host);
const denied = await deny.state.kind.act(agent, { cardId: 'card-2', details: { taskId: 'T-002' } }, 'deny', undefined);
assert.equal(denied.status, 'settled');
assert.equal(denied.decision.phase, 'denied');
assert.equal(deny.state.records.length, 1, "denial is recorded");
assert.equal(deny.state.calls.length, 0, "denial never runs the owner gate");

const fail = fixture({ gate: 'failed' });
applyHostIntegrations(fail.ctx, fail.host);
const failed = await fail.state.kind.act(agent, { cardId: 'card-3', details: { taskId: 'T-003' } }, 'approve', undefined);
assert.equal(failed.status, 'refused', "a failed owner gate is reported, not claimed as approved");
assert.equal(fail.state.records.at(-1).decision.phase, 'failed');
assert.equal(fail.state.kind.openPhases.includes('failed'), true, "a failed card can be retried");

const invalid = await fail.state.kind.act(agent, { cardId: 'card-4', details: { taskId: 'bad id' } }, 'approve', undefined);
assert.equal(invalid.status, 'refused');
assert.equal(invalid.reason, 'invalid-task');

const bare = fixture({ withCards: false });
assert.equal(applyHostIntegrations(bare.ctx, bare.host).actionCards, false, "a clean profile degrades without action cards");

console.log('PASS: ATL approval action card registers, records approve/deny, and degrades cleanly');
