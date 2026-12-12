# Session Handoff

## Closed role
Implementer

## Change
add-rule-enforcement

## Done
All 7 tasks are done. New modules: bin/rule-diff.js, rule-checks.js, rule-projection.js, rule-decisions.js and rules.js, each with tests. The learning-ledger retires bindings before disable or replacement. The `rules` CLI group is lazy-loaded. The opt-in hook step is driven by AOK_RULE_PROJECT. The kit workflow has a `rules` job, and `verify` is byte-identical. The README section is at lines 1033-1110. The 3.2 test seam is an npx shim plus a NODE_OPTIONS preload written by the test, with no production override. The consumer template workflow is untouched.
tests: 810/810
build/lint: no lint config in repo; openspec validate --all --strict 30/30 passed

## Decisions
- Exit codes: 0 means ok, unavailable or skipped. 1 means blocked or a refused mutation. 2 means a usage error (malformed slug, option-like value, bad arguments) or an internal error. The README was updated to match.
- Added lines are a line-multiset difference with the trailing CR stripped. Import forms are import-from, side-effect import and export-from.
- `rules observe` reads the draft scope path without the lock and computes the sample outside it. Only observeRule takes the lock.

## Blocked
none

## Next command
`npx agent-orchestrator-kit archive add-rule-enforcement --sync`

## Next role
none

## Attach
- openspec/changes/add-rule-enforcement/tasks.md

## Subagents to spawn
- none

## Constraints
Archive only after the PR is merged. REGISTERED_CHECKS in rule-projection.js duplicates CHECK_IDS in rule-checks.js; unify them later if needed.

## Runtime
- runtime: local
- agent_id: none

## Prompt

```text
npx agent-orchestrator-kit archive add-rule-enforcement --sync
```
