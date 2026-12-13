## 1. Dispatch and accounting

- [x] 1.1 Bind limits and compute dispatch allowances
  Files: scripts/factory-agents.mjs
  Do: Normalize optional roles maps keyed by Architect, Implementer, Reviewer and reviewerReserve. Meter maps accept only positive safe tokens or costMicros values. Reject empty, malformed or extra fields and reserves exceeding global or explicit Reviewer caps or lacking matching global caps. Bind canonical config. Send minimum applicable cumulative role and global remainder per meter after subtracting unspent Reviewer reserve from non-review global remainder. Stop before dispatch at zero or unknown applicable balance.
  Done-when: Reordered equivalent limits resume, changed limits fail, planning and code repairs share balances and Reviewer can use its reserve.
- [x] 1.2 Persist and report attempts and usage
  Files: scripts/factory-agents.mjs
  Do: Count each reservation by role, aggregate valid replies before verdict handling with safe arithmetic and sticky nulls per role and global meter. Validate checkpoint breakdown before exposing only counts and totals alongside existing results. Distinguish uncertain launches, preserve legacy bindings and unavailable breakdown. Run Tier 1 after every valid Architect reply before completion checks. Hand off a green plan for independent review only if completion checks pass. Keep approval and plan identity gates before code. Persist budget for any reply exceeding remaining or unknown on a dispatched capped meter including final approval. Permit exact consumption when no further call needs that balance.
  Done-when: Resuming budget or uncertain never replays, reports preserve actual totals and private data stays hidden.

## 2. Evidence

- [x] 2.1 Exercise budgets offline
  Files: test/factory-agents.test.js
  Do: Use local adapters for 154928 plus 1006851 against 500000, role limits, reserve depletion, planning and code retries, exact bounds, unknown cost and tokens, final approval overrun, invalid limits, checkpoint integrity, legacy, uncertainty, privacy and resume. Test green Tier 1 after both excess and unknown capped Architect usage, asserting a durable budget stop on resume. Update earlier phase assertions for immediate stops.
  Done-when: node --test test/factory-agents.test.js test/factory-codex-adapter.test.js passes without a provider.
- [x] 2.2 Document and report
  Files: docs/agent-factory-plan.md, new file: openspec/changes/improve-factory-budget-control/pilot-results.md
  Do: Explain config, cumulative balances, report, legacy and unknowns. Record CLI capability check, completion-only telemetry, possible overshoot and offline replay. Separate external review from adapter usage and record verification outcome when available.
  Done-when: Example shows roles and reserve, report distinguishes simulated spend and unavailable real cost.
- [x] 2.3 Verify the reviewed change
  Files: openspec/changes/improve-factory-budget-control/tasks.md
  Do: Obtain independent code approval and run full Strict workflow verification with --reviewed before checking this last task.
  Done-when: Full Strict verification passes on the reviewed plan.
