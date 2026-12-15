# Issue 165 DSH 0.3.0-rc.2 web acceptance

Tested on Windows with Node 24.22.3 and the registry DSH 0.3.0-rc.2 runtime. Baseline revision 0e8a60f.

- A fresh rc.2 profile rejected the baseline web archive with exit code 1 and reported the exact range ending at rc.1. DSH restored the profile dependencies. Baseline SHA-256 4d716a6301c019cf17d021cfadfe603cb234c0b8b9b17a848b0ab1dc34e7f014.
- With DSH_HOST_VERSION=0.3.0-rc.2 and DSH_HOST_DIR pointing to the installed runtime, the Auto review and monotonic guard suites passed all eight checks. The combined run with host-range and client packaging tests passed all 30 checks. The DSH contract check returned exit code 0.
- With ATL_PLUGIN_DSH_E2E=1, the live install runner passed all 15 scenarios on real hosts. The rc.2 web bundle installed, composed and served HTTP without a compatibility skip. The host semver assertions reject unlisted rc.3 and 0.3.0 final. Candidate web SHA-256 4c51912e2944361300f124e9f78bcf656b4e6ac0b855766634df02c556cec9d7.
- The root TUI bundle's exact range still ends at rc.1. A real rc.2 install of the root archive returned exit code 1 with an incompatibility diagnostic. Root SHA-256 af19b28d2dbcb5c40ffe2a196ebefd967e070fc759e557c589dd1afc62b070c9.

The live runner now packs each old-window control into a separate directory. npm uses the same filename for both manifests. Separate directories ensure the consumer receives the archived bytes recorded in the corresponding hash.

## Open verification

The stock cua-mcp profile dump shows that it composes a standalone MCP server without ATL. A direct classifier probe returned other for cua_run_code and its external MCP name. ATL enforcement and Auto review for a state-changing Computer Use dispatch remain unverified. Any requirement to govern that dispatch needs an agreed policy and a fixture with ATL on the actual tool path.

The repository documents github:depie99/atl-marketplace#path:deepseek as the public DSH source. Hosted CI and a fresh install from that source after an authorized publication are outstanding.
