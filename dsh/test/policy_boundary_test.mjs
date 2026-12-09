import assert from "node:assert/strict";
import test from "node:test";
import * as policy from "../lib/policy.mjs";

test("the DSH adapter states its L0-L5 ceiling over the canonical ATL L0-L7 ladder", () => {
  assert.equal(policy.CANONICAL_MAX_LEVEL, 7);
  assert.equal(policy.ENFORCED_MAX_LEVEL, 5);
  assert.equal(policy.parseLevel("L6"), 5);
  assert.equal(policy.parseLevel("L7"), 5);
  assert.equal(policy.rungFor({ record: { rung: "L7" }, status: "verified", taskClass: "docs_and_examples" }).label, "L5");
});
