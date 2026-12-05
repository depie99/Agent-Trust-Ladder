// ============================================================================
// Turn finish predicate shared by the client surfaces and the tests.
//
// The chat card describes the work of a turn, so a turn that died on a model,
// quota, or tool error must not wear a trust verdict it never earned. The host
// closes every turn as status "closed"; the reason lives at
// turn.end.data.reason.kind (TurnEndReasonMap: completed | aborted | blocked |
// error | max-tokens | interrupted | forked).
// ============================================================================

const CLEAN_KINDS = new Set(["completed"]);
const DIRTY_WORDS = new Set([
  "failed", "error", "aborted", "cancelled", "canceled",
  "interrupted", "quota", "timeout", "blocked", "max-tokens", "forked",
]);

export function turnEndKind(turn) {
  const end = turn && turn.end && typeof turn.end === "object" ? turn.end : null;
  const data = end && end.data && typeof end.data === "object" ? end.data : null;
  const reason = data && data.reason && typeof data.reason === "object" ? data.reason : null;
  return reason && typeof reason.kind === "string" ? reason.kind.toLowerCase() : null;
}

export function turnFinishedCleanly(turn) {
  if (!turn || turn.status !== "closed") return false;
  const end = turn.end && typeof turn.end === "object" ? turn.end : null;
  if (turn.error || (end && end.error) || turn.ok === false || (end && end.ok === false) || turn.failed === true) {
    return false;
  }
  const kind = turnEndKind(turn);
  if (kind !== null) return CLEAN_KINDS.has(kind);
  // No host reason: fall back to any textual verdict fields the event may carry.
  const words = [];
  [turn.reason, turn.outcome, end && end.reason, end && end.status, end && end.outcome]
    .forEach((value) => { if (typeof value === "string") words.push(value.toLowerCase()); });
  return !words.some((value) => DIRTY_WORDS.has(value));
}
