# Apply notes: add-factory-task-triage

- Write tests first (1.1, 1.2), then 2.1, 2.2, 2.3, 3.1. Paste the code blocks in tasks.md verbatim; do not redesign them.
- `scripts/factory-triage.mjs` must stay import-free and I/O-free. Test 7 scans for import/call syntax.
- `assert.throws` with `^` regexes needs `{ message: /^.../ }`; a bare regex is matched against `Error: ...`.
- `triage` action must return before `prepareStore`/`save`/`mkdirSync`; it must never write state.
- Same-tier or lower repeat intake: refresh only `state.triage` (revision +1 only when the block differs). Never touch tier, budget, identity, attempts. A legacy state without `triage` stays without it.
- Never put `description` into `triage` or the command output. `identity` keeps it (existing behaviour, do not change).
- `retriage` is advisory only: it must not change state, phase, next or failed.
- The hand-written legacy state in 1.2 must be canonical (`JSON.stringify(x, null, 2) + '\n'`, key order as given).
- `factory-consumer-cli` stays red until 3.1 adds the module to `package.json` `files`; this is not a regression after 2.2.
- Do not touch: budget logic, `factory run/status/watch/report`, templates, main specs (archive does that), other `bin/` code.
- Mutation check 4.1 runs only in a temp copy; record the T1-T9 table in handoff, not in the repo.
- Verify: `node --test --test-concurrency=1 test/*.test.js`, `node_modules/.bin/openspec validate --all --strict`, `npm pack --dry-run | grep factory-triage`, `node bin/agent-orchestrator.js factory triage --help`.
