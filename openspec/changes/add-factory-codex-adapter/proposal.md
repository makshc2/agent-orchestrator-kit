## Why
The factory can dispatch a trusted adapter but a team currently has to supply its own Codex integration.

## What Changes
Provide an explicit repository-local Codex CLI adapter for planning, implementation, repair and read-only code review. Report measured usage and stop on uncertain output.

## Capabilities
### New Capabilities
- kit-factory-codex-adapter covers role execution, context and results.

### Modified Capabilities
None.

## Impact
A local Node script, isolated tests and operator documentation. Opting in may send project context to the configured Codex service.

## Non-goals
No default provider, credential setup, changes to workflow gates or Quick, automatic review attestation, guaranteed billing limits, PR submission or archive.

## Acceptance criteria
Real subprocess tests exercise role isolation, feedback, usage and failure handling. A disposable pilot records actual CLI results or a concrete availability limitation.
