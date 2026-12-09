# Changelog

## 0.10.0 — 2026-12-07
- Trust-only DSH plugin `@depie99/dsh-atl-trust`; the Control Plane is not included.
- One settings card; six enforced rungs (L0–L5); composer Trust opener; command results via toast.
- Ledger root from plugin config or the host workspace; no write on a snapshot GET.
- Offline suites: contract, host-command wiring, five-state DOM harness.
- Host pin: DSH 0.2.3-alpha.4; Node `^24.22.3 || >=26.13.1` (mirrors the host's own engine range).
- Breaking: renamed from `@depie99/atl-trust-dsh`; install only on the pinned alpha.

### Fixes before first publish (same 0.10.0)
- `StateError` now sets `name = "StateError"`; callers that retry it across a module boundary
  used to see `name === "Error"` and rethrow a transient lock timeout (the CI failure).
- Lock retry budget 3 x 250ms → 8 x 250ms with +/-25% jitter, so a holder that keeps the lock
  across a slow `fsync` is waited out instead of refused.
- `toast` events are scoped to the session that wrote them; a session-bound read no longer
  inherits another session's toast (a sessionless read still shows the latest one).
- A lane at the top rung (L5) no longer reports "Held: ... cap" for a next rung that does not
  exist.
- The activation seed is per `apply()`; a second workspace instance seeds its own ledger.
- Removed dead "Latest receipt" branches from the Trust tab; the agent-trust-ladder skill text
  no longer claims L0–L7.
- Security: five fresh self-recorded answers no longer promote past L2. Evidence-only or
  agent-recorded answers are self-attested (`policy.SELF_ATTESTED_CAP = 2`); a recheck earns L3
  only when a real verifier passed and its receipt still covers every fresh answer. The verdict,
  snapshot and receipts disclose this as `verified: false`.
- Security: the gate now covers commands, not only edits. A command needs L2; a destructive
  command (`rm -rf`, `git reset --hard`, force-push, …) is held at L1 by the irreversibility cap
  and always asks, with the command named in the card. Read-only tools remain a passthrough.
