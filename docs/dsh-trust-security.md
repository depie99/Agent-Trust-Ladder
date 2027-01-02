# DSH trust bundle security model

This page is the threat model and the short inventory for the native DSH bundle
(`@depie99/dsh-atl-trust`). It states exactly what the bundle adds to a host, which trust
boundaries it crosses, and what protects each one. The bundle is a Cordis plugin package: DSH
loads it with the same authority as any other bundle. It adds no permissions of its own.

## What the bundle adds

| Surface | Addition | Where |
|---|---|---|
| Tool hook | A `tools/pre-execute` participant that can ask the host for approval with a typed decision | `plugins/atl-trust-host.mjs` `registerGate` |
| HTTP routes | `GET /api/atl/trust/snapshot`, `POST /api/atl/trust/action`, `GET /api/atl/trust/receipt` | `registerRoutes` |
| Commands | `/trust`, `/verify`, `/gates` | `registerCommands` |
| Job | One `ctx.jobs` recheck worker; progress text only | `registerRoutes` action handler |
| Config | Three surface toggles plus workspace and verification settings | plugin `Config` |
| Client | Seven injected host packages; renders from the snapshot only | `client.js` |
| Files | Reads workspace evidence; writes only `<root>/.trust/manager/` | `dsh/lib/ledger.mjs` |
| Subprocess | Git plumbing: `rev-parse`, `add`, `write-tree`, `show` with a temporary index | `dsh/lib/ledger.mjs` |
| Environment | `ATL_PREVIEW_ROOTS` (development-only fixture switch, unset in production) | `readPreviewRoots` |

The bundle makes no direct network requests and stores no credentials. A configured `verifyCommand` runs through the platform shell with the host process permissions.

## Trust boundaries

1. **Web request -> host fence -> plugin.** The routes register through
   `ctx.connection.fetch`, so DSH's token/session fence runs before the handler. The snapshot
   answers `401` without the host cookie and `200` behind it (clean-install conformance).
2. **Tool call -> host pipeline -> ATL gate.** ATL can request approval through the host.
   A passing ATL recheck delegates to downstream host policy. On alpha.4 a final guard
   denies hard ceiling violations and checks completion evidence after any host approval.
   The integration tests exercise the packaged DSH registry and dispatch pipeline.
3. **Workspace filesystem -> ledger.** The bundle uses the root configured on the plugin row
   or resolves it through the DSH workspace registry.
   Path components under `.trust` are checked with `lstat`; a symlinked or non-directory
   component is refused before any write (regression test in `dsh/test/ledger_test.mjs`).
4. **Ledger -> git.** Git is invoked with argument arrays (never a shell) for repository
   plumbing only. Hooks are not executed by these commands.

## Threat analysis (STRIDE)

| Threat | Attack | Mitigation | Evidence |
|---|---|---|---|
| Spoofing | A page or script calls the snapshot route without a session | Host token fence; no custom auth bypass | conformance: no-cookie `401`, cookie `200` |
| Tampering | Truncate or rewrite the evidence ledger | Atomic temp+rename, revision CAS, cross-process lock, append-only receipts | `ledger_test`, `lock_test` |
| Tampering | Pre-plant a `.trust` symlink in a repository to redirect writes | `assertSafeDir`: components must be real directories under the root | symlink regression test |
| Repudiation | Edit or delete evidence after a verdict | Monotonic `seq` JSONL trail; receipt tree hash | `ledger_test` sequence tests |
| Information disclosure | Leak project data through the bundle | No network egress; routes behind the host fence; no secrets read or stored; `cache-control: no-store` | code inventory; conformance |
| Denial of service | Large or repeated ledger writes | Lock TTL and atomic writes; final guard denies when required policy data cannot be read | `lock_test` stale-lock cases |
| Elevation of privilege | Use the gate to bypass host approval | The final guard runs after the waterfall and approval. It can deny or abstain | alpha.4 registry and dispatch tests |
| Spoofing (UI) | Draw ATL UI outside the host slots | The client injects the seven named host packages and renders inside their slots; unknown snapshot -> render nothing | client package tests |

