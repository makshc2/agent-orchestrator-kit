## Why

A reviewer needs to distinguish tested requirements from unchecked ones, even when the branch tip has not moved. Stage 1 of the factory plan makes local verification results, gaps and review findings comparable across changes.

## What Changes

- Add an explicit, read-only `hooks report --change <name>` command with Markdown for a PR and versioned JSON for tooling.
- Recheck the selected verification fingerprint and command scope. Distinguish PASS, FAIL, SKIPPED, UNAVAILABLE, STALE and TIMEOUT.
- Accept optional structured review findings and requirement-to-task evidence links. Show missing links and derive per-change quality metrics on demand.
- Include compact quick evidence in the existing Done section and separate quick metrics from full runs.

## Capabilities

### New Capabilities

- `pr-evidence-report` — portable reporting of local checks, findings, traceability and quality metrics.

### Modified Capabilities

None. Existing verification, completion and session accounting remain unchanged.

## Impact

Extend the shared CLI and workflow evidence helpers used across Cursor, Claude Code, Amp and Codex. Document the local input format and add tests. No new dependencies, persistent state or migration.

## Non-goals

No automatic review, learned rules, new roles, deployment, PR publication, remote runtime, dashboard, historical defect attribution or new gate. This report does not run tests or approve changes.
`/opsx:quick` stays a single-session path for small fixes with no extra report, agent or artifact required.

## Acceptance criteria

- A local fixture exercises all six statuses, including a dirty-tree edit after success and a missing command.
- Both formats disclose narrowed scope, failed checks, open findings and unverified requirements consistently.
- Repeating the report on identical inputs yields identical output and counts without writing files, exposing raw logs or affecting existing gates.
