## Why

Complex Strict tasks can benefit from comparing independent solutions before implementation. The extra calls cost money, so users need a task-specific price and a separate choice each time.

## What Changes

- Offer 3+1 in chat and CLI when triage recommends Strict and the selected tier is Strict.
- Show the cost of three additional analyses and the combined forecast before asking for a separate decision, even in auto mode. Keep ordinary Strict available on decline or when only the extra mode is unavailable.
- After consent and launch approval, run three independent read-only analyses concurrently. A fresh Architect evaluates all three and writes one OpenSpec plan.
- Report all four calls, enforce the existing budget and keep independent specification and code reviews.

## Capabilities

### New Capabilities

- `factory-strict-analysis` covers eligibility, pricing, consent, parallel analysis, synthesis, accounting and recovery.

### Modified Capabilities

- `kit-factory-codex-adapter` gains a private read-only analysis operation with separate validation and usage handling. Existing role requests keep their permissions and response contracts.
- `kit-factory-agent-orchestration` clarifies that Tier 1 applies to each valid plan-writing Architect reply, including synthesis and repairs. Analysis results are inputs to the Architect.

## Impact

Factory prompt planning, chat instructions, user documentation, provider dispatch, the packaged coordinator, checkpoint validation and cost reports change together. Opted-in runs use the selected Architect route and the same task ceiling.

## Non-goals

Changing tier selection, enabling persistent consent, introducing a new provider, increasing ceilings automatically or replacing independent review.

## Acceptance criteria

- Chat and CLI quote and ask on every eligible launch. Auto, plan confirmation, silence and stale decisions cannot enable 3+1.
- Decline retains ordinary Strict. Quick, Standard and manually elevated lower-complexity tasks receive no offer or extra calls.
- An offline installed package demonstrates three overlapping isolated analyses, one synthesis, Tier 1 after plan writes, independent review before implementation and independent code review afterward.
- Tests reconcile four calls without double charging, protect proposal contents and cover budget stops, partial failures and restart without replay.
