## Why
The pilot reproduced two defects. A Markdown approval passes the schema gate but fails factory start, and a plan changed at bind can receive credit for a later PASS.

## What Changes
- Share approval parsing and recheck the reviewed plan after evidence collection.
- Add regression tests, scoped lessons and a repeat independent comparison.

## Capabilities
### New Capabilities
- `kit-factory-verification` adds consistency requirements alongside the pending improve-factory-verification change.

### Modified Capabilities
None.

## Impact
Kit scripts, shared CLI parsing, tests, knowledge and pilot notes.

## Non-goals
No change to accepted schema syntax, hook storage, concurrency model or default review depth.

## Acceptance criteria
Valid formatted approvals work. Persistent plan drift fails even with full PASS and records the attempt. Tick-only edits preserve eligibility.
