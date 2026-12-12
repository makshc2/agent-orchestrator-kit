## 1. Versioned eligibility

- [x] 1.1 Reproduce Markdown noise
  Files: test/rule-checks.test.js, test/rules-cli.test.js
  Do: Add a "Markdown eligibility" regression comparing v1 and trailing-space-v2 on mixed-case .md/.mdc/.markdown, .md.js, spaces, tabs and unchanged lines. Update registry expectations and unknown ID control. Exercise a projected v2 check skipping docs-only changes and reporting code violations.
  Done-when: Markdown eligibility fails on missing v2 before 1.2 and passes after it with node --test test/rule-checks.test.js test/rules-cli.test.js

- [x] 1.2 Register trailing-space-v2
  Files: bin/rule-checks.js, bin/rule-projection.js, README.md
  Do: Filter final paths ending in .md/.mdc/.markdown case-insensitively before reusing v1 counting. Derive REGISTERED_CHECKS from CHECK_IDS. Preserve v1 and import behavior. Document opt-in, skipped empty samples, whole-file exclusions and upgrading readers before observation. No binding migration.
  Done-when: node --test test/rule*.test.js passes including 1.1 and README describes both versions.

## 2. Live pilot

- [x] 2.1 Capture ledger lessons
  Files: openspec/knowledge.json
  Do: Add two confirmed Implementer lessons sourced from add-controlled-learning-loop for bin/learning-ledger.js and test/learning-ledger.test.js based on e923e3a. Cover checking ancestor ownership and validating rehashed draft snapshots, including bin/learning.js for the latter.
  Done-when: node bin/agent-orchestrator.js knowledge --role Implementer --path bin/learning-ledger.js returns both lessons and the same lookup for bin/rule-checks.js omits them.

- [x] 2.2 Compare historical inputs and record live evidence
  Files: scripts/pilot-mvp.mjs, docs/agent-factory-plan.md
  Do: Preserve existing replay checks. Compare both versions on the same six historical diffs, assert no gaps, 23 v1 and zero v2 findings, equal JS eligibility. Use current knowledge in the disposable clone and assert 2.1 lookups. Record results, measured replay duration, live task checks and unknown costs separately in Ukrainian. Do not activate rules.
  Done-when: node scripts/pilot-mvp.mjs passes and the plan distinguishes the live task from historical findings and notes exclusion trade-offs.