## DSH best practices applied

- **Fail quiet.** Every registration is individually guarded, `apply()` itself is guarded, and a
  missing service logs once and returns. A broken plugin must not take the host down
  (`host_plugin_test`: bare `{}`, `null`, and malformed config all pass).
- **Typed extension surface.** The gate returns the host's typed decision shape and falls
  through on any error; routes return JSON with `no-store`.
- **No extra permissions.** The package declares none; it uses only `ctx` services the host
  provides.
- **Externalized client runtime.** React and host primitives stay external so the package never
  ships a second copy of the UI runtime.
- **Least data.** The snapshot is a projection of the ledger; no environment variables, tokens,
  or file contents beyond declared evidence are returned.
- **Development switches are constrained.** `ATL_PREVIEW_ROOTS` is ignored unless set, and each
  mapped directory must resolve inside the host cwd.

## Residual risks and limits

1. **Interactive evidence prompts and final policy have different limits.** The
   pre-execute evidence prompt requires an existing ledger item. The final guard
   enforces hard limits even on a fresh workspace. Ordinary in-policy interactive
   edits remain subject to the host's permission policy.
2. **Verifier receipts record a configured check.** Self-attested answers cap the
   assessed rung at L2. Completion requires an explicit pass for the exact target
   revision and session, with the current tree and matching answer and command
   digests. A passing check cannot independently certify the prose answers.
3. **Dispatch coverage follows the tool classifier.** The guard covers the two
   native completion actions and classified tool calls. Shell command classification
   is heuristic (#174): a command is admitted without gating only when its whole
   Command Effect is provably read-only (allowlist + per-flag audit + composition,
   fail-closed to mutating); mutating commands keep the L2 gate, text-derived
   task class, and destructive-regex refusal. Read-only commands carry the same
   boundary as read-only tools — no credential-path or workspace checks — and the
   host sandbox owns filesystem confinement. Direct calls to
   service methods such as `ctx.goals.complete()` do not enter the tool pipeline.
4. **The ledger is local state, not an append-only notary.** A user with write access can delete
   `.trust/`. The receipt detects content changes, not deletion by the owner; the documented
   limit is a "self-consistent commit amend that rewrites both code and receipt" and ignored
   files.
5. **A hostile repository can influence git plumbing** through its `.git` configuration. The
   bundle uses plumbing commands and a temporary index, but it does not sandbox git itself; use
   the host sandbox when working with untrusted repositories.
6. **Workspace evidence is local to the configured project.** The guard compares
   the session working directory with the evidence workspace and denies calls it
   cannot resolve to that workspace. Receipts and tool preparation are separate
   from the host tool body and do not lock the entire workspace through dispatch.
7. **The client renders host-provided data.** Markdown/text from ledger items is rendered through
   the host renderer; sanitization is the host's contract.

## How to re-check

```sh
node --test dsh/test/ledger_test.mjs dsh/test/lock_test.mjs dsh/test/engine_test.mjs \
  dsh/test/store_test.mjs dsh/test/turn_test.mjs dsh/test/client_package_test.mjs \
  dsh/test/tui_test.mjs dsh/test/host_plugin_test.mjs
DSH_HOST_DIR=/path/to/pinned-host node --test dsh/test/monotonic_guard_test.mjs dsh/test/auto_review_order_test.mjs
node verification/dsh_trust_install_test.mjs   # needs the prepared host under .local/ (ATL_DSH_HOST selects a candidate, default the release pin)
npm audit --omit=dev                            # no runtime dependencies

The shipped `engines.dsh` is the exact alternation of `release/version.json` "hosts" - only hosts
whose tool-policy suites and clean-install conformance have passed. `DSH_HOST_VERSION` (suites) and
`ATL_DSH_HOST` (clean install) run a candidate host as evidence; the claim widens only through the
hosts list (issue #149).
```
