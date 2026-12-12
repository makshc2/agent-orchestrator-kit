## 1. Regression and repair

- [x] 1.1 Reproduce both defects
  Files: test/factory.test.js
  Do: Add "formatted approval" and "bind drift" regressions with injected commands. Exercise bold and heading approvals, case-insensitive prefix with suffix, negative and duplicate verdicts, task edits at bind with full PASS, unreadable plan after report, retained failed attempt and tick-only success.
  Done-when: node --test test/factory.test.js shows formatted approval and bind drift fail before the fix and pass after 1.2.

- [x] 1.2 Share approval parsing and reject stale plan success
  Files: bin/agent-orchestrator.js, new file: bin/review-verdict.js, scripts/factory.mjs
  Do: Extract shared verdict matching and normalization from the CLI. Preserve schema grammar, status and archive behavior. After both gates factory requires one APPROVE prefix using shared parsing on the hashed text. Recompute the same normalized plan digest after report before success. On changed or unreadable plan persist passed=false with the original digest, incremented attempts and a safe drift indicator, exit nonzero. Preserve tick normalization, report checks and retry accounting.
  Done-when: node --test test/factory.test.js test/review-md-gate.test.js passes including both regressions.

## 2. Capture and verify

- [x] 2.1 Register two lessons
  Files: openspec/knowledge.json
  Do: Add confirmed Implementer lessons sourced from add-adaptive-review scoped to scripts/factory.mjs and test/factory.test.js for sharing verdict grammar and rechecking the plan after evidence.
  Done-when: node bin/agent-orchestrator.js knowledge --role Implementer --path scripts/factory.mjs returns both lessons and the same lookup for bin/rule-checks.js omits both.

- [x] 2.2 Repeat independent review and verify
  Files: docs/agent-factory-plan.md
  Do: In a disposable clone of HEAD commit just 1.1–2.1 files. Run adaptive-review.mjs plan with both full SHAs and this change's delta. Spawn three fresh independent read-only reviewers (general baseline, requirements, architecture) with the same diff and delta, withholding peer results. Map shared issues, adjudicate with evidence and run compare per docs/agent-factory-plan.md. Record snapshot, checks, findings, unknown costs and limits in Ukrainian. Leave review.md untouched.
  Done-when: Comparison recorded with both original defects assessed. Before last tick node scripts/factory.mjs verify fix-factory-verification-consistency --interventions 0 returns full PASS (adjust intervention count to actual).
