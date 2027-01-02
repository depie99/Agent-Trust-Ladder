# Spec — issue #174: classify shell commands by Command Effect

From: depie99/atl-marketplace#46 · Status: approved (owner, 2027-01-02, via map #38 tickets #41–#44)

## Behavior

1. `policy.classify` resolves a **Command Effect** for command tools (`bash`, `pwsh`) before anything else:
   - `read-only` — the command provably inspects; required level becomes 0 and no task class is derived from command text.
   - `mutating` — required level stays `COMMAND_REQUIRED_LEVEL` (L2), task class derives from raw command text exactly as today, destructive-regex irreversibility applies as today.
   - Non-command tools, and command tools whose payload is not a plain `args.command` string (`run_code`, `cua_run_code`, `terminal_send`), never resolve read-only.
2. Recognition (all steps fail-closed to `mutating`):
   - 2a. Tokenize quote-aware; `;`, `&&`, `||`, `|`, newline split segments. Any token containing a redirection (`<`/`>`), `$(...)`, backtick, or process substitution vetoes read-only for the whole command.
   - 2b. Peel up to 3 wrappers: `sudo`, `nohup`, `timeout <n>`, `command`, `env` without options. `xargs`, `find -exec`, `sh -c`, `eval`, and leading `VAR=value` assignments veto read-only.
   - 2c. First token (case-folded, Unicode-folded) must be a bare program name in the read-only set — path-qualified names (`/bin/ls`) do not match. Bash set: `ls, cat, head, tail, wc, stat, du, df, file, tree, pwd, which, grep, rg, find`; plus `git` restricted to read-only subcommands (`status, log, diff, show, branch, remote, tag, rev-parse, blame, shortlog, describe, ls-files`) with veto options (`-c`, `--ext-diff`, `--exec…`); plus `find` with veto flags (`-delete, -exec, -execdir, -ok, -okdir, -fprint*`). PowerShell set: `Get-ChildItem, Get-Content, Get-Item, Get-Command, Select-String, Test-Path, Measure-Object, Compare-Object` and aliases `ls, dir, gci, cat, type, gc, sls`, matched case-insensitively.
   - 2d. Every segment must resolve read-only; commands over 10,000 characters, empty or non-string payloads resolve mutating.
