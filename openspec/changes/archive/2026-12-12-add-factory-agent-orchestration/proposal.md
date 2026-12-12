## Why
The local workflow tells one operator which agent to launch. Repeating that coordination after feedback or interruption risks missed review and duplicate edits.

## What Changes
Add a kit-only local process conductor that dispatches roles, checkpoints progress and accounts for reported usage across bounded review and repair.

## Capabilities
### New Capabilities
- `kit-factory-agent-orchestration` governs role dispatch and recovery.

### Modified Capabilities
None.

## Impact
Local scripts, tests, ignored run data and factory documentation.

## Non-goals
No hosted services, installed client changes, Quick automation, provider credentials, automated verification attestations, PR submission or archive. No sandbox or billing guarantee.

## Acceptance criteria
A local adapter runs the roles with reviewed plan gates. One repair reaches independent approval without replay. Uncertain calls, invalid replies and exhausted budgets stop safely.
