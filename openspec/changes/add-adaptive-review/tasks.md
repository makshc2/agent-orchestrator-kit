## 1. Local experiment

- [x] 1.1 Recommend review depth
  Files: new file: scripts/adaptive-review.mjs, new file: test/adaptive-review.test.js
  Do: Implement node scripts/adaptive-review.mjs plan BASE HEAD SPEC using full Git SHA arguments in cwd and a requirements Markdown path. Count ### Requirement: headings and changed paths via git diff --no-renames --name-only -z. Reject empty counts, invalid commits and read failures. Emit JSON counts, reasons, SHA256 snapshot of both IDs and spec bytes, and recommendation Strict for >=3 requirements or >=5 files, Quick for one of each, otherwise Standard. Read only.
  Done-when: node --test test/adaptive-review.test.js covers all tiers in a temporary Git repo, empty input rejection and snapshot drift.

- [x] 1.2 Compare independent results
  Files: new file: scripts/adaptive-review.mjs, new file: test/adaptive-review.test.js
  Do: Add compare BASE HEAD SPEC INPUT.json recomputing 1.1. Require three reviews (baseline, requirements, architecture) with distinct nonempty reviewer IDs, matching snapshots, unique issue IDs per review and costUsd (nonnegative finite or null). Require operator rulings per issue (confirmed, dismissed, disputed), tests (pass, fail, unknown), budget (available, exhausted). Reject malformed or mismatched input nonzero. Emit JSON only with deduplicated confirmed IDs for baseline, specialists union and specialists-only, baseline and combined specialist cost (propagate null), blocked for failed tests or confirmed issues, humanRequired for disputes, unknown tests or exhausted budget independently. No file writes or gate changes.
  Done-when: node --test test/adaptive-review.test.js covers stale and malformed inputs, duplicate reviewers, overlap, costs, disputes and concurrent failure and exhaustion.

## 2. Live pilot

- [x] 2.1 Compare a real change offline
  Files: docs/agent-factory-plan.md
  Do: Document commands, schema, thresholds and limitations in Ukrainian. Use a disposable Git repo with two commits isolating the existing improve-factory-verification implementation (scripts/factory.mjs, test/factory.test.js, .agents/orchestrator.yaml against their absence) and its delta spec. Obtain separate read-only baseline, requirements and architecture reviews on that one snapshot. Operator maps shared issue IDs and rules on findings with evidence. Run compare. Record snapshot, scope, counts, findings, cost or unknown and limitations. Keep defaults unchanged. Only the spec reviewer owns review.md.
  Done-when: The plan records actual comparison and remaining uncertainty. Run node scripts/factory.mjs verify add-adaptive-review --interventions 0 before last tick (adjust count if needed) and require full PASS.
