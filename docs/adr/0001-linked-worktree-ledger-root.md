# ADR 0001 — Linked-worktree ledger root for the DSH trust ledger

- Status: accepted (recorded 2026-12-12; decision first documented on [#114](https://github.com/depie99/Agent-Trust-Ladder/issues/114))
- Context: DSH `0.2.3-alpha.1` ships linked-worktree sessions; ATL's trust ledger is repo-local at `.trust/manager/dsh/`
- Deciders: ATL maintainers
- References: [#114](https://github.com/depie99/Agent-Trust-Ladder/issues/114), [#112](https://github.com/depie99/Agent-Trust-Ladder/issues/112), `dsh/lib/ledger.mjs`, `dsh/lib/lock.mjs`

## Context

Git keeps `HEAD`, the index, and the working tree per linked worktree; only `.git/common` is shared. DSH sessions can enter and leave worktrees. The trust ledger must answer two different questions, and the worktree model treats them differently:

1. **Ownership** — who may execute a task, and which result generation is current? After a restart, a coordinator must reject a stale worker's result. Ownership survives worktree switches: two workers in two worktrees for the same task are competitors for ONE task, not owners of two tasks.
2. **Evidence** — what did a verifier actually prove, on which tree? A receipt is bound to a `tree_hash` of the tree the verifier ran on (temp `GIT_INDEX_FILE`, `git add -A -- . ':(exclude).trust'`, `git write-tree`). That binding is only meaningful inside the tree it was computed on.

## Decision

**The trust ledger, its evidence and receipts stay per-worktree. Coordination state (task ownership, leases, fencing generations) anchors at the registered project root.**

- Each worktree keeps its own `.trust/manager/dsh/` (snapshot, `receipts.jsonl`, `state.lock`, `receipt.json`) — the shipped layout at `dsh/lib/ledger.mjs:5-8`, unchanged.
- New receipts record a `worktree` identifier alongside `tree_hash` so aggregation can present them as history.
- Managed jobs read and write ownership at the project root the ATL launcher opened; that root is validated against `git rev-parse --git-common-dir` so two roots of one repository resolve to one ownership reference. The worker receives its worktree root separately.
- A receipt produced in worktree A is **history** in worktree B: readable, never acceptable for a completion decision there. Acceptance in B requires verification in B (the tree-hash equality check fails naturally across trees).
- `#114`'s "Preferred: anchor `.trust/` to `git-common-dir`" option is **rejected** for evidence: an anchored ledger would mix receipts across trees and make cross-worktree receipt acceptance possible — the exact forgery surface `attested` mode exists to narrow.

## Alternatives considered

| Option | Verdict | Reason |
|---|---|---|
| Anchor `.trust/` at `git-common-dir` (shared ledger) | Rejected for evidence, accepted for coordination only | Shared evidence would let a receipt from tree A satisfy a gate on tree B; `HEAD` and the index are per-worktree, so `attested` mode's `git show HEAD:…` comparison is meaningless outside the recording tree |
| Shared ledger for everything | Rejected | Same cross-tree acceptance problem, plus a single lock becomes the contention point for concurrent worktree workers |
| Fully independent per-process ledgers (no root anchoring) | Rejected | Ownership would fragment: two worktrees could run the same task concurrently and both record plausible receipts; restart ownership recovery would have no single reference |

## Consequences

- Receipts are only valid where they were verified; operators re-verify after a worktree switch. `/trust` prints the ledger root it read (landed in [#154](https://github.com/depie99/Agent-Trust-Ladder/pull/154)) so the mismatch is visible.
- Concurrency safety stays with the shipped container-safe lock (`8 × 250 ms` bounded retry, steal-on-dead-pid; `dsh/lib/lock.mjs`) per ledger file; ownership concurrency moves to the project-root coordination store, which uses fencing generations checked at result acceptance.
- No data migration: existing per-worktree ledgers keep working. Active jobs finish on the root they started with; new jobs use project-root coordination. Rollback is dropping the coordination anchoring — the per-worktree files need none.

## Follow-ups

- [ ] Two-worktree / two-process test: a receipt recorded in worktree A fails the decision check in worktree B; a stale generation's result is rejected at the project root (`ledger_test.mjs` extension; W2 on [#114](https://github.com/depie99/Agent-Trust-Ladder/issues/114))
- [ ] Receipt `worktree` field on new receipts (aggregation presents worktree + revision as history)
- [ ] `/trust` surface already prints the root; the tasks-page aggregation view lists per-worktree receipts as history (`#116` R-list)
