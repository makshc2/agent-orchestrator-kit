## Why

The two pilots in docs/factory-consumer-readiness.md could export hook evidence but could not run the local Factory workflow from the installed package. Operators need that workflow to run against their own project without a kit checkout.

## What Changes

- Ship factory intake, start, verify, resume and report through the existing CLI.
- Resolve project data and checks from the invocation directory and nested kit commands from the installed package.
- Protect private state, document the commands and repeat both pilots from a local tarball.

## Capabilities

### New Capabilities

- `factory-consumer-cli` delivers the local workflow to installed consumers.

### Modified Capabilities

None. Existing workflow, verification and evidence semantics remain in force.

## Non-goals

No Phase 4 platform, provider orchestration, MCP changes, publishing or remote actions.

## Acceptance criteria

- A packed offline installation runs all five operations with usable next commands and ignored state even without consumer kit scripts.
- Review, retry, freshness and report behavior match the existing contracts. Direct scripts continue to work.
- Disposable Activity Watch and Agent Factory Control Plane trials document actual outcomes and baseline differences.

## Impact

The package manifest, CLI, Factory scripts, consumer ignore handling, tests and operator documentation change. No new runtime dependency is planned.
