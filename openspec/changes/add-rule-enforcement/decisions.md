# Decisions — add-rule-enforcement

<!-- append-only; пише npx agent-orchestrator-kit handoff <name> з handoff.md ## Decisions -->

- 2026-12-12 Start in observe and require a separate decision for enforce. Only registered deterministic checks may block new violations. Share evaluation across CLI, pre-commit and CI.
- 2026-12-12 Verdict: REQUEST CHANGES. Blocker 1 (spec.md, tasks 1.1, 3.1, 3.2): define the conditions and limits for "incomplete read" and "bounded argv", whether a confirmed finding still blocks when another file is a gap, and make the unavailable gap visible in the hook and CI with a scenario and a Done-when. Blocker 2 (task 3.2, design D6, main spec kit-ci-verify): define the CI runner and projection mount, the step order relative to npm ci, validate and test, and add a MODIFIED delta if the runner changes.
- 2026-12-12 Keep verify intact and run optional rule checks afterward on a disposable runner with a live read-only projection mount. A modified checkout can bypass its own evaluator.
- 2026-12-12 Verdict: APPROVE. Fix During Apply, Major: use a test-only NODE_OPTIONS preload and an npx shim for the 3.2 subprocess test, with no production override for the projection root; malformed slug or option-like value exits nonzero, a missing or all-zero base is unavailable with exit 0; compute added lines as a line-multiset difference with trailing CR stripped.
- 2026-12-12 Exit codes: 0 means ok, unavailable or skipped. 1 means blocked or a refused mutation. 2 means a usage error (malformed slug, option-like value, bad arguments) or an internal error. The README was updated to match.
- 2026-12-12 Added lines are a line-multiset difference with the trailing CR stripped. Import forms are import-from, side-effect import and export-from.
- 2026-12-12 `rules observe` reads the draft scope path without the lock and computes the sample outside it. Only observeRule takes the lock.
