---
name: atl-verify
description: Verify implemented software with checks that actually run and produce a six-question evidence-backed trust verdict.
---

# Trust Ladder: Verify

This is the independently invocable `verify` workflow from Agent Trust Ladder. Run only this workflow for the current invocation.

## Shared contract

- Discover repository instructions, protected work, and real verification commands before acting; never invent a command.
- Live scenario evidence is mandatory: issues start from observable acceptance criteria and an executed reproduction or baseline journey on the real surface; PRs run their affected live scenarios (positive paths, failure paths, state transitions, compatibility boundaries) before review — missing, stale, skipped, or failing required evidence blocks verification.
- Preserve the user's scope and authority. Passing evidence cannot approve intent, expand scope, or authorize merge, deploy, publication, spending, production access, or irreversible actions.
- Mark consequential unknowns `OPEN` and unverified claims `ASSUMPTION (source)`; do not silently turn either into behavior.
- Never hide a failure, weaken a meaningful check for green, overwrite unrelated work, or claim a verifier ran when it did not.
- Use bounded loops with explicit stop conditions. Humans own ambiguous intent, risk acceptance, waivers, and irreversible decisions.
- Spend context deliberately: read metadata first, then only this mode and its relevant references; do not repeat unchanged evidence or load unrelated skills.
- End with the artifact or verdict produced, open items, and the next safe action. Do not silently run the next Trust Ladder workflow.

## Workflow

# Mode: verify — turn work into evidence and a verdict

Goal: answer the six questions with checks that actually ran. This is the skill's center of gravity: AI scales execution faster than humans scale verification, so every change ships with evidence attached.

## When

Work is implemented — this session or someone else's. Also after applying fixes from an `audit`.

## Steps

1. **Select the smallest credible set** that covers the *changed* risks — not everything, not nothing:

   | Layer | Evidence |
   |---|---|
   | Static | format, lint, typecheck, policy/schema checks |
   | Unit | invariants, branches, transformations |
   | Integration | database, queue, services, auth, contracts |
   | End-to-end | real user journey with observable assertions |
   | Non-functional | security, performance, accessibility, resilience |
   | Operations | migration rehearsal, observability, rollback, feature flags |

2. **Run them in the stated environment.** Generated tests are hypotheses until they have run. Never report a check as passing unless it ran here, now.
3. **Observe acceptance examples** from the spec as actual behavior, where possible.
3b. **Bind every live scenario** to its issue or PR, exact revision, environment (surface + version), command, expected and actual result, and artifact hashes. A change that crosses a runtime, packaging, deployment, or compatibility boundary without its executed live scenarios (positive paths, failure paths, state transitions, compatibility boundaries) yields a **conditionally valid** verdict at best — never complete. Historical receipts stay readable but require fresh evidence before reuse.
4. **Produce `evidence.md`** — packet plus verdict:

~~~markdown
# Evidence — <NNN> <slug>
## Trust verdict (state in the user's language)
1. What changed: <from the real diff>
2. Why: <objective / spec items served>
3. What could break: <failure modes + how each is covered or NOT covered>
4. Downstream impact: <callers, contracts, data, security, ops>
5. Objective achieved: <observed behavior + checks run>
6. Boundary contracts: <direct observations, inferred contracts, and unobserved runtime boundaries>
## Checks
<command — environment — result — relevant output>
## Skipped / unavailable checks and why
<never hidden>
## Known gaps, residual risk, recommended follow-ups
## Trust impact
none | proposed advancement (→ modes/trust.md) | regression
~~~

5. **Report skipped checks separately from passing ones.** A green summary with buried skips is a failed verification.

For AI behavior or skill evaluations, a software unit suite alone is insufficient.
Use matched tasks and isolated attempts, independent artifact/trace grading, and
repeat trials before generalizing. Separate decision-only cases, implementation
outcomes, authority violations and cost/latency; missing telemetry is unknown.
Do not claim workflow uplift from a single attempt or a judge's preference alone.

End with: the verdict; suggested next mode (`trust` if advancement was proposed, otherwise done).

## Delivery verdict

For developer delivery, read `references/developer-delivery.md` and evaluate the receipt with `scripts/developer-delivery.mjs` against the current content revision. Report `verified-local`, `review-required`, `blocked` or `incomplete` exactly as observed. Missing host capabilities, unknown usage and a local-only boundary remain explicit.

A resolved finding without a passing recheck on the current content revision stays blocking, and a risk-accepted finding needs an authorized decision with a reason. Confirm the JSON receipt and its Markdown rendering reach the same verdict and list the same unresolved decisions.

For a batch, also validate `references/overnight-batch.md` with `scripts/batch-runner.mjs summary <checkpoint>`: every item needs a terminal or explicitly interrupted status, attempt counts must survive the checkpoint, a forged checkpoint must not report completion, and any `needs_reconciliation` item is an owner decision rather than a pass.

Run the project's declared verifier from `references/project-verifier.md` with `scripts/project-verifier.mjs`. A check is evidence only when its command, tested content, result readback and artifact state are current. Baseline failure, missing authorization, missing lockfile and unavailable tools are separate stop reasons.
