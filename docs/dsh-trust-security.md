# DSH trust bundle security model

This page is the threat model and the short inventory for the native DSH bundle
(`@depie99/atl-trust-dsh`). It states exactly what the bundle adds to a host, which trust
boundaries it crosses, and what protects each one. The bundle is a Cordis plugin package: DSH
loads it with the same authority as any other bundle. It adds no permissions of its own.

## What the bundle adds

| Surface | Addition | Where |
|---|---|---|
| Tool hook | A `tools/pre-execute` participant that can ask the host for approval with a typed decision | `plugins/atl-trust-host.mjs` `registerGate` |
| HTTP routes | `GET /api/atl/trust/snapshot`, `POST /api/atl/trust/action`, `GET /api/atl/trust/receipt` | `registerRoutes` |
| Commands | `/trust`, `/verify`, `/gates` | `registerCommands` |
| Job | One `ctx.jobs` recheck worker; progress text only | `registerRoutes` action handler |
| Config | Five booleans (verdict, gate, panel, pins, tui field) plus `root` | plugin `Config` |
| Client | Seven injected host packages; renders from the snapshot only | `client.js` |
| Files | Reads workspace evidence; writes only `<root>/.trust/manager/` | `dsh/lib/ledger.mjs` |
| Subprocess | Git plumbing: `rev-parse`, `add`, `write-tree`, `show` with a temporary index | `dsh/lib/ledger.mjs` |
| Environment | `ATL_PREVIEW_ROOTS` (development-only fixture switch, unset in production) | `readPreviewRoots` |

The bundle makes **no network requests**, stores **no credentials**, does not eval code, and
does not spawn a shell.

## Trust boundaries

1. **Web request -> host fence -> plugin.** The routes register through
   `ctx.connection.fetch`, so DSH's token/session fence runs before the handler. The snapshot
   answers `401` without the host cookie and `200` behind it (clean-install conformance).
2. **Tool call -> host pipeline -> ATL gate.** The gate only returns a typed decision
   (`ask`/`allow`) or falls through to `next()`; the host sandbox and permission policy still
   apply. The gate is advisory over the host, not a replacement for it.
3. **Workspace filesystem -> ledger.** The bundle treats the session cwd as the project root.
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
| Denial of service | Large or repeated ledger writes | Bounded reads, lock TTL, atomic writes; gate fails open instead of blocking the host | `lock_test` stale-lock cases |
| Elevation of privilege | Use the gate to bypass host approval | The gate cannot allow beyond host policy: it returns a decision the host still enforces; pins default off | host tests for gate decisions |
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

1. **The gate is fail-open.** If evidence evaluation throws, the call proceeds through the host
   policy. ATL cannot grant more than the host allows; it can only insist on approval sooner.
2. **The agent is the evidence recorder, not the certifier.** Self-recorded or evidence-only
   (no `verifyCommand`) answers are self-attested and cap the rung at L2; L3 requires a
   verifier-backed recheck whose receipt still covers every fresh answer. The prose answers
   themselves are still unverified claims — a passing suite proves the checks, not the prose.
3. **Uninitialised workspaces are ungated.** The gate acts only where a ledger item exists; on a
   workspace ATL never seeded, every tool call passes through (fail-open, as above).
4. **The ledger is local state, not an append-only notary.** A user with write access can delete
   `.trust/`. The receipt detects content changes, not deletion by the owner; the documented
   limit is a "self-consistent commit amend that rewrites both code and receipt" and ignored
   files.
5. **A hostile repository can influence git plumbing** through its `.git` configuration. The
   bundle uses plumbing commands and a temporary index, but it does not sandbox git itself; use
   the host sandbox when working with untrusted repositories.
6. **Root is the session cwd.** The bundle assumes the user chose that project; it refuses
   symlinked `.trust` components but cannot validate the project contents.
7. **The client renders host-provided data.** Markdown/text from ledger items is rendered through
   the host renderer; sanitization is the host's contract.
8. **The root guard covers the registry path only (and only where the host exposes it).** The
   monotonic guard denies agentless `ctx.tools.execute()` calls that violate a task-class ceiling
   or complete a task without fresh evidence — but only on hosts whose `ctx.tools` exposes
   `guard()` (verified in the pipeline docs; feature-detected at apply, logged once when absent).
   A plugin that calls a goal/task service directly, or a host build without the API, is not
   covered — that residual is the upstream `goal/before-change` ask in #113. Per-agent
   `tools.restrict()` masks (#113 "mask before guard") are not implemented yet; the marketplace
   conformance suite (#6) owns their runtime acceptance.
9. **The waterfall prepend narrows, but does not close, ordering exposure.** The ATL gate
   prepends itself to `tools/pre-execute`, so no later-registered participant can stop the
   waterfall ahead of it (verified: auto-review also prepends and is `next()`-transparent, so its
   allow cannot bypass an ATL hold). A future participant that both prepends and returns a
   first-class allow would sit before ATL by registration order; the durable fix is the host's
   monotonic-guard layer, documented for the pipeline but not exposed on 0.2.3-alpha.4.

## How to re-check

```sh
node --test dsh/test/ledger_test.mjs dsh/test/lock_test.mjs dsh/test/engine_test.mjs \
  dsh/test/store_test.mjs dsh/test/turn_test.mjs dsh/test/client_package_test.mjs \
  dsh/test/tui_test.mjs dsh/test/host_plugin_test.mjs
node verification/dsh_trust_install_test.mjs   # needs the prepared alpha.3 host under .local/
npm audit --omit=dev                            # no runtime dependencies
```
