## Why

Measure whether independent code reviews find additional defects worth their cost before changing the default workflow.

## What Changes

- Add an opt-in local depth recommendation and comparison on one snapshot.
- Pilot on a real change with a baseline reviewer and independent requirements and architecture reviewers.

## Capabilities

### New Capabilities
- `adaptive-review`: local advisory experiment and reconciliation.

### Modified Capabilities
None.

## Impact

Repository script, tests and roadmap only. Existing review.md ownership and factory gates stay intact.

## Non-goals

No automatic agent launches, product CLI changes, new gates or default extra review.

## Acceptance criteria

Reject mismatched snapshots. Keep failed mandatory checks blocking. Surface human decisions, incremental confirmed findings and unknown costs. Record the live sample.
