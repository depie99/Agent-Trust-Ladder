// Tests for the turn-finish predicate that decides whether the chat verdict
// card may describe a turn. A turn that died on a model/quota/tool error must
// not wear a trust verdict it never earned (vision bug #3).
//
// node --test Agent-Trust-Ladder/dsh/test/turn_test.mjs

import test from "node:test";
import assert from "node:assert/strict";

import { turnEndKind, turnFinishedCleanly } from "../web/turn.mjs";

function turn(kind, extra) {
  const data = {};
  if (kind !== undefined) data.reason = kind === null ? {} : { kind: kind };
  return Object.assign({ turn: 1, status: "closed", end: { type: "turn/end", data: data } }, extra || {});
}

test("a completed turn is clean", function () {
  assert.equal(turnEndKind(turn("completed")), "completed");
  assert.equal(turnFinishedCleanly(turn("completed")), true);
});

test("every host failure kind hides the card", function () {
  for (const kind of ["error", "aborted", "blocked", "max-tokens", "interrupted", "forked"]) {
    assert.equal(turnFinishedCleanly(turn(kind)), false, kind + " must not render a verdict card");
  }
});

test("a turn that is not closed renders nothing", function () {
  const open = turn("completed");
  open.status = "running";
  assert.equal(turnFinishedCleanly(open), false);
  assert.equal(turnFinishedCleanly(null), false);
});

test("the quota failure from the live host is rejected", function () {
  const quota = turn(undefined);
  quota.end.data.reason = { kind: "error", error: { code: "QUOTA", status: 402 } };
  assert.equal(turnFinishedCleanly(quota), false);
});

test("explicit error fields and textual reasons are rejected", function () {
  assert.equal(turnFinishedCleanly(turn("completed", { error: "boom" })), false);
  assert.equal(turnFinishedCleanly(turn("completed", { ok: false })), false);
  const textual = turn(undefined, { reason: "aborted" });
  assert.equal(turnFinishedCleanly(textual), false);
});

test("a closed turn without a reason is treated as clean", function () {
  assert.equal(turnFinishedCleanly({ turn: 1, status: "closed" }), true);
});
