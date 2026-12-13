# Spec — issue #158 live acceptance: plugin + TUI host ranges

Issue: #158 · PR: #164 · Input: an isolated copy of the issue text (below) · Dose: Critical (compatibility boundary, published artifacts)
Status: accepted by owner directive 2026-12-13 ("Always run live test… build scenarios to test each and every positive and negative possibility")

## Issue interpretation (expected)

The DSH host evaluates `engines.dsh` **alone** with `semver.satisfies(runtime, range, { includePrerelease: true })`. A plain window (`>=0.2.3-alpha.3 <0.3.0`) therefore admits untested prereleases of the next line (`0.3.0-alpha.1`, `0.3.0-rc.1`). The fix must make every shipped DSH-facing manifest admit **only hosts with recorded live evidence**, per artifact:

| Artifact | Engines carrier | Range source |
|---|---|---|
| Web plugin `@depie99/atl-plugin` (deepseek bundle) | bundle `package.json` → dist + marketplace index | tested web hosts |
| Root TUI bundle `@depie99/atl` (packs from the repo root; `dsh-plugin.json` host entry `plugins/atl-trust-tui.mjs`) | root `package.json` | tested TUI hosts — a **separate list**: the previous root manifest admitted `0.2.3-alpha.3`, so the TUI list is `0.2.3-alpha.3` + the three web hosts, **each retained only if its own live checks pass** |
| Trust bundle `@depie99/dsh-atl-trust` | its own manifest | unchanged since #157 (existing list) |

Affected artifacts: the two manifests above, `package-lock.json` (still carries the old window — drift), `CHANGELOG.md` (behavior change undocumented), `release-evidence/0.10.1.md` (its "plugin still uses a window" Known-limits line becomes false), the marketplace `dsh-index.json` row (release-bound; stays out of this PR's scope but is re-verified against the packed web tarball).

## Rules (normative)

1. Admission is exact-member: a host is admitted iff its exact version is a listed member (semver build metadata ignored by the host — `0.3.0-rc.1+next` compares equal to `0.3.0-rc.1`; therefore **tarball SHA-256 hashes are recorded separately from version matching**).
2. Every retained host version has executed live checks on a real host of that exact version. No live checks → no membership.
3. Refusals must be observed on real published hosts, at both lifecycle points that check engines: bundle install/enable (`incompatible-version`) and profile composition (the "skipping profile bundle … incompatible with dsh" startup skip).
4. The prior manifests are the red control: with either broad window restored, the refusal scenarios must fail (the window-built artifact is admitted where the alternation-built one is refused).
5. Clean-room discipline: fresh profile per scenario, the real host install path, no `allow-version` exemptions except in the exemption scenarios.
6. ATL and its automation never merge, enable auto-merge, or enqueue a PR for merge.

## Acceptance examples

| Given | When | Then |
|---|---|---|
| Web tarball (alternation) built once at the PR head, SHA-256 recorded | clean-install on host `0.2.3-alpha.4` / `0.3.0-alpha.1` / `0.3.0-rc.1`, fresh profile each | install succeeds; `--dump-config` shows the `agent-trust-ladder` row with `requirements {"engines.dsh": "0.2.3-alpha.4 \|\| 0.3.0-alpha.1 \|\| 0.3.0-rc.1"}`; no startup skip |
| Same web tarball, profile booted (web) | open the Control Plane plugin surface, create a task from issue #158's own text, save, approve and deny its approval request, restart the host | task persists with correct status; approval/deny recorded; restart keeps state; no error surfaces |
| Web tarball, negative inputs | missing workspace, invalid input, refused action | visible error; no unintended state change |
| Web tarball on host `0.2.2-rc.5` and on `0.2.3-alpha.1` (published, untested) | clean-install attempt | `incompatible-version` refusal at install; profile composition skips the row with the skip line naming `engines.dsh` |
| Root TUI tarball on `0.2.3-alpha.4`, `0.3.0-alpha.1`, `0.3.0-rc.1`, `0.2.3-alpha.3` | clean-install, TUI boot | TUI bundle layer renders (verdict renderer / status field / trust scene); `/trust` and `/verify` commands respond; only versions whose live checks pass stay in the root manifest |
| Root TUI tarball on `0.2.2-rc.5` | clean-install attempt | `incompatible-version` refusal |
| Host `0.3.0-rc.1+next` (semver build-metadata twin of a tested host) | composition | admitted exactly as `0.3.0-rc.1` would be (build metadata ignored) — recorded as known semantics, tarball hashes pinned separately |
| `plugin allow-version @depie99/atl-plugin@<v> --dsh-version <refused-host> --accept-risk` | install on a refused host | exemption persisted per profile in `compatibility.json`, scoped to the exact pair; row installs and runs |
| Old window manifest (red control) | rebuild the bundle with the prior window, run the refusal scenarios | alpha.3 / `0.2.2-rc.5` installs SUCCEED (the defect), refusal scenarios FAIL — proving the suite catches the regression |
| Marketplace `dsh-index.json` | compare row to the verified web tarball | current row (`>=0.2.2-rc.1 <0.3.0`, 0.6.22) mismatches → release-bound: gated on a new index entry matching the verified tarball + marketplace install path |

## Out of scope

Merging (never), publishing the marketplace release, changing the trust bundle's range, adding host versions without live evidence.

## OPEN / ASSUMPTION

- ASSUMPTION (host source, #149 evidence): install-time refusal prints `incompatible-version`; composition-time refusal prints the "skipping profile bundle" line — both re-observed live in this acceptance run.
- OPEN: whether the TUI live checks pass on `0.2.3-alpha.3` — decided by the run, not by preference.
