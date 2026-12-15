# Issue 165 DSH 0.3.0-rc.2 web acceptance

Tested on Windows with Node 24.23.0 and the registry DSH 0.3.0-rc.2 runtime. Baseline revision 0e8a60f; remediation head e6d6d1d and later.

## rc.2 admission

- A fresh rc.2 profile rejected the baseline web archive with exit code 1 and reported the exact range ending at rc.1. DSH restored the profile dependencies. Baseline SHA-256 4d716a6301c019cf17d021cfadfe603cb234c0b8b9b17a848b0ab1dc34e7f014.
- With DSH_HOST_VERSION=0.3.0-rc.2 and DSH_HOST_DIR pointing to the installed runtime, the Auto review and monotonic guard suites passed all checks — now 10 per host (8 existing + the two Computer Use regressions), repeated on every tested host: 0.2.3-alpha.4, 0.3.0-alpha.1, 0.3.0-rc.1, 0.3.0-rc.2. The dsh job check list passed 116/116; the DSH contract check, agent-text lint, agent_text_test and docs-reference --check all returned exit 0.
- The root TUI bundle's exact range still ends at rc.1 (tuiHosts unchanged — the TUI keeps a host only through its own acceptance, issue #158). The host semver assertions reject unlisted rc.3, 0.3.0-alpha.5 and the 0.3.0 final release.
- npm uses the same filename for both manifests, so the live runner packs each old-window control into a separate directory: the consumer receives the archived bytes recorded in the corresponding hash. Final-run digests (candidate web depie99-atl-plugin@0.6.28 afb6e2b872b5df3eafde36f35ee67b92346487ddd62978cd2b9cabb8d91da8b3, window control 7e388dfc939092f9b92adde31e5a2f4a1ab3d72c233e3bb56cb9000e5c09f95b, root depie99-atl@0.2.0 9d1867e728bfa11e473b9528b6def3d811655d505873a28165f0221e95c89a3e, root window control 5df050503588404b231764bf47faaa3898ca7122a882a4bfd8d778cd0028fd3d) are per-build: npm tarballs embed mtimes, so identity is pinned per recorded run, not across runs.

## Computer Use enforcement (issue #165 negative case)

rc.2 ships Computer Use. The stock `cua-mcp` profile composes a standalone MCP server without ATL, so caller-side enforcement there belongs to the calling harness and stays a recorded limit. The governed path is an ATL-composed host: rc.2 registers `cua_run_code` (a persistent program runtime with run_code semantics, args `{code, description}`) through the normal tool pipeline, and a host connected to a `cua-mcp` MCP server sees the same tool as `mcp__cua-mcp__cua_run_code` (the host's `mcp__<serverName>__<rawName>` public naming). Before the fix both executable forms classified as `other` and passed the final guard and the Auto review gate ungated; the regressions failed exactly so (red), then the policy change turned them green.

- `dsh/lib/policy.mjs`: `cua_run_code` joins the command set (the run_code policy: L2, task-class ceilings, Auto review); `cua_get_api_reference` joins the read-only set; names under the host MCP naming classify by their trailing raw-tool segment — exact-name matching, never a broad `mcp__` prefix rule, and it can only add gating (a hidden or garbled raw name falls through to `other`, the level the plain wrapper already had). `cua_reset` stays unclassified: mapping a stateful reset would introduce new authority and needs a policy-owner decision.
- `dsh/test/monotonic_guard_test.mjs`: both forms hold at the command tier with a refused approval — the program sentinel file is never created even after an earlier allow executed in the same session; the production_ops class ceiling denies both forms hard with no approval prompt; the reference lookup and reads stay passthroughs.
- `dsh/test/auto_review_order_test.mjs`: through the real pre-dispatch pipeline (ToolExecutionPipeline + the host auto-review plugin + ATL) in BOTH composition orders, `cua_run_code` and its MCP form are held at the gate (`Needs L2 to run`) and reach the actual reviewer, while the reference lookup dispatches without a review.
- The fixture proves the guard on the dispatch path through the real host ToolsService with sentinel bodies; in-process PTC program execution (which would assemble the host's fs/subprocess/sandbox/sandboxPolicy runtime services) remains out of the fixture and is recorded as a limit, not a claim.

## Authenticated web acceptance (each `web.admit.<version>` leg)

An HTTP answer of any status never proved the plugin works, so the admit legs now finish with the act a real session performs, on every tested web host (alpha.4, 0.3.0-alpha.1, rc.1, rc.2), 16/16 scenarios passing:

- provisioning awaits shutdown, drains the boot output, and fails on an early non-zero exit;
- the boot banner's launch-token URL exchanges for a session cookie (missing cookie fails the leg), and the same ATL route refuses the anonymous caller;
- the host workspace registry lists exactly the seeded disposable project — disclosed: the registry has no headless create path, so the seed writes byte-for-byte the record the host's own `createCanonical` writes, and the host validates the registry at boot;
- `POST /api/atl/open` returns a panel UUID for the requested project and starts the per-project ATL control-plane daemon;
- `POST /api/atl/request {id, path:"/api/snapshot"}` returns the daemon's task snapshot through the panel gateway (status 200, parsable, task records present);
- an unknown panel id fails the probe;
- `web.negative.route-needs-bundle`: a bare profile without the bundle answers 404 on the ATL route, so the probe cannot pass without the plugin; a 500 or any non-expected status fails its assert.

Daemon cleanup stops the detached owner through its health-confirmed shutdown endpoint; failed legs keep their profile homes for post-mortem.

## Native Trust package (separate entry point)

`verification/dsh_trust_install_test.mjs` with ATL_DSH_HOST=0.3.0-rc.2 and the workspace `.local/dsh-0.3.0-rc.2` fixture and copied `.local/dsh-home` passed all 10 checks in 34s: real @depie99/dsh-atl-trust@0.10.1 build (probe=false, tarball SHA-256 682cd997e8c46d94704360633c0ee46241737e2782a2a786f5759b80db2cef33), npm install into the copied web profile, `--dump-config` composition row, boot on an ephemeral port, anonymous 401 vs cookie 200 on `/api/atl/trust/snapshot` with a healthy seeded snapshot (L2 self-attested), the settings card at 1280 and 480 widths with exactly the three shipped toggles, clean uninstall + reboot with the route gone (404), and the main test host's profile untouched. The web bundle admission above never exercises this package, and this run never exercises the web panel — the two identities are recorded separately on purpose.

## Drift prevention

`WEB_HOSTS` and `TUI_CANDIDATES` derive from `release/version.json` (`supportedHosts` / `supportedTuiHosts`), and the live-scenarios workflow installs the manifest union plus the explicit refusal and control fixtures (0.2.2-rc.5, 0.2.3-alpha.3, 0.2.3-alpha.1), collecting the actual install directories dynamically instead of positional host-N names. Deleting `0.3.0-rc.2` from the manifest fails the runner with exit 1 even without the live gate, and filtering its scenario out of the registration fails before any scenario executes — both demonstrated by mutation on the tree, then reverted. The rc.3 and 0.3.0-final refusal assertions stay in `hostsemver.build-metadata`; the TUI refusal rows stay while the web-only scope applies.

## Open verification

The repository documents github:depie99/atl-marketplace#path:deepseek as the public DSH source. Hosted CI on this head and a fresh marketplace install of the published artifact after release authorization remain outstanding (task 5 of the remediation plan — requires maintainer authorization).
