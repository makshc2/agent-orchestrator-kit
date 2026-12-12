## Why

The factory pauses for independent review immediately after an Architect reply. Structural errors can therefore occupy a reviewer even when the local Tier 1 gate can identify them automatically.

## What Changes

- Check every completed Architect attempt locally on new Standard and Strict runs. Automatically retry up to twice with complete, bounded feedback.
- Charge planning to shared usage, track planning repairs separately and retain restart protections.
- Guide Codex through the required proposal sections and focused corrections. Cover the loop offline and document operator handoffs.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `kit-factory-agent-orchestration` adds Tier 1 checks, private feedback and bounded planning retries before independent review.
- `kit-factory-codex-adapter` specifies initial and repair instructions for Architect.

## Impact

Changes affect scripts/factory-agents.mjs, scripts/factory-codex-adapter.mjs, their focused tests and docs/agent-factory-plan.md. New runs require a working local gate and OpenSpec installation. Existing checkpoint bindings remain authoritative.

## Non-goals

No automatic approval, Tier 2 repair loop, workflow gate changes, additional adapter fields, new configuration, code repair policy changes or retrospective planning runs.

## Acceptance criteria

- A real failed gate supplies all actionable errors without informational warnings. Missing, unsafe or oversized feedback stops safely. Raw logs stay out of output and checkpoints.
- Three failed checks end planning. Usage includes every valid reply, caps prevent further dispatch and code repairs retain their full allowance.
- Repeated invocations preserve progress without replay. Green pauses for independent review and only an approved workflow start permits implementation.
- Focused offline tests exercise both adapters' orchestration fixtures, real Tier 1 and prompt behavior. Full verification remains with the operator.
