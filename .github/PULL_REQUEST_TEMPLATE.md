<!-- Live scenario evidence is mandatory (AGENTS.md working agreement). A PR
     whose required scenarios are missing, stale, skipped, or failing is not
     reviewable. ATL and its automation never merge — approval and merge are
     reviewer actions. -->

## What

<!-- One paragraph: the change and its mechanism. -->

## Why

<!-- The issue, defect mechanism, or approved intent. Fixes #NNN when applicable. -->

## Live scenarios

<!-- Mandatory. Bind each scenario to this PR: exact revision, environment (host/surface + version), command, expected vs actual. Attach artifact hashes for packaged changes. Record the baseline journey or executed reproduction for the linked issue. Positive paths, failure paths, state transitions, and compatibility boundaries — skipped required scenarios block verification. -->

| Scenario | Revision / env | Command | Expected | Actual |
|---|---|---|---|---|
|  |  |  |  |  |

## Checks

<!-- The smallest credible set for the changed risks: static, unit, integration, end-to-end, non-functional, operations. Report the command and exit status for each. Report skipped checks separately from passing ones. -->

- [ ] Named verifiers run at this head (command + exit status below)
- [ ] Mutation check where a guard/test claims protection
- [ ] No check weakened, skipped, or hidden to get green

## Independent review

<!-- Spec fidelity, project standards, and runtime evidence reviewed independently of implementation (different model or explicitly independent context). Disclose the reviewer and trust level. Author-only review does not satisfy independent review. -->

## Not-run-here

<!-- Checks that could not run, with the reason. A green summary with buried skips is a failed verification. -->
