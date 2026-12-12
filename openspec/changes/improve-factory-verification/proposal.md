## Why
The previous kit pilot ran tests outside the evidence store and reviewed its plan late. Standard kit work needs an approved start and a reproducible finish.

## What Changes
- Gate the kit's local factory start on Tier 1 and approved Tier 2 review.
- Trigger configured tests and read evidence at explicit verification. Measure elapsed time, retries and manual involvement.

## Capabilities
### New Capabilities
- `kit-factory-verification` covers the repository's local Standard workflow.
### Modified Capabilities
None.

## Impact
Kit-only configuration, scripts, tests and documentation. No consumer changes.

## Non-goals
No interception of arbitrary editor writes, CI enforcement, Quick changes, automatic testing on edits, client installation or shared telemetry.

## Acceptance criteria
An unapproved plan cannot start. Missing or failing evidence prevents a successful finish. A local report exposes measured activity and identifies missing input.
