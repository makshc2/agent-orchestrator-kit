## Why
Kit operators manually connect ticket intake, scope changes, approval, implementation and evidence. Interrupted runs can lose their next step or repeat checks.

## What Changes
- Add an opt-in repository workflow with deterministic routing, bounded attempts and local recovery.
- Delegate semantic work to existing OpenSpec sessions, reuse factory verification and stop for human PR review.

## Capabilities
### New Capabilities
- `kit-factory-workflow` coordinates one local ticket through current phases.

### Modified Capabilities
None.

## Impact
New local script, tests and usage guide. No default behavior changes.

## Non-goals
No model or ticket service integration, unattended code edits, concurrent operators, external writes, automatic approval or PR submission.

## Acceptance criteria
A small task follows Quick, expanded scope keeps the same change and a resumed verified task skips repeated work. Failed checks and exhausted budgets cannot signal PR readiness.
