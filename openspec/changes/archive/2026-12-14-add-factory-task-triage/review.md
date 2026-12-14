# Tier 2 review

Verdict: APPROVE

Tier 1 (`node bin/agent-orchestrator.js gate-check --review add-factory-task-triage`) passes, and so does `openspec validate add-factory-task-triage --strict`. This is the re-review after the architect's edits to tasks.md. I re-ran the prescribed code and tests in a scratch copy under the scratchpad; the repository was not changed.

## Checklist

- ✓ Test 1.1 no.4 uses `assert.throws(..., { message: /^Invalid triage field / })`. All eight invalid inputs pass against the module from 2.1.
- ✓ Test 1.2 `retriage` uses `conductor(t, { quick: false })`. The state is Standard. `intake({ quick: false, files: 5 })` keeps Standard, `triage.revision` goes from 1 to 2, and the next `resume` has no `retriage`. This exercises the same-tier refresh through `resume`. `phase` and `next` equal the no-warning values. A legacy state without `triage` gives no `retriage`.
- ✓ Imports `existsSync` and `createHash` are named in the Do text of 1.2.
- ✓ Static test 7 with the new regex passes on the real module. It fails (rc 1) on each injected `import x from 'y';`, `exec('ls')`, `require('fs')`, `fetch('u')` and `import('x')`.
- ✓ The combined run of the prescribed triage and workflow tests gives 24 of 24 passing. The existing intake tests (`deepEqual(intake(), first)`) still pass. `factory-consumer-cli` passed earlier with the `package.json` and `bin/` edits.
- ✓ Mutants T1–T9 were each killed in the previous pass. T5 needs the assertion `signals.paths|risks|dependencies === 'unknown'`, which test 2 prescribes. The edits did not touch the mutant anchors.
- ✓ The MODIFIED `Ticket routing` delta keeps the full requirement and the `Quick escalation` scenario, and no main scenario becomes false.
- ✓ README text (3.1) is narrowed and matches the behaviour: `retriage` clears only when the new `files` is at least the counted `Files:` paths.

## Findings

### Blocker

none

### Major

none

### Minor

1. A static test that scans for `exec(` and `import` syntax can still miss indirect forms such as `globalThis['fetch']`. This is acceptable for a pure module.
2. `retriage` can give false positives from trailing prose in `Files:` entries. The README states it is an advisory.

## Required Before Apply

none

## Previous findings

- Blocker 1 (test 1.1 no.4 regex `/^Invalid triage field /` can never match `Error: ...`): resolved. It now uses `{ message: /^Invalid triage field / }` and passes.
- Minor (retriage test claimed the same mode but raised Quick to Standard): resolved. The test uses a Standard state and the same-tier refresh is verified.
- Minor (`existsSync` import missing from the Do text): resolved.
- Minor (README "clears" wording): resolved.
- Minor (brittle static test 7): resolved. The regex now matches import and call syntax, not bare words.
- Earlier cycle items (description kept only in `identity`, content-not-bytes wording, same-tier refresh, `Ticket routing` MODIFIED delta): resolved, as confirmed in the prior pass.
