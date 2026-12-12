## 1. Reviewed local workflow

- [x] 1.1 Configure the kit and gate Standard starts
  Files: new file: .agents/orchestrator.yaml, .gitignore, new file: scripts/factory.mjs, new file: test/factory.test.js
  Do: Set verifier.test_command to node --test --test-concurrency=1 test/*.test.js, enable hook verification with a supported long timeout, ignore .agents/.hook-state/ and .agents/factory/. Implement node scripts/factory.mjs start <change> for active kebab-case names. Require local CLI gate-check --review and --review-md success plus an explicit APPROVE verdict. Save start timestamp, zero attempts and SHA256 of named proposal/design/tasks/review/apply-notes and sorted delta specs under .agents/factory/<change>.json, normalizing only task ticks. Preserve matching starts. Test with temporary fixtures and injected gates.
  Done-when: node --test test/factory.test.js proves rejection for missing review, REQUEST CHANGES, malformed names and failed gates, plus approved start and tick-only stability.

- [x] 1.2 Automate evidence and measurement
  Files: new file: scripts/factory.mjs, new file: test/factory.test.js
  Do: Add verify <change> [--interventions N]. Repeat gates and require matching start before testing. Bind a unique local implementer session to a pending task via hooks bind, explicitly call hooks verify then hooks report --json even on verification failure. Require successful commands and a current full PASS without other failing checks. Print and persist only safe check statuses, elapsed ms from start, attempts, retries (attempts minus one including cached calls) and nonnegative safe integer cumulative interventions (null when omitted) with start data. Use argv calls and test doubles to avoid recursive suites.
  Done-when: node --test test/factory.test.js proves no tests before matching start, changed plan rejection, FAIL, missing, skipped, stale and narrowed evidence cannot pass, full PASS succeeds, retry counts advance and omitted versus explicit zero interventions differ.

## 2. Live use

- [x] 2.1 Document and exercise the Standard sequence
  Files: docs/agent-factory-plan.md
  Do: Document in Ukrainian the kit-only start before code, verification before last tick, local ignored evidence, retries, optional counts, stale inputs and single-operator limitation. For this bootstrap use actual Tier 1, schema gate and approved review before coding. Run start after the script exists and verify before the last tick. Record result and bootstrap timing limits in handoff. The hook run satisfies the configured test step.
  Done-when: node scripts/factory.mjs start improve-factory-verification then node scripts/factory.mjs verify improve-factory-verification exit zero with full PASS and local metrics. Include --interventions N on verify if known.
