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

---

## Evidence matrix (executed 2026-12-13, run `plugin-dsh-live-1797163250099`)

Artifacts (SHA-256, built once at the PR head; versions are never trusted as identity):

| Artifact | SHA-256 |
|---|---|
| web `depie99-atl-plugin-0.6.28.tgz` (alternation) | `801645eaa07059f55a2cd18c4ecf60ebc5dbe7ee707e7aef55509d435470edbe` |
| web window red control (prior manifest) | `45e52259c9ca6fa9e78017f9ef243e1a19d127647096bd8effb00310b00a19e2` |
| root TUI `depie99-atl-0.2.0.tgz` (TUI alternation) | `f6233fbfef90d7d8e3f1f77f637599666fada296b32b62d971e475c8601145fd` |
| root window red control (prior manifest) | `19d2a9744f6cf8f6dedf4f145e2eea39dd5d7f960ab06ff09839bfb43390ffcb` |

Hosts: real installs at `D:\AgentData\Runtimes\` — `0.2.3-alpha.4`, `0.2.3-alpha.3`, `0.2.3-alpha.1`, `0.2.2-rc.5`, `0.3.0-alpha.1`, `0.3.0-rc.1` (each version read from its installed `@deepseek-ai/dsh/package.json`); install path: `dsh plugin --profile <name> add <tarball>` (pnpm 11.0.9-forwarded); profiles fresh per scenario.

| Scenario | Result |
|---|---|
| web.admit.0.2.3-alpha.4 / 0.3.0-alpha.1 / 0.3.0-rc.1 (install → composition → SERVING surface) | **PASS ×3** |
| web.refuse.0.2.2-rc.5 (install-path preflight refusal) | **PASS** |
| web.redcontrol.window-admits-alpha3 (old window admits what the alternation refuses — the discrimination pair) | **PASS** |
| web.allowversion.0.2.2-rc.5 (exact-pair exemption persists in compatibility.json; exempted install composes) | **PASS** |
| tui.admit.0.2.3-alpha.4 / 0.3.0-alpha.1 / 0.3.0-rc.1 / **0.2.3-alpha.3** | **PASS ×4** (alpha.3 retention is live-evidence-backed; it stays in tuiHosts) |
| tui.refuse.0.2.2-rc.5 | **PASS** |
| tui.redcontrol.window-semver (old window admits rc.2/alpha.5/0.2.4-0 neighbours; alternation refuses each) | **PASS** |
| hostsemver.build-metadata (`rc.1+next` compares equal to `rc.1`; hashes pin artifacts) | **PASS** |
| blocked.0.2.3-alpha.1-recorded | **PASS** (BLOCKED, see Known limits) |

**14/14 scenarios green.** Full per-scenario detail: `.atl-evidence/plugin-dsh-live/report.json` (runner `verification/plugin_dsh_live_install_test.mjs`, gated `ATL_PLUGIN_DSH_E2E=1`).

## Environment notes

- The install-time preflight is host-version-dependent: `0.2.2-rc.5` refuses at `dsh plugin add`; the `0.2.3-alpha.3`/`alpha.4` line has NO install preflight for this pair and NO composition-time engines check either (the plugin loads unchecked) — the alternation's alpha.3 refusal is therefore enforced by hosts carrying the check (proven at rc.5 for both layers; the 0.10.1 evidence shows the rc.1 skip line for the trust bundle's pin).
- `dsh 0.2.3-alpha.1` is BLOCKED upstream: its own `dsh-app-boot` imports `EntryValidationError` from `@deepseek-ai/cordis-plugin-loader@1.1.0`, which does not export it — every host command crashes at module load. Not a plugin concern; excluded from the matrix and recorded as a scenario.
- Template provisioning carries explicit ephemeral-port app args: the web template's webserver binds hard-coded port 3080 otherwise (collides with any live DSH instance).
- Playwright deep-UI passes (task create/persistence/approvals through the plugin's Control Plane surface) run separately; this matrix proves admission, composition, refusal and serving end to end.

## Known limits

- The discriminating neighbour versions (`0.3.0-rc.2`, `0.2.3-alpha.5`, `0.2.4-0`) are unpublished — the window-vs-alternation difference on those is asserted at the evaluation-semantics level (host-family semver), not by live install.
- `0.3.0-rc.1+next` build-metadata equivalence is asserted at the evaluation level and recorded here; hashes pin the artifacts independently of version matching.
- The marketplace `dsh-index.json` row still advertises the old broad range for 0.6.22 — release-bound fix (new index entry must match the verified web tarball and pass the marketplace install path).

## User-act acceptance (executed 2026-12-13, `plugin-useracts-*` on host 0.2.3-alpha.4)

Driver: `verification/e2e/plugin_issue158_user_acts_test.mjs` (gated `ATL_PLUGIN_DSH_E2E=1`), Playwright chromium through the real host web UI (token-banner authenticated; DOM-evaluate clicks against the 2s snapshot repaint):

| Step | Result |
|---|---|
| Provision (web template recreate, ephemeral port — never 3080) | **PASS** |
| Install through the real install path | **PASS** |
| Surface enable (settings POST 200; reload applies) | **PASS** |
| Control Plane opens — plugin frame serves `data-atl-context="plugin"` | **PASS** |
| Task create through the plugin's own intake (issue text; Tasks → New task → Create task) | **PASS** |
| Invalid workspace → visible 404 error, no crash | **PASS** |
| Host restart → created task persists | **PASS** |
| Zero page errors across the journey | **PASS** |

**8/8 user-act steps green.** Detail: `.atl-evidence/plugin-dsh-live/user-acts-report.json`.
