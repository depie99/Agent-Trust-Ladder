# ATL Trust for DSH

ATL Trust records project evidence and uses it to assess earned autonomy for a task class. This package provides the DSH web adapter. It implements L0–L5 of ATL’s canonical L0–L7 ladder.

## Install the local tarball

Use a DSH host inside the package's `engines.dsh` range - the exact list of tested hosts in
Agent-Trust-Ladder's `release/version.json` (`hosts`), currently `0.2.3-alpha.4`, `0.3.0-alpha.1`
and `0.3.0-rc.1` - and Node `^24.22.3 || >=26.13.1`. A host outside the range refuses the bundle at
composition (`dsh: skipping profile bundle ...`). From a shell with the chosen `dsh` and `npm` on
`PATH`, set `DSH_HOME` to the home you intend to use. The example uses a dedicated home and assumes the tarball is in the current directory.

```powershell
$env:DSH_HOME = 'D:\AgentData\Runtimes\dsh-atl-trust-profile'
$env:TEMP = 'D:\AgentData\Temp'
$env:TMP = $env:TEMP
$env:npm_config_cache = 'D:\AgentData\Caches\npm'
$profileDir = Join-Path $env:DSH_HOME 'profiles\web'

dsh --version
dsh --profile web --dump-config | Out-Null
npm install --prefix $profileDir --no-audit --no-fund (Resolve-Path '.\depie99-dsh-atl-trust-0.10.0.tgz')
```

In `profiles/web/package.json`, add `"@depie99/dsh-atl-trust"` to the existing `dsh.profile.bundles` array. Preserve the stock bundle entries. Run `dsh --profile web --dump-config` and check for the `atl-trust` row.

## Select the evidence workspace

ATL uses the active DSH workspace. To pin a workspace or configure its verifier, add an entry to `profiles/web/cordis.patch.yml` under `DSH_HOME`. Append to the existing YAML list if the file already exists.

```yaml
- id: atl-trust
  config:
    root: D:/workspaces/my-project
    verifyCommand: node --test
```

Use the project’s actual verifier. Without a passing verifier that covers the current evidence, self-attested evidence is capped at L2. Use `/trust` to inspect the rung and `/gates` to see open holds.

## Verify before completing a goal or team task

Use `goal:<goal_id>:<revision>` or `team-task:<task_id>:<expected_revision>` as the trust item ID. Record the five answers on the current tree, then run `/verify <item>` in the session that will request completion. After changing the tree, record updated evidence and run the verifier again. An approval from DSH does not replace the verification receipt.

## Launch and authenticate

```powershell
dsh web --host 127.0.0.1 --port 3082 --no-open
```

`dsh --profile web` selects the same profile. If using a portable Node install, pass the installed `@deepseek-ai/dsh/lib/bin.js` to `node.exe`, followed by the same arguments.

DSH prints `dsh web: http://127.0.0.1:3082/?token=<launch-token>`. Open the printed URL once. DSH generates the token in memory for that process and accepts no supplied launch token. `GET /?token=…` sets a signed cookie and returns `303 Location: ./`.

A restart invalidates the old launch URL. The same browser can keep using its signed cookie while it is valid and DSH retains its signing credentials. The default cookie lifetime is 30 days. A new browser profile, private window, or cleared cookie needs the current launch URL.

API clients can exchange the current token with `GET /connect?token=…&interactions=none`. A script launching DSH can capture the `dsh web:` line from stdout. Treat that line as a credential.

## Remove the plugin

Remove the package from the profile’s `dsh.profile.bundles` array and remove any `atl-trust` config override. Run `npm uninstall --prefix $profileDir @depie99/dsh-atl-trust`, then restart DSH. The workspace evidence remains in `.trust/manager/dsh/`.
