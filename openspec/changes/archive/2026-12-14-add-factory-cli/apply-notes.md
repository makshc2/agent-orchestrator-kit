# Apply notes: add-factory-cli

- Copy both assets with `cp` and confirm with `cmp`; never edit files under `assets/` or retype their content.
- Apply every find/replace block literally. Each anchor must occur exactly once; strip the two-space list indent from block lines.
- Order matters: 1.1, 1.2, 2.1, 2.2, 2.3, 2.4, 3.1. Expected `test/factory-status.test.js` results: 4, 8, 13, then 14 of 14.
- After 2.4 `bin/agent-orchestrator.js` imports `scripts/factory-status.mjs`; tarball tests stay red until 3.1 adds both modules to `files`.
- Touch only the 8 listed repo files. Do not change `factory report`, `docs/agent-factory-plan.md`, CHANGELOG or the version.
- Do not add keys to `workflows/NAME.json`; the reason code passed to `finish` is never saved.
- Do not change existing `next` strings, JSON key order or exit codes; existing Factory tests must pass unedited.
- README paragraph in 3.1 is verbatim; insert it before the paragraph starting `Keep private records under`.
- 4.1 runs only in a temporary copy; expect `62 mutants, 0 problems`. Do not weaken code to kill a mutant.
- Keep task 4.2 unchecked until `node scripts/factory-workflow.mjs verify add-factory-cli --reviewed` passes.
- Known limits, not to fix here: no live proof without `/proc`; a symlinked `running/` needs manual removal.

Verification:
- `node --test test/factory-status.test.js test/factory-consumer-cli.test.js`
- `node --test --test-concurrency=1 test/*.test.js` (976 tests expected)
- `OPENSPEC_TELEMETRY=0 node_modules/.bin/openspec validate --all --strict`
- `npm pack --dry-run 2>&1 | grep -c "scripts/factory-\(status\|agents\).mjs"` gives 2
