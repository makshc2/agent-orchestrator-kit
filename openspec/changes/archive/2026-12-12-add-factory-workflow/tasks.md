## 1. Local conductor

- [x] 1.1 Route tickets and persist progress
  Files: new file: scripts/factory-workflow.mjs, new file: test/factory-workflow.test.js
  Do: Add node scripts/factory-workflow.mjs intake NAME FILE.json for factory-safe kebab names. Require nonblank description or ticket, positive integer files, booleans quick/local/knownCheck/highRisk and optional positive safe integer budget (default 2). Strict for highRisk, Quick only for quick+local+knownCheck and <=3 files, else Standard. Persist atomic private JSON under ignored .agents/factory/workflows/NAME.json. Repeat intake preserves identity, budget and attempts, rejects identity/budget changes and only promotes tier. Promotion invalidates readiness and returns to proposal. Output JSON tier, reason, attempts, phase and next action (/opsx:quick or /opsx:propose initially). Never execute ticket text.
  Done-when: node --test test/factory-workflow.test.js covers malformed inputs, all tiers, idempotence and Quick escalation with same identity.

- [x] 1.2 Coordinate review, verification and recovery
  Files: new file: scripts/factory-workflow.mjs, new file: test/factory-workflow.test.js
  Do: Add start, verify and resume NAME with injected test adapters. Standard/Strict start calls existing factory start after proposal/review, records digest/start time and directs /opsx:apply. Before final tick explicit verify requires that matching factory run, and --reviewed for Strict attesting independent review. Reserve attempt atomically with previous factory attempts before factory verify, refuse exhausted budget, failures exit nonzero. Reconcile interrupted reservations only on matching run, next successful attempt and fresh full report, otherwise prompt inspection. No automatic replay. Reuse success on repeated verify while fresh. Resume never launches tests. Quick delegates entirely to /opsx:quick, resume reads its evidence. For every tier require active tasks, all ticked and current hooks report --change NAME --json (all PASS, at least one full) for human PR handoff. Guide last tick after verification, withdraw stale readiness. Never submit PR or archive.
  Done-when: node --test test/factory-workflow.test.js proves Quick handoff, blocked review, Strict acknowledgement, retry exhaustion, interruption recovery, no duplicate verification, pending tasks and stale report rejection.

## 2. Live exercise

- [x] 2.1 Document and run the workflow
  Files: docs/agent-factory-plan.md
  Do: Document commands and JSON example in Ukrainian, scope declarations, manual semantic steps, Strict independent review, single operator, budget and recovery limits. Exercise Quick intake then expansion to Standard on a disposable ticket in ignored storage. For add-factory-workflow itself obtain an independent read-only code review via a fresh subagent before Strict verification. Record results in handoff.
  Done-when: Before the final tick use Strict intake, start and verify add-factory-workflow --reviewed via the workflow with full PASS. This counts as the configured suite. After ticking, resume shows human PR handoff without another test run.
