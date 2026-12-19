# ATL native DSH trust surfaces - install, config, verification

Documented by P5 (builder-market) for atl-marketplace issues **#12** (host tasks/approvals),
**#13** (plugin-mode settings on `plugins.bundle.config`) and **#14** (registrations that target
host contracts): what a clean install needs, the exact commands, the profile layout, the three
config toggles, the conformance command and the pin notes behind it.

This guide installs a local tarball. It does not assume the package is published on npm
or available in Discover. See the [release evidence](../release-evidence/0.10.1.md) and
the executable [clean-install check](#8-verification).

---

When the DSH trust plugin has no configured `root`, session-scoped checks,
commands, tools, and web requests use the workspace that owns the session.
If ownership is unavailable and DSH supplies a working directory, ATL uses the
deepest registered workspace containing that directory after canonicalizing the
paths. Operations without a session retain the registry's default workspace
selection. The tool guard still requires the working directory to be inside
the resolved workspace.

## 1. Pins and the hosts this document is verified against

| Item | Pin | Where verified |
|---|---|---|
| DSH hosts (tested) | `@deepseek-ai/dsh` **0.2.3-alpha.4, 0.3.0-alpha.1, 0.3.0-rc.1** | `release/version.json` "hosts"; per-host install under `.local/dsh-<version>` |
| Node | `^24.22.3 \|\| >=26.13.1` | Release manifest and built package engine |
| Trust plugin | `@depie99/dsh-atl-trust` **0.10.1** | Local tarball built from this checkout |

The shipped `engines.dsh` is the exact alternation of the tested hosts - it admits only hosts with
recorded evidence (tool-policy suites plus the live clean install), never a window: the host
evaluates ranges with `semver.satisfies(..., { includePrerelease: true })`, so a ceiling like
`<0.3.0` would admit untested prereleases (issue #149). `host` stays the primary release pin
(0.2.3-alpha.4). The runner reads the host and plugin versions from
[`release/version.json`](../release/version.json) and checks the actual CLI version before
building; `ATL_DSH_HOST=<version>` points the clean-install check at any installed host. It does
not use the interactive DSH host or verify TUI compatibility. The npm commands below use a
workspace-local cache and install directly into a disposable profile, without changing the user's
default DSH profile.

---

## 2. What ships

The trust-only tarball contains the host plugin and its web client. It does not install
or require the Control Plane (`@depie99/atl-plugin`); the root checkout package
(`@depie99/atl`) is not the tarball tested here.

**Ledger location (0.9.7).** The trust ledger lives in `.trust/manager/dsh/` (`state.json`,
`receipts.jsonl`, `receipt.json`, `state.lock`, `tmp/`). ATL Core owns
`.trust/manager/state.json` for its task state; the two documents have different schemas and
must not share a file. A pre-0.9.7 DSH ledger found at the old path is moved under `dsh/` once,
and only when it parses as a DSH state - a Core state is never touched.

The DSH bundle row ID is `atl-trust`. Its package name, `@depie99/dsh-atl-trust`,
is also the key for the `plugins.bundle.config` slot. The package resolves its host
entry under `plugins/` and keeps the relative `dsh/lib/` imports intact.

---

## 3. Build the installable package

From your workspace root (the directory that contains `Agent-Trust-Ladder/`):

Install the repo's build/test dependencies, then prepare the pinned host and its stock web
profile. Use a fresh workspace if `.local/dsh-home` already contains a customized profile:

```sh
WORKSPACE=$PWD
HOST_VERSION=0.2.3-alpha.4   # or any other tested host from release/version.json
export npm_config_cache="$WORKSPACE/.local/npm-cache"
(cd Agent-Trust-Ladder && npm ci)
npm install --prefix "$WORKSPACE/.local/dsh-$HOST_VERSION" --no-audit --no-fund \
  @deepseek-ai/dsh@$HOST_VERSION
DSH_CLI="$WORKSPACE/.local/dsh-$HOST_VERSION/node_modules/@deepseek-ai/dsh/lib/bin.js"
DSH_HOME="$WORKSPACE/.local/dsh-home" node "$DSH_CLI" --profile web --dump-config
```

Build the real package:

```sh
node Agent-Trust-Ladder/dsh/packaging/build-atl-trust-package.mjs \
  --out .local/atl-trust-dsh --force --tarball
```

- `--out <dir>` - staged package directory. It must be inside the workspace under `.local/` and its
  basename must start with `atl-trust`; anything else is refused.
- `--force` - replace an existing output directory.
- `--tarball` - also run `npm pack` and leave `.local/depie99-dsh-atl-trust-0.10.1.tgz`
  (npm's scoped-package filename).
- `--probe-host` - **never for installation.** Packages a temporary fixture host when
  `plugins/atl-trust-host.mjs` is missing, and marks the build `probe: true` in
  `<out>/atl-build.json`. The conformance test fails if it sees `probe: true`.

The command prints one JSON report (`out`, `tarball`, `probe`, `hostSource`, `clientBytes`,
`copiedLibs`, `files`). The package it writes contains:

```text
<out>/
  package.json          name @depie99/dsh-atl-trust, version 0.10.1,
                        main ./plugins/atl-trust-host.mjs, exports {"./client":"./client.js"},
                        dsh.bundle.patch ./cordis.patch.yml, dsh.client.platform web,
                        engines.dsh the exact alternation of release/version.json hosts
                        (currently "0.2.3-alpha.4 || 0.3.0-alpha.1 || 0.3.0-rc.1")
  plugins/
    atl-trust-host.mjs  copy of plugins/atl-trust-host.mjs; its "../dsh/lib/*.mjs" imports
                        resolve unchanged because the lib tree keeps the repo layout
  dsh/lib/              ledger, lock, policy, engine, store, format, tokens
  dsh/web/              selectors.mjs, styles.mjs
  client.js             esbuild browser CJS in __ModuleLoader__ factory form (react external)
  cordis.patch.yml      - insert: [{ id: atl-trust, name: "@depie99/dsh-atl-trust" }]
  README.md             setup, workspace configuration and browser authentication
  atl-build.json        build provenance (including probe:false)
```

---

## 4. Install into a web profile

Never install into `~/.dsh` or into the prepared main test host `.local/dsh-home`; use a copy, so
the shared test host keeps its known state:

```sh
WORKSPACE=$PWD
# 1. Fresh DSH_HOME for this install (copy of the prepared host).
mkdir -p "$WORKSPACE/.local/scratch"
RUN_DIR=$(mktemp -d "$WORKSPACE/.local/scratch/trust-install.XXXXXX")
cp -a .local/dsh-home "$RUN_DIR/dsh-home"
HOME_DIR=$RUN_DIR/dsh-home
PROFILE=$HOME_DIR/profiles/web

# 2. install the real package tarball with npm (workspace cache; ~/.npm is read-only)
npm_config_cache=$PWD/.local/npm-cache npm install \
  --prefix "$PROFILE" --no-audit --no-fund --prefer-offline \
  "$WORKSPACE/.local/depie99-dsh-atl-trust-0.10.1.tgz"

# 3. register the bundle in the profile (dsh plugin add would do this, but it forwards to pnpm)
node -e 'const fs=require("fs");const f=process.argv[1];const p=JSON.parse(fs.readFileSync(f,"utf8"));p.dsh=p.dsh||{};p.dsh.profile=p.dsh.profile||{};const b=p.dsh.profile.bundles||[];if(!b.includes("@depie99/dsh-atl-trust"))b.push("@depie99/dsh-atl-trust");p.dsh.profile.bundles=b;fs.writeFileSync(f,JSON.stringify(p,null,2)+"\n")' "$PROFILE/package.json"

# 4. prove composition without booting (host version first: it must be a tested host)
DSH_HOME="$HOME_DIR" node .local/dsh-$HOST_VERSION/node_modules/@deepseek-ai/dsh/lib/bin.js --version
DSH_HOME="$HOME_DIR" node .local/dsh-$HOST_VERSION/node_modules/@deepseek-ai/dsh/lib/bin.js \
  --profile web --dump-config | grep -n '@depie99/dsh-atl-trust'

# 5. seed a healthy ATL workspace the host will boot in. Every ATL surface is
#    fail-quiet: the config card renders only from a healthy snapshot, and the
#    seed writes real ledger bytes through the product API (never fixture JSON).
SEED_ROOT=$RUN_DIR/atl-workspace
ATL_SEED_ROOT=$SEED_ROOT node --input-type=module -e \
  "import('$PWD/Agent-Trust-Ladder/dsh/conformance/seed.mjs').then(async (m) => { const r = await m.seedScenario('fresh-5of5', { root: process.env.ATL_SEED_ROOT }); console.log('seeded', r.root); })"
```

`--dump-config` must list both the package name and the `atl-trust` host row. The ATL host plugin
is feature-detected: on a profile without the `tools`, `commands`, `jobs` or `connection`
services it registers nothing (fail quiet), so a wrong row can never break the boot.

---

## 5. Launch the host

```sh
TRUST_PATCH=$RUN_DIR/trust-root.yml
node -e 'process.stdout.write("- id: atl-trust\n  config:\n    root: " + JSON.stringify(process.argv[1]) + "\n")' \
  "$SEED_ROOT" > "$TRUST_PATCH"
DSH_HOME="$HOME_DIR" node "$DSH_CLI" --profile web --patch "$TRUST_PATCH" \
  --no-open --port 4317  # use another free local port if needed
```

Startup prints one line:

```text
dsh web: http://127.0.0.1:<port>/?token=<process-token>
```

Open the printed URL once. DSH exchanges the process token for a signed browser cookie
and responds with a 303 redirect to the clean URL. A restart prints a new token. An
existing browser cookie can survive the restart while it remains valid and the DSH home
retains its signing credentials. New browser profiles use the current printed link.

The ATL routes use the same host authentication fence:

| Route | Method | Behaviour |
|---|---|---|
| `/api/atl/trust/snapshot?session=<id>` | GET | `200 application/json`, `cache-control: no-store`; the store projection `{healthy, version:1, rung, verdict, questions, gates, recheck, turnReceipt, receipt, config, ...}` |
| `/api/atl/trust/action` | POST | `{action:"recheck"\|"select-item"\|"toggle", ...}`; recheck starts a `ctx.jobs` job |
| `/api/atl/trust/receipt` | GET | receipt detail for an item |

Without the process cookie the route is refused by the host (401/403, or a redirect to the token
page) - never `200`. The conformance test asserts both sides of that fence.

The patch anchors the plugin to the seeded workspace. Without an explicit `root`
the plugin uses the host workspace registry, not the current directory. Without a
healthy snapshot, the Trust surfaces hide by design.

---

## 6. Profile layout after a clean install

```text
<DSH_HOME>/
  .anonymous-user-id
  dsh-auth/
  storages/workspace.json
  profiles/web/
    package.json          # "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base",
                          #   "@deepseek-ai/dsh-web-app", "@depie99/dsh-atl-trust"] } }
    package-lock.json
    cordis.yml            # profile root entry list (empty; patches compose it)
    cordis.patch.yml      # profile's own overlay
    node_modules/
      @depie99/dsh-atl-trust/   {package.json, plugins/atl-trust-host.mjs, dsh/lib/, dsh/web/,
                                 client.js, cordis.patch.yml}
      @deepseek-ai/dsh-base/  @deepseek-ai/dsh-web-app/  ...
```

Composition order: the profile's ordered bundles (each bundle's `dsh.bundle.patch`), then
`profiles/web/cordis.patch.yml`, then any `--patch` overlay.

---

## 7. The three toggles on `plugins.bundle.config`

The client half registers the keyed `plugins.bundle.config` slot with
`key = "@depie99/dsh-atl-trust"` and renders the ATL card only for `view === "page"`. The card
carries three rows:

| # | key | Label (rendered) | Description | Slot | Default |
|---|---|---|---|---|---|
| 1 | `verdict` | Verdict in chat | Verdict card after each finished turn | `conversation.chat.turnTail` | on |
| 2 | `gate` | Gate indicators | Shows the gate indicators and approval detail on host surfaces that support them | `conversation.input.left · conversation.approval.detail` | on |
| 3 | `panel` | Session panel section | Trust section and row details | `conversation.session.panel.*` | on |

The settings switches post a toggle action to the host. The host appends the change to the
ledger and projects the resolved value back to the card. Saved pins and TUI footer toggle events are ignored.

### Other Config keys

| key | Meaning | Default |
|---|---|---|
| `root` | Workspace the ledger is anchored at; empty uses the host workspace registry | `""` |
| `taskClass` | Which class ceiling applies when the path does not imply one | `feature_work` |
| `staleDays` | Evidence TTL | `7` |
| `ladderFile` | Ladder prose referenced by receipts | `references/ladder.md` |
| `verifyCommand` | Command a recheck runs in `root`; its exit status is the verdict | `""` |

**How config reaches the plugin (verified live on 0.2.3-alpha.4).** Set the plugin's host
configuration with an id-targeted override in the profile's own `cordis.patch.yml`.
The settings switches store display preferences in the ledger. Setting `gate: false`
on the plugin row disables the ATL listener, final guard, and delegated tool mask.
The host ignores `plugins.bundle.config` entries in the profile's `package.json`.

```yaml
# <DSH_HOME>/profiles/web/cordis.patch.yml
- id: atl-trust
  config:
    root: "D:/workspaces/my-project"
    verifyCommand: "node --test"
```

`dsh --profile web --dump-config` must show the row as `patched by …cordis.patch.yml` with the
values under `config:` — that is the proof the plugin will actually receive them.

**Verification semantics.** A recheck with `verifyCommand` set runs that command. Stale answers are
re-bound to the current tree only after it exits 0, and all five answers must still be present and
fresh. With no command the recheck is evidence-only: it never re-records a stale answer and stale
evidence blocks promotion. Evidence-only and self-recorded answers are **self-attested**: they pass
the freshness check but cap the rung at L2 (`policy.SELF_ATTESTED_CAP`) — enough for commands,
never for the edit rung. The projection stamps such verdicts `verified: false`; a recheck is
verifier-backed (and can earn L3) only when a real verifier passed and its receipt still covers
every fresh answer — answers re-recorded after that recheck fall back to self-attested. This is the
default fail-closed posture; set `verifyCommand` (for example `node --test`) so a re-sit actually
runs the project checks.

**Hard limits on alpha.4.** DSH runs the ATL guard before dispatch, after the permission
waterfall and any one-time approval. It denies recognized actions that exceed a task-class
ceiling, irreversible actions classified by ATL, and edits outside the local workspace or
under `.trust/`. The guard checks every source and destination named by the shipped
multi-file patch format. Delegated sessions cap at L2. They lose inherited edit tool
bindings when created, and the final guard also checks callable actions.

**Completion evidence.** For `update_goal` and `team_task_update` with `action: complete`,
record evidence as `goal:<goal_id>:<revision>` or `team-task:<task_id>:<expected_revision>`.
Record the answers on the current Git tree and run the configured verifier in the session
that will request completion. Verification must cover the same evidence, command, and
tree at dispatch. Missing, stale, or unreadable evidence holds completion. A host approval
does not satisfy the evidence check. Other actions on these tools retain their host policy.

**Fail-quiet rendering.** The card renders `null` unless the snapshot is healthy (`snapshot.healthy === true`);
on an unseeded workspace the host still mounts the slot (the DOM shows the slot wrapper with
`data-plugin="@depie99/dsh-atl-trust"`) but it has zero children. That is the designed behaviour, not
a missing registration: the conformance test seeds a healthy workspace before it asserts the card.
The runner checks the three keys and the DOM contract (see §8).

DOM contract asserted by the conformance test (no CSS/text scraping needed):
`[data-atl="plugin-card"]` (title "Agent Trust Ladder"), `[data-atl="settings-sheet"]`, and three
`[data-atl="settings-toggle"]` rows, each with `[data-atl="toggle-label"]` and a
`[data-atl="settings-toggle-control"][role="switch"]`.

---

## 7a. Platform limits

The suite and the install guide assume a POSIX host: tests use POSIX paths and symlinks, and
`verifyCommand` runs through the platform shell. CI runs on Linux. Windows is not verified; treat
it as unsupported until a CI job proves install, recheck and the TUI layer there.

## 8. Verification

Use the stock web profile prepared above and install Playwright Chromium
(`cd Agent-Trust-Ladder && npx playwright install chromium`). To use an existing compatible
binary, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its absolute path. From the workspace root:

```sh
node Agent-Trust-Ladder/verification/dsh_trust_install_test.mjs
```

It proves, against the real built package and the requested host (ATL_DSH_HOST, default the
release pin), on a copy of the prepared `DSH_HOME` under `.local/scratch/install-test/`, with a
free ephemeral port:

1. `node dsh/packaging/build-atl-trust-package.mjs --out ... --force --tarball` succeeds, the build
   is **not** a `--probe-host` fixture, the manifest main/client entries resolve inside the package,
   and the package carries the `atl-trust` bundle row.
2. `npm install` puts the tarball into `profiles/web`, and `dsh.profile.bundles` lists it.
3. `--version` is the requested host (from `.local/dsh-<version>`) and `--profile web --dump-config`
   lists the package and the `atl-trust` row.
4. A healthy ATL workspace is seeded with `dsh/conformance/seed.mjs` (`fresh-5of5`).
5. The web host boots on the requested ephemeral port with the seeded root in a temporary patch.
6. `GET /api/atl/trust/snapshot` without the cookie is refused; with the cookie it answers
   `200 application/json` + `cache-control: no-store`, `version: 1`, `healthy: true`.
7. Playwright dismisses the preview and optional sign-in prompts without credentials, opens the
   installed bundle in Plugins, and checks the ATL card and all three toggles.
8. `npm uninstall` + removing the bundle: `--dump-config` no longer lists it, the host reboots
   clean, and the ATL route is gone (404). The main test host `.local/dsh-home` is asserted
   byte-identical afterwards.

Two further behaviours keep the run deterministic:

- The copied profile is **normalized first**. `.local/dsh-home` is a shared test host, and a
  live-smoke run may already have installed the bundle into it; the copy is stripped of any
  `@depie99/dsh-atl-trust` package, lock entry and `dsh.profile.bundles` row before the clean install is
  measured, so the install is genuinely from a profile that does not carry ATL.
- The DOM step dismisses the host's first-run **Preview Notice** and **Get started** overlays,
  which otherwise intercept pointer events on the sidebar.

For live release evidence per host, see [0.10.1](../release-evidence/0.10.1.md).
The alpha.3 conformance log from the previous bundle is historical and does not
verify this tarball.

On failure the script writes `.local/scratch/install-test/failure.log` (+ a Playwright screenshot /
page text when the DOM step fails) and exits non-zero.

---

## 9. Uninstall

```sh
npm_config_cache=$PWD/.local/npm-cache npm uninstall --prefix "$PROFILE" @depie99/dsh-atl-trust
# remove "@depie99/dsh-atl-trust" from $PROFILE/package.json dsh.profile.bundles
DSH_HOME="$HOME_DIR" node .local/dsh-$HOST_VERSION/node_modules/@deepseek-ai/dsh/lib/bin.js \
  --profile web --dump-config | grep -c '@depie99/dsh-atl-trust'   # must be 0
```

Removing the bundle unhooks both halves: the host plugin's routes and participant, and the client
half's slots. The host boots clean with no ATL surface (fail quiet is the design, not an error).

---

## 10. Marketplace metadata (`atl-marketplace/dsh-index.json`)

Local tarball installation is separate from distribution. A successful local run
does not verify a registry release or a Discover listing. Marketplace distribution
is tracked in [atl-marketplace #6](https://github.com/depie99/atl-marketplace/issues/6);
verify the generated index and its referenced artifact independently before documenting
a Discover install. The root `@depie99/atl` package is not the Trust plugin.

---

## 11. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `dsh plugin add` fails with `ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK` / read-only store | `dsh plugin` forwards to pnpm; this workspace has a read-only `~/.npm`. Install with `npm` into the profile (§4). |
| `npm install` tries to write `~/.npm` | Set `npm_config_cache=$PWD/.local/npm-cache`. |
| `--dump-config` shows no `atl-trust` row | The bundle is not in `dsh.profile.bundles`, or the package's `cordis.patch.yml` was not packaged. Rebuild and re-install. |
| Boot logs `ctx.connection.fetch.register is missing` | The profile has no web app bundle/row for the host plugin; this is logged once and the host keeps booting (fail quiet). |
| Config card missing / toggles absent | The client half ships only when the bundle's bare-name Loader row is enabled and the package exports `./client`; check `--dump-config` and the browser console. |
| Port already in use | The test allocates a free ephemeral port per run; for a manual boot pass any free port with `--port <n>`. |
| ATL surfaces never appear | By design ATL fails quiet: with no `/api/atl/trust/snapshot`, a missing ledger or a stale evidence store, every ATL surface hides and the host approval behaviour is unchanged. |
