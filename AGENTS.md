# Repository working agreement

- Verify before claiming: run the checks the task names and report the command and exit status.
- Do not weaken, skip, or hide a failing check.
- Stay in scope: change only files the task requires and report anything else you touched.
- Live scenario evidence is mandatory (issue #158 directive, 2026-12-13): every issue starts from observable acceptance criteria and an executed reproduction or baseline journey on the real surface; every PR runs its affected live scenarios — positive paths, failure paths, state transitions, and compatibility boundaries — before review. Record each scenario with its issue or PR, exact revision, environment, commands, expected and actual results, and artifact hashes. Missing, stale, skipped, or failing required evidence blocks verification. Static checks alone are a partial verdict for any runtime, packaging, or compatibility change.
- ATL and its automation never merge, enable auto-merge, or enqueue a pull request for merge. Approval and merge are reviewer actions.
