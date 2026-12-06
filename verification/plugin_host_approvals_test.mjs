// Host owner approval (#12, #14): DSH 0.2.3 approval requests need a live
// Agent and an open turn, so a slash command must never call
// ctx.approval.request(). The host-native decision surface is the
// `atl-approve` action card, covered by plugin_action_cards_test.mjs; the
// command keeps the direct ATL owner gate.
import assert from "node:assert/strict";
import { approveTask } from "../plugins/deepseek-host.mjs";

const registry = { workspaceRegistry: { list: async () => [{ path: "/tmp/proj-a" }] } };
const makeHost = (calls) => ({ call: async (name, payload) => { calls.push({ name, args: payload.args }); return { status: "completed", stdout: "approved" }; } });

let approvalAsked = false;
const ctx = {
  ...registry,
  approval: { request: async () => { approvalAsked = true; throw new Error("outside an open turn"); } },
};

const calls = [];
const result = await approveTask(ctx, makeHost(calls), "T-001", "ship it", undefined);
assert.equal(result, "approved", "the CLI owner gate result is returned");
assert.equal(approvalAsked, false, "a command never calls approval.request outside a model turn");
assert.deepEqual(calls[0].args.slice(0, 2), ["approve", "T-001"], "the command targets the task");
assert.deepEqual(calls[0].args, ["approve", "T-001", "--note", "ship it"], "the note is preserved");

const noSurfaceCalls = [];
const noSurface = await approveTask(registry, makeHost(noSurfaceCalls), "T-002", "", undefined);
assert.equal(noSurface, "approved", "without a host approval surface the flow is unchanged");
assert.equal(noSurfaceCalls.length, 1, "the CLI owner gate runs directly");

await assert.rejects(() => approveTask(registry, makeHost([]), "", "", undefined), /usage: \/atl-approve/);

console.log("PASS: owner approval runs through the ATL gate and never misuses the host approval service");
