## Why

Factory currently estimates Codex work with one model for all roles. It prices three extra analyses as copies of the Architect and leaves reasoning to CLI defaults. Users cannot tell which settings a repair will use or reconcile a mixed-model run with its quote.

## What Changes

- Select priced Codex models and supported reasoning levels by complexity and phase, taking the local Codex catalog into account. Explain each choice in the chat offer, selected preview, status and live views.
- Quote ordinary planning and optional Strict 3+1 separately. Bind the chosen schedule and rates to approval, checkpoints and actual Codex arguments.
- Account for cached input and completed calls by phase, model and role, including valid metering from a malformed deferred review. Keep budget stops and interruption handling.

## Capabilities

### New Capabilities

- `factory-phase-models` covers selection, consent, execution and accounting across Factory Codex phases.

### Modified Capabilities

- `factory-provider-routing` allows bounded Codex selection disclosures and prices validated metering from a failed paired review.
- `factory-task-budget` permits verified Codex selections in installed status and live views while protecting other models and private data.
- `kit-factory-codex-adapter` extends only the paired deferred Reviewer error payload with validated token details.

## Impact

Changes affect prompt intake and packaged chat instructions, workflow and agent state, analysis workers, the built-in Codex adapter, budget validation, CLI status and watch, package contents, tests and operator documentation. Legacy records remain readable. Continuation requires the original execution binding, so a package upgrade that alters a bound router, adapter or coordinator can block a pending run.

## Non-goals

No provider switching, manual model picker, changes to repair counts or sandbox permissions, automatic replay of interrupted work, remote discovery or changes to historical billing imports.

## Acceptance criteria

- Offline fixtures demonstrate distinct supported choices for simple and complex work, with reasons and no launch for invalid selections.
- Preview, consent, status and captured CLI arguments agree for Quick, ordinary planning, each Strict analysis, synthesis, planning corrections, implementation, fixes and repeated review.
- Mixed-rate quotes and cached-token estimates reconcile to individual calls. Unknown usage and budget boundaries retain their stop behavior.
- Changed offers require renewed consent. Approved retries and resumes survive default and rate changes under unchanged bindings. Damaged plans and changed execution identities block dispatch. Unchanged legacy runs and other providers retain their contracts.