3. The guard passes a read-only command before any agent/workspace/ceiling check (`requiredLevel === 0` early return, unchanged code path). The engine skips the gate for `requiredLevel === 0` commands (early return, no snapshot work).
4. Refusal copy: every ceiling refusal backed by a real comparison names the binding class, its ceiling, and the required level via one shared formatter (`ceilingRefusalMessage`); an unsupported declared class keeps its own honest reason. (Ported upstream from depie99/atl-marketplace#37 per decision #41.)
5. Audit vetoes (2c/2b) deny read-only status only; they add no new refusal categories (decision #43; follow-ups: marketplace #47, #48).

## Rules (normative)

- Mutating commands keep every existing allow/deny decision byte-for-byte; the only behavioral change is read-only admission (decision #43 asymmetric rule).
- Read-only commands bypass declared ceilings in every workspace, including `production_ops` (parity with read-only tools).
- The filesystem-confinement boundary for read-only commands stays with the host sandbox, stated in `docs/dsh-trust-security.md`.
- A test of refusal copy alone never proves classification: every row asserts `classify()` output and the observable decision (#44).

## Acceptance examples

| Given | When | Then |
|---|---|---|
| `feature_work` workspace | `bash ls -d ~/harness/deploy/a2a*` | allowed; effect read-only, level 0 |
| `feature_work` workspace | `bash ls -d ~/harness/dep*/a2a*` | allowed (globs are arguments) |
| `docs_and_examples` workspace | `bash deploy.sh --plan` | refused: "ATL's production_ops ceiling L1 does not delegate this action. This action requires L2." |
| `production_ops` workspace | `bash npm test` | refused: "ATL's production_ops ceiling L1 does not delegate this action. This action requires L2." |
| `production_ops` workspace | `bash ls src` | allowed |
| any workspace | `bash grep -n "git reset --hard" README.md` | allowed; not irreversible |
| any workspace | `bash rm -rf build` | refused: "ATL does not delegate this irreversible action." |
| any workspace | `bash ls; rm x` / `echo $(rm x)` / `ls > out.txt` | mutating → L2 gate |
| any workspace | `bash kubectl get pods -n production` | mutating → L2 gate (text-derived class, unchanged) |
| any workspace | `pwsh Get-ChildItem` / `pwsh Remove-Item x` | read-only / mutating |
| `fixture_unknown` declared class | `bash node script.js` | refused: "ATL does not support the workspace's declared task class fixture_unknown." |

## Out of scope

`dep*/`-style evasion hardening for mutating commands; `terminal_send` `args.text` (#47); veto-based irreversible refusals (#48); text-derived class quirks for mutating commands (space-preceded keywords).

## OPEN / ASSUMPTION

None — decisions #41–#44 closed every raised question.

---

## Evidence matrix (executed 2027-01-02, branch fix/174-command-effect)

Pre-fix red control (locally proven, ATL `d13f76d`):
- In-process guard + classify probe: the reported `ls` classifies `production_ops`, requires L2, is refused `ATL_TOOL_CEILING`; the `dep*/` variant is allowed; `kubectl get pods -n production` and `ls migrations/` are allowed (keyword-position nuance); `grep -n "git reset --hard" README.md` is refused as irreversible.
- Ledger: `D:\AgentData\Evidence\issue-174-baseline\baseline.json` (sha256 of both source files recorded) + `README.md` row table.

Post-fix on this branch (content hash `a1e30ca63ee0` over `d13f76d`):

| Suite | Scope | Result |
|---|---|---|
| `dsh/test/command_effect_test.mjs` | classify + guard rows, dual assertions, discriminator TC-CE-018 | 18/18 |
| `dsh/test/refusal_message_test.mjs` | #37 refusal-copy suite, ported upstream | 7/7 |
| `dsh/test/engine_test.mjs` | adds: a read-only command skips the gate and starts no recheck | 23/23 |
| `dsh/test/policy_boundary_test.mjs` | regression | 1/1 |
| `dsh/test/host_commands_test.mjs` | regression | 1/1 |
| `dsh/test/host_plugin_test.mjs` | regression | 21/21 |
| `dsh/test/monotonic_guard_test.mjs` | **real DSH host 0.2.3-alpha.4**, adds the seven-row host matrix | 10/10 |
| `dsh/test/auto_review_order_test.mjs` | real host regression | 2/2 |
| `verification/dsh_atl_trust_contract_test.mjs` | contract | OK |
| `verification/plugin_command_effect_live_test.mjs` | seven-row live receipt (`ATL_COMMAND_EFFECT_E2E=1`) | 7/7 → `D:\AgentData\Evidence\issue-174-baseline\issue-174-command-effect-live.json` |

Evidence levels: offline suites are **locally proven**; the host-backed suites are **runtime-proven on 0.2.3-alpha.4** (`DSH_HOST_VERSION` evidence run); marketplace bundle delivery, install and the update offer are **still unknown** until the marketplace sync PR ships 0.6.34 — tracked by depie99/atl-marketplace#46.

Environment notes: Windows Git Bash, Node v24.23.0, temp worktree `D:\AgentData\Temp\wt-174-fix`, `TEMP`/`TMP` on `D:\AgentData\Temp`.

Known limits: tool mounting is proven for shipped default host compositions; the other admitted hosts run the same rows in CI (`dsh-host` matrix) rather than locally.

User-act acceptance: owed on the shipped marketplace release (Discover update offer + a real-session ask-card check) — tracked by the fix issue.
