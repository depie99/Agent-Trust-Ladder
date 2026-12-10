# ATL native DSH trust surfaces - install, config, verification

Documented by P5 (builder-market) for atl-marketplace issues **#12** (host tasks/approvals),
**#13** (plugin-mode settings on `plugins.bundle.config`) and **#14** (registrations that target
host contracts): what a clean install needs, the exact commands, the profile layout, the five
config toggles, the conformance command and the pin notes behind it.

Everything below was run in this workspace on 2026-12-04; the executable proof is
`Agent-Trust-Ladder/verification/dsh_trust_install_test.mjs` (see
[Verification](#8-verification)).

---

## 1. Pins and the host this document is verified against

| Item | Pin | Where verified |
|---|---|---|
| DSH host | `@deepseek-ai/dsh` **0.2.3-alpha.3**, tag `dsh-v0.2.3-alpha.3`, commit `841f76d3c51966375ebed9b25512ebce4ac02079` | `.local/dsh-alpha3` (workspace-local install); every live check in the conformance test asserts `--version` = `0.2.3-alpha.3` before booting |
| ATL | `@depie99/atl` **0.2.0**, workspace repo at `b856f9b` | `Agent-Trust-Ladder/package.json` |

### Pin notes (from `REFERENCES-DIFF.md`)

- **D-01 - the session host is not the pin.** The live interactive session runs DSH
  **0.2.2-rc.5**. That host is never used as evidence. Every install/boot check in this document
  uses the workspace-local 0.2.3-alpha.3 install at `.local/dsh-alpha3` and asserts
  `dsh --version` before it proceeds. See `REFERENCES-DIFF.md` D-01.
- **D-02 - the dsh-TUI pin pair.** The dsh-TUI pin (`86b83c1d`) validates DSH 0.2.2-rc.5; at
  0.2.3-alpha.3 the TUI boots with a drift **notice**, not a hard failure. Web conformance runs at
  alpha.3; the TUI path records the notice explicitly. See `REFERENCES-DIFF.md` D-02.
- The npm cache at `~/.npm` is read-only in this environment. Every `npm` command below sets
  `npm_config_cache` to the workspace cache `.local/npm-cache`. `dsh plugin add` forwards to
  **pnpm**, whose store lock fails on the read-only filesystem (`ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK`),
  which is why the documented path installs with `npm` directly into the profile (see §4).

---

## 2. What ships

Two packages carry the native surfaces. The clean-install conformance test builds and installs the
second one (the installable web bundle); the first is the ATL repo package that carries the bundle
composition for the repo root.

| Artifact | Package / version | Entry points | Role |
|---|---|---|---|
| ATL repo package | `@depie99/atl` 0.2.0 | `dsh.bundle.patch: ./cordis.patch.yml` (inserts `atl-trust-host -> @depie99/atl/host` and `atl-trust-tui -> @depie99/atl/tui`), `exports["./host"]`, `exports["./tui"]`; `dsh-plugin.json` id `com.depie99.atl` (dsh-TUI manifest 0.15) | the ATL package itself; the bundle row composition a profile needs |
| Installable web bundle | `@depie99/atl-trust-dsh` 0.9.0 | `main: ./host.mjs`, `exports["./client"]: ./client.js`, `dsh.client.platform: web`, `dsh.bundle.patch: ./cordis.patch.yml` (inserts `atl-trust -> @depie99/atl-trust-dsh`) | the package the conformance test installs: host plugin + React client half |

**Ledger location (0.9.7).** The trust ledger lives in `.trust/manager/dsh/` (`state.json`,
`receipts.jsonl`, `receipt.json`, `state.lock`, `tmp/`). ATL Core owns
`.trust/manager/state.json` for its task state; the two documents have different schemas and
must not share a file. A pre-0.9.7 DSH ledger found at the old path is moved under `dsh/` once,
and only when it parses as a DSH state - a Core state is never touched.

The manifest id `com.depie99.atl` is the *declarative plugin id*; DSH bundle rows are keyed by the
**npm package name** (`@depie99/atl-trust-dsh`), which is also the `plugins.bundle.config` key the
client registers. A DSH profile resolves a bundle row's bare name through the package's
`exports`/`main`, which is why the built package copies the host plugin to `./host.mjs` and the
`dsh/lib` tree to `./lib/`.

---

## 3. Build the installable package

From your workspace root (the directory that contains `Agent-Trust-Ladder/`):

```sh
node Agent-Trust-Ladder/dsh/packaging/build-atl-trust-package.mjs \
  --out .local/atl-trust-dsh --force --tarball
```

- `--out <dir>` - staged package directory. It must be inside the workspace under `.local/` and its
  basename must start with `atl-trust`; anything else is refused.
- `--force` - replace an existing output directory.
- `--tarball` - also run `npm pack` and leave `.local/depie99-atl-trust-dsh-0.9.0.tgz`
  (npm's scoped-package filename).
- `--probe-host` - **never for installation.** Packages a temporary fixture host when
  `plugins/atl-trust-host.mjs` is missing, and marks the build `probe: true` in
  `<out>/atl-build.json`. The conformance test fails if it sees `probe: true`.

The command prints one JSON report (`out`, `tarball`, `probe`, `hostSource`, `clientBytes`,
`copiedLibs`, `files`). The package it writes contains:

```text
<out>/
  package.json          name @depie99/atl-trust-dsh, version 0.9.0,
                        main ./plugins/atl-trust-host.mjs, exports {"./client":"./client.js"},
                        dsh.bundle.patch ./cordis.patch.yml, dsh.client.platform web,
                        engines.dsh ">=0.2.3-alpha.3 <0.3.0"
  plugins/
    atl-trust-host.mjs  copy of plugins/atl-trust-host.mjs; its "../dsh/lib/*.mjs" imports
                        resolve unchanged because the lib tree keeps the repo layout
  dsh/lib/              ledger, lock, policy, engine, store, format, tokens
  dsh/web/              selectors.mjs, styles.mjs
  client.js             esbuild browser CJS in __ModuleLoader__ factory form (react external)
  cordis.patch.yml      - insert: [{ id: atl-trust, name: "@depie99/atl-trust-dsh" }]
  atl-build.json        build provenance (including probe:false)
```

---

## 4. Install into a web profile

Never install into `~/.dsh` or into the prepared main test host `.local/dsh-home`; use a copy, so
the shared test host keeps its known state:

```sh
# 1. fresh DSH_HOME for this install (copy of the prepared host, not a network bootstrap)
rm -rf .local/scratch/install-test
mkdir -p .local/scratch/install-test
cp -a .local/dsh-home .local/scratch/install-test/dsh-home
HOME_DIR=$PWD/.local/scratch/install-test/dsh-home
PROFILE=$HOME_DIR/profiles/web

# 2. install the real package tarball with npm (workspace cache; ~/.npm is read-only)
npm_config_cache=$PWD/.local/npm-cache npm install \
  --prefix "$PROFILE" --no-audit --no-fund --prefer-offline \
  .local/depie99-atl-trust-dsh-0.9.0.tgz

# 3. register the bundle in the profile (dsh plugin add would do this, but it forwards to pnpm)
node -e 'const fs=require("fs");const f=process.argv[1];const p=JSON.parse(fs.readFileSync(f,"utf8"));p.dsh=p.dsh||{};p.dsh.profile=p.dsh.profile||{};const b=p.dsh.profile.bundles||[];if(!b.includes("@depie99/atl-trust-dsh"))b.push("@depie99/atl-trust-dsh");p.dsh.profile.bundles=b;fs.writeFileSync(f,JSON.stringify(p,null,2)+"\n")' "$PROFILE/package.json"

# 4. prove composition without booting (host version first: it must be the pin)
DSH_HOME=$HOME_DIR node .local/dsh-alpha3/node_modules/@deepseek-ai/dsh/lib/bin.js --version
DSH_HOME=$HOME_DIR node .local/dsh-alpha3/node_modules/@deepseek-ai/dsh/lib/bin.js \
  --profile web --dump-config | grep -n '@depie99/atl-trust-dsh'

# 5. seed a healthy ATL workspace the host will boot in. Every ATL surface is
#    fail-quiet: the config card renders only from a healthy snapshot, and the
#    seed writes real ledger bytes through the product API (never fixture JSON).
SEED_ROOT=$PWD/.local/scratch/install-test/atl-workspace
ATL_SEED_ROOT=$SEED_ROOT node --input-type=module -e \
  "import('$PWD/Agent-Trust-Ladder/dsh/conformance/seed.mjs').then(async (m) => { const r = await m.seedScenario('fresh-5of5', { root: process.env.ATL_SEED_ROOT }); console.log('seeded', r.root); })"
```

`--dump-config` must list both the package name and the `atl-trust` host row. The ATL host plugin
is feature-detected: on a profile without the `tools`, `commands`, `jobs` or `connection`
services it registers nothing (fail quiet), so a wrong row can never break the boot.

---

## 5. Launch the host

```sh
cd "$SEED_ROOT"   # the host roots the ATL ledger at its working directory
DSH_HOME=$HOME_DIR node "$WORKSPACE/.local/dsh-alpha3/node_modules/@deepseek-ai/dsh/lib/bin.js" \
  web --no-open --port <free-port>   # 0.2.3-alpha.3 prints the bound URL and the token
```

Startup prints one line:

```text
dsh web: http://127.0.0.1:<port>/?token=<process-token>
```

Opening that URL with the token sets the signed process cookie (the **token fence**). The ATL routes
are host `ctx.connection.fetch` routes behind that same fence:

| Route | Method | Behaviour |
|---|---|---|
| `/api/atl/trust/snapshot?session=<id>` | GET | `200 application/json`, `cache-control: no-store`; the store projection `{healthy, version:1, rung, verdict, questions, gates, recheck, turnReceipt, receipt, config, ...}` |
| `/api/atl/trust/action` | POST | `{action:"recheck"\|"select-item"\|"toggle", ...}`; recheck starts a `ctx.jobs` job |
| `/api/atl/trust/receipt` | GET | receipt detail for an item |

Without the process cookie the route is refused by the host (401/403, or a redirect to the token
page) - never `200`. The conformance test asserts both sides of that fence.

The working directory matters: the host plugin resolves its ATL root from its config, else
`process.cwd()`, and the store is healthy only when `.trust/` bytes exist there. Booted in a
workspace without them the snapshot is still a valid `200` with `healthy: false`, and every ATL
surface (including the config card) hides by design. Seed the workspace first (section 4 step 5).

---

## 6. Profile layout after a clean install

```text
<DSH_HOME>/
  .anonymous-user-id
  dsh-auth/
  storages/workspace.json
  profiles/web/
    package.json          # "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base",
                          #   "@deepseek-ai/dsh-web-app", "@depie99/atl-trust-dsh"] } }
    package-lock.json
    cordis.yml            # profile root entry list (empty; patches compose it)
    cordis.patch.yml      # profile's own overlay
    node_modules/
      @depie99/atl-trust-dsh/   {package.json, plugins/atl-trust-host.mjs, dsh/lib/, dsh/web/,
                                 client.js, cordis.patch.yml}
      @deepseek-ai/dsh-base/  @deepseek-ai/dsh-web-app/  ...
```

Composition order: the profile's ordered bundles (each bundle's `dsh.bundle.patch`), then
`profiles/web/cordis.patch.yml`, then any `--patch` overlay.

---

## 7. The five toggles on `plugins.bundle.config`

The client half registers the keyed `plugins.bundle.config` slot with
`key = "@depie99/atl-trust-dsh"` and renders the ATL card only for `view === "page"`. The card
carries exactly five rows; the fourth is the stretch row and is tagged `stretch` in the UI:

| # | key | Label (rendered) | Description | Slot | Default |
|---|---|---|---|---|---|
| 1 | `verdict` | Verdict in chat | Verdict card after each finished turn | `conversation.chat.turnTail` | on |
| 2 | `gate` | ATL gate | Asks before calls above the earned rung; rechecks stale evidence first; renders the proposed change inside the host approval card | `tools/pre-execute · conversation.input.left · conversation.approval.detail` | on |
| 3 | `panel` | Session panel section | Trust section, indicator mark and row details | `conversation.session.panel.*` | on |
| 4 | `pins` | **Evidence pins and PR gate (stretch)** | Experimental forge slots; needs Change requests & worktrees | `forge.diff.line.annotation · card.actions` | off (stretch) |
| 5 | `tuiField` | TUI footer field | ATL field in the dsh-TUI footer | `tuiStatus.setField` | on |

The five keys are the host plugin's own `Config` keys (`gate, verdict, panel, pins, tuiField`), so a
toggle writes `{action: "toggle", id, enabled}` straight into the plugin Config; a write is refused
only when the host schema rejects the value.

### Other Config keys

| key | Meaning | Default |
|---|---|---|
| `root` | Workspace the ledger is anchored at; empty means the host working directory | `""` |
| `taskClass` | Which class ceiling applies when the path does not imply one | `feature_work` |
| `staleDays` | Evidence TTL | `7` |
| `ladderFile` | Ladder prose referenced by receipts | `references/ladder.md` |
| `verifyCommand` | Command a recheck runs in `root`; its exit status is the verdict | `""` |

**How config reaches the plugin (verified live on 0.2.3-alpha.4).** The host reads these keys from
the plugin's row config only, and a row's config is set with an **id-targeted override in the
profile's own `cordis.patch.yml`** — the toggle rows on the settings card are the other supported
writer (each toggle POSTs straight into the plugin Config). A `plugins.bundle.config` entry in the
profile `package.json` is **not** read by the host; a `root` or `verifyCommand` placed there
silently does nothing:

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

**Command gating.** The gate covers `action === "command"` as well as edits: a command needs L2
(`policy.COMMAND_REQUIRED_LEVEL`), read-only tools stay a passthrough, and a command classified
irreversible (`git reset --hard`, `rm -rf`, force-push, …) is held by the irreversibility cap at L1
no matter what evidence exists — a person approves it once in the card. The ask names the command;
before this gate, commands were classified and then ignored.

**Monotonic enforcement (#113).** Two pieces make the holds order-immune rather than
registration-lucky:

1. **The waterfall participant prepends** (`ctx.on("tools/pre-execute", handler, { prepend: true })`):
   an ATL hold is the first decision the waterfall sees, so no later-registered participant can
   stop the waterfall ahead of it. Verified against `dsh-experimental-auto-review` 0.1.6-alpha.1,
   which also prepends and is `next()`-transparent on its allow path — its allow cannot bypass an
   ATL hold, and its deny stops before ATL sees the call.
2. **The root guard** (`ctx.tools.guard`, feature-detected at apply and logged once when a host
   build does not expose it) is deny-only and runs after the waterfall and after approval, so it
   cannot be reordered away. It denies exactly two things and abstains otherwise:
   - `update_goal` / `team_task_update` with `action=complete` when the workspace has no fresh
     complete evidence — a grant can authorize the attempt, only evidence verifies it;
   - any tool whose required level sits above the item's **task-class ceiling** — ceiling
     violations are never asks, because evidence cannot cover a ceiling. Freshness and context
     caps stay with the waterfall, which can ask and recheck.

**Fail-quiet rendering.** The card renders `null` unless the snapshot is healthy (`snapshot.healthy === true`);
on an unseeded workspace the host still mounts the slot (the DOM shows the slot wrapper with
`data-plugin="@depie99/atl-trust-dsh"`) but it has zero children. That is the designed behaviour, not
a missing registration: the conformance test seeds a healthy workspace before it asserts the card.
The five keys and the DOM contract were confirmed live at 0.2.3-alpha.3 (see §8).

DOM contract asserted by the conformance test (no CSS/text scraping needed):
`[data-atl="plugin-card"]` (title "Agent Trust Ladder"), `[data-atl="settings-sheet"]`, and five
`[data-atl="settings-toggle"]` rows, each with `[data-atl="toggle-label"]` and a
`[data-atl="settings-toggle-control"][role="switch"]`; the fourth row's label contains
"Evidence pins and PR gate (stretch)" and carries `[data-atl="toggle-stretch"]` = `stretch`.

---

## 7a. Platform limits

The suite and the install guide assume a POSIX host: tests use POSIX paths and symlinks, and
`verifyCommand` runs through the platform shell. CI runs on Linux. Windows is not verified; treat
it as unsupported until a CI job proves install, recheck and the TUI layer there.

## 8. Verification

One command, no skips, fails loudly with the exact command + exit status:

```sh
node Agent-Trust-Ladder/verification/dsh_trust_install_test.mjs
```

It proves, against the real built package and the real alpha.3 host, on a copy of the prepared
`DSH_HOME` under `.local/scratch/install-test/`, with a free ephemeral port:

1. `node dsh/packaging/build-atl-trust-package.mjs --out ... --force --tarball` succeeds, the build
   is **not** a `--probe-host` fixture, the manifest main/client entries resolve inside the package,
   and the package carries the `atl-trust` bundle row.
2. `npm install` puts the tarball into `profiles/web`, and `dsh.profile.bundles` lists it.
3. `--version` is `0.2.3-alpha.3` (from `.local/dsh-alpha3`) and `--profile web --dump-config`
   lists the package and the `atl-trust` row.
4. A healthy ATL workspace is seeded with `dsh/conformance/seed.mjs` (`fresh-5of5`).
5. `web --no-open --port <ephemeral>` prints the token URL on the requested port.
6. `GET /api/atl/trust/snapshot` without the cookie is refused; with the cookie it answers
   `200 application/json` + `cache-control: no-store`, `version: 1`, `healthy: true`.
7. Playwright opens the host, dismisses the preview notice, opens Plugins, the bundle page, and
   asserts the ATL card with the five toggles including the stretch-labelled pins row.
8. `npm uninstall` + removing the bundle: `--dump-config` no longer lists it, the host reboots
   clean, and the ATL route is gone (404). The main test host `.local/dsh-home` is asserted
   byte-identical afterwards.

Two further behaviours keep the run deterministic:

- The copied profile is **normalized first**. `.local/dsh-home` is a shared test host, and a
  live-smoke run may already have installed the bundle into it; the copy is stripped of any
  `@depie99/atl-trust-dsh` package, lock entry and `dsh.profile.bundles` row before the clean install is
  measured, so the install is genuinely from a profile that does not carry ATL.
- The DOM step dismisses the host's first-run **Preview Notice** dialog, which otherwise intercepts
  pointer events on the sidebar.

Verified run (2026-12-05, host `0.2.3-alpha.3`, Node 24.16.0):

```text
PASS preconditions: builder, alpha.3 CLI, prepared DSH_HOME, Node v24.16.0
PASS build: real @depie99/atl-trust-dsh@0.9.6 from dsh/packaging (probe=false)
PASS npm install into profiles/web + dsh.profile.bundles += @depie99/atl-trust-dsh
PASS seed: healthy ATL ledger via dsh/conformance/seed.mjs (real ledger/engine APIs)
PASS host reports 0.2.3-alpha.3 and --dump-config lists the installed bundle
PASS boot: alpha.3 web on ephemeral port 32949 with the temp DSH_HOME
PASS GET /api/atl/trust/snapshot: token fence refused the anonymous call, answered JSON behind it
     (no-cookie 401, cookie 200, healthy=true, rung L3)
PASS plugins.bundle.config renders the ATL card with 5 toggles incl the stretch pins row
PASS npm uninstall + bundle removal: host reboots clean and the ATL route is gone (404)
PASS main test host (.local/dsh-home) profile package.json unchanged
PASS dsh trust clean-install conformance - 10 checks in 22s
```

On failure the script writes `.local/scratch/install-test/failure.log` (+ a Playwright screenshot /
page text when the DOM step fails) and exits non-zero.

---

## 9. Uninstall

```sh
npm_config_cache=$PWD/.local/npm-cache npm uninstall --prefix "$PROFILE" @depie99/atl-trust-dsh
# remove "@depie99/atl-trust-dsh" from $PROFILE/package.json dsh.profile.bundles
DSH_HOME=$HOME_DIR node .local/dsh-alpha3/node_modules/@deepseek-ai/dsh/lib/bin.js \
  --profile web --dump-config | grep -c '@depie99/atl-trust-dsh'   # must be 0
```

Removing the bundle unhooks both halves: the host plugin's routes and participant, and the client
half's slots. The host boots clean with no ATL surface (fail quiet is the design, not an error).

---

## 10. Marketplace metadata (`atl-marketplace/dsh-index.json`)

The DSH index is format 1. The marketplace generator
(`atl-marketplace/scripts/generate-indexes.mjs`) rebuilds it from the vendored package
directories plus git history, and `node scripts/generate-indexes.mjs --check` plus
`scripts/generate-indexes.test.mjs` pass on the committed state.

| Index entry | Package / version | Source | Why |
|---|---|---|---|
| `@depie99/atl-plugin` | 0.6.22-0.6.24 | marketplace repo, `deepseek/` | the existing legacy DSH plugin release; left untouched |
| `@depie99/atl-trust-dsh` | 0.9.6 | marketplace repo, `deepseek-trust/` | the native trust-surfaces bundle proved in §8 |

`deepseek-trust/` is the exact output of `dsh/packaging/build-atl-trust-package.mjs` for
0.9.6: `client.js`, `plugins/`, `dsh/`, `cordis.patch.yml`, `package.json`
(`engines.dsh >=0.2.3-alpha.3`) and `atl-build.json`. Vendoring is required because a
marketplace entry sources a package from a subdirectory of the marketplace repository: a git
source pointing at `Agent-Trust-Ladder` would resolve to the CLI package
(`@depie99/atl`), not the trust bundle. Regenerate with:

```sh
node Agent-Trust-Ladder/dsh/packaging/build-atl-trust-package.mjs \
  --out .local/atl-trust-marketplace --force
rm -rf atl-marketplace/deepseek-trust
cp -R .local/atl-trust-marketplace atl-marketplace/deepseek-trust
node atl-marketplace/scripts/generate-indexes.mjs
```

`@depie99/atl` 0.2.0 is intentionally not indexed: its `dsh.bundle.patch` needs the
alpha.3 host, and the marketplace publishes one vendored package per release. The native
bundle is the installable DSH artifact, so it is the only new entry.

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
