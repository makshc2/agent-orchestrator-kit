## Why

The planning pilot spent 1,161,779 tokens against 500,000 before Reviewer could run. Operators need visibility into each role and a protected review allowance. A green plan can proceed to independent review only after completion checks pass.

## What Changes

- Add optional cumulative role caps and a shared Reviewer reserve.
- Report role attempts and usage across resumes. Stop on excess or unknown capped usage even on final approval.

## Non-goals

No prices inferred from tokens, provider changes, live paid replay, or guaranteed mid-call cutoff with completion-only telemetry.

## Capabilities

### New Capabilities

### Modified Capabilities

- `kit-factory-agent-orchestration` gains role accounting and dispatch controls.

## Impact

Local conductor limits, private checkpoints, JSON report, offline tests and operator guidance. Existing adapter request shape stays stable.

## Acceptance criteria

Offline tests reproduce the pilot overrun, protect review capacity across repairs, and demonstrate honest unknowns and durable stops. Independent review and full Strict verification precede completion.
