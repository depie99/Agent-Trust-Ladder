# Agent Trust Ladder

Evidence-gated engineering skills and a local Control Plane for tasks, queues, agent teams, and bounded execution.

Install the complete ATL plugin — runtime, Control Plane and every ATL skill — inside DeepSeek Harness, ZCode Desktop, Claude Code, Codex, Cursor, Gemini CLI or another harness with local MCP tools. Compatible ZCode Desktop versions show the complete Control Plane in an ATL session panel; other hosts can open its bundled browser UI. ATL Connect provides bilingual setup and project opening. The public marketplace distribution lives at [depie99/atl-marketplace](https://github.com/depie99/atl-marketplace).

[Documentation website](https://depie99.github.io/Agent-Trust-Ladder/) · [Getting started](docs/getting-started.md) · [Feature map](docs/guides.md) · [فارسی](README.fa.md)

## Install the plugin

### DeepSeek Harness

Install the plugin directly from **Plugins → Add plugin**. Enter this package specification and choose **Install**:

```text
github:depie99/atl-marketplace#path:deepseek
```

DSH shows the source and version before it installs. To install from the catalog instead, enable **Custom plugin indexes** under **Plugins → Experimental plugins**, add this index source once per profile, then choose **Agent Trust Ladder → Install** in **Discover**:

```text
https://raw.githubusercontent.com/depie99/atl-marketplace/main/dsh-index.json
```

CLI-only profiles can run:

```sh
dsh plugin --profile web add "github:depie99/atl-marketplace#path:deepseek"
```

Restart or reload DeepSeek after installing or updating. The bundle adds the ATL tools, slash commands, and its plugin settings page; every optional surface ships off until you enable it. Select **ATL** in the sidebar, or open **Plugins → @depie99/atl-plugin**, enable the surfaces you want, and enter the absolute path of the project ATL should manage. Opening prepares project state and starts no workers.

### ZCode Desktop and Claude Code

```text
/plugin marketplace add depie99/atl-marketplace
/plugin install agent-trust-ladder@atl-marketplace
```

Restart the host after installing.

### Codex, Cursor and Gemini CLI

Install the matching directory from the marketplace (`codex/`, `cursor/`, `gemini/`) through the host's plugin flow, or build a bundle from a checkout with `npm run plugins:build`.

## Why ATL

Spec-driven toolkits such as GitHub's spec-kit help a team write the plan down; ATL gates the work that
follows. Every risky action runs through a trust lobby:

- **An earned rung, not a promise.** Evidence answers five questions (what changed, why, what could
  break, downstream impact, objective achieved). Seven days or a changed tree turns an answer stale,
  and stale evidence caps autonomy at L2 until a recheck re-proves it — a passing recheck promotes the
  rung to L3 and the next edit proceeds without asking again.
- **A gate that shows the change.** An edit above the earned rung holds at the host approval surface
  with the exact reason, the missing evidence, the unblock step, and the proposed diff.
- **A receipt you can read in the conversation.** The latest finished turn carries a five-row verdict
  card with its evidence facts; the Trust tab keeps the live view, the ladder, why-not reasons and past
  receipts. A turn that stopped on a model or quota error wears no verdict at all.
- **An audit trail.** Every selection, gate, recheck and rung change is an append-only ledger event under
  the workspace's `.trust/manager/`, so autonomy is reviewable after the fact.

Spec-kit answers "what should we build and how will we know?"; ATL answers "may this agent do it, and
what proved it was right?".

## Run ATL standalone

Use this when you want the standalone Control Plane or you are developing ATL. Node.js 22+ and Git are required. Initialize the application you want ATL to manage:

```sh
cd path/to/your-application
atl init
atl ui --port 4317
```

Open the printed loopback URL. To install the runtime and the `atl` command from source:

```powershell
git clone https://github.com/depie99/Agent-Trust-Ladder.git
cd Agent-Trust-Ladder
npm ci
scripts\install-atl.cmd
```

On macOS/Linux use `sh scripts/install-atl.sh`. Install skills separately with `npx skills add depie99/Agent-Trust-Ladder --all`, restart your agent, and invoke `$atl` with the problem.

### Keep installed skills in sync

Run `npm run skills:check` to compare installed ATL skills with this checkout. It prints per-skill tree hashes and, for mismatches, file hashes and the first differing line. `npm run skills:sync` updates only files whose installed hash matches the recorded release and stores backups beside the skills directory. If you intentionally want to replace local edits too, use `node scripts/sync-skills.mjs --sync --include-local-edits`; it also creates backups and reports each path before finishing.

![ATL Control Plane with synthetic tasks](docs/assets/screenshots/overview.jpg)

## Find a workflow

| Goal | Guide |
|---|---|
| Connect Jira, GitHub, or Azure Boards | [Issue sources](docs/issue-sources.md) |
| Understand assigned tasks with cached ATL reviews and diagrams | [My Tasks reviews](docs/my-tasks-reviews.md) |
| Convert a description into reviewed tasks | [Plan Studio](docs/plan-studio.md) |
| Manage tasks and named queues | [Tasks and queues](docs/tasks-and-queues.md) |
| Run bounded unattended work | [Overnight runs](docs/overnight-runs.md) |
| Ask questions or authorize a fix | [Ask ATL](docs/ask-atl.md) |
| Inspect changes and evidence | [Change review](docs/task-change-review.md) |
| Choose models and manage allowances | [Resource policy](docs/resource-policy.md) |
| Understand learning and usage | [Knowledge](docs/brain.md), [reports](docs/execution-reports.md) |
| Find resources and implementation | [Resource model](docs/resource-model.md), [file catalog](docs/repository-map.md) |

Provider execution needs a ready configured provider. A completed session does not alone prove a fix, publish a PR, or deploy an application. Inspect current checks and independent review before delivery.

## Develop and verify

```sh
npm ci
npm run docs:build
npm run docs:check
npm run docs:serve
```

See [development](docs/development.md), [documentation maintenance](docs/documentation.md), and [verification](verification/README.md). HTML and search are generated from Markdown sources in `docs/site.json`.

## Repository map

`runtime/` executes work; `config/` defines policy; `skills/` contains agent contracts; `commands/` exposes agent entry points; `verification/` contains checks; `docs/` contains guides and the website; `research/` preserves reviewed proposals. Local execution records belong to the managed project's `.trust/manager/`.

Licensed under [MIT](LICENSE).
