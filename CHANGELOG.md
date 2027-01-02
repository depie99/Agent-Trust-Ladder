# Changelog

## 0.10.2 — 2027-01-02 (issue #174)
- Shell commands are classified by **Command Effect** — what the command invokes —
  instead of running the edit-target path regexes on raw command text. A provably
  read-only command (`ls`, `grep`, read-only `git` subcommands, vetted `pwsh`
  cmdlets; allowlist + per-flag audit + all-parts composition, fail-closed) is
  admitted at required level 0: no guard refusal, no gate ask, in every workspace,
  declared ceilings included. The reported case — `ls -d ~/harness/deploy/a2a*`
  refused as `production_ops` — is admitted; so is its `dep*/` glob variant.
- Mutating commands keep today's pipeline byte-for-byte: L2 required, task class
  derived from command text (it is load-bearing protection — `deploy.sh --plan` in
  a docs workspace still refuses), destructive-regex irreversibility unchanged.
  The destructive regex is skipped only for commands recognized read-only, so
  `grep -n "git reset --hard" README.md` is no longer "irreversible".
- The #174 ceiling-refusal formatter and its suite port upstream from
  depie99/atl-marketplace#37: every refusal backed by a real ceiling comparison
  names the binding class, its ceiling, and the required level; an unsupported
  declared class keeps its own honest reason.
- Out of scope (follow-ups: atl-marketplace #47/#48): `terminal_send`'s `args.text`
  payload, veto-based irreversible refusals (e.g. `find -delete` stays L2-gated),
  and evasion hardening for obscured mutating targets.
- Evidence: red control recorded at `d13f76d` (`command_effect_test` TC-CE-018
  discriminates); offline suites `command_effect_test` 18/18, `refusal_message_test`
  7/7, `engine_test` 23/23, `host_plugin_test` 21/21; real host `0.2.3-alpha.4`
  `monotonic_guard_test` 10/10 + `auto_review_order_test` 2/2; seven-row live
  receipt (`verification/plugin_command_effect_live_test.mjs`, opt-in
  `ATL_COMMAND_EFFECT_E2E=1`).

## Unreleased — @depie99/atl-plugin 0.6.28 / root @depie99/atl 0.2.0 (issue #158)
- The Control Plane plugin bundle and the root package no longer declare a window for DSH hosts.
  The plugin's `engines.dsh` is now the exact tested-hosts alternation
  (`0.2.3-alpha.4 || 0.3.0-alpha.1 || 0.3.0-rc.1`), derived at build time from
  `release/version.json`; the root TUI package declares its own evidence-backed list
  (`0.2.3-alpha.3 || 0.2.3-alpha.4 || 0.3.0-alpha.1 || 0.3.0-rc.1`) because the dsh-TUI surface has a
  separate live-check history. Under the host's `includePrerelease: true` evaluation the old windows
  admitted untested `0.3.0` prereleases — and the root window's refusal of `0.3.0-rc.1` blocked a
  tested host. Behavior change: DSH `0.2.3-alpha.3` is no longer admitted by the WEB PLUGIN (it was
  never tested there); the TUI retains it pending its live acceptance run. Both manifests are
  drift-guarded by tests, and the live install scenarios run on real hosts through the real install
  path (`verification/plugin_dsh_live_install_test.mjs`, CI job "ATL live scenarios").

## 0.10.1 — 2026-12-12
- The host range is a tested range, not a claim (#149): `engines.dsh` is now the exact alternation
  of `release/version.json` "hosts" — `0.2.3-alpha.4 || 0.3.0-alpha.1 || 0.3.0-rc.1` — grown only
  when a host passes the tool-policy suites and the live clean install. The old builder assembled
  `'>=' + host + ' <0.2.3-alpha.5'` with the ceiling as a string literal, so the range could never
  describe more than one build (and bumping `host` alone would have produced an empty range).
- Verified on all three hosts: the tool-policy suites (guard + Auto review ordering, 8/8 each) and
  the live clean-install conformance; on 0.3.0-rc.1 the previously shipped pin made the host skip
  the bundle outright (`dsh: skipping profile bundle ... incompatible with dsh 0.3.0-rc.1`).
- `DSH_HOST_VERSION` (suites) and `ATL_DSH_HOST` (clean install) run a candidate host as evidence;
  an unlisted version warns and never widens the claim. CI runs the suites once per listed host
  (`dsh-host` matrix, read from `release/version.json`).
- `dsh:test` now includes the package/contract range assertions (`host_range_test`); the contract
  test fails on any hand-written range literal returning to the builder.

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
