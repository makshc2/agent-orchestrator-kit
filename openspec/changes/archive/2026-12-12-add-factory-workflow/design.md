## Context
Kit start and verify already enforce review and evidence for Standard. Quick owns its lightweight lifecycle.

## Goals / Non-Goals
Coordinate explicit phases and safely restart one local run per change. Keep agents responsible for planning, review and edits. Leave published CLI and client defaults untouched.

## Decisions
- An operator supplies one JSON ticket with scope facts. Explicit Quick opt-in, risk override and monotonic promotion avoid classifying prose. Scope updates are operator reported.
- Persist a private ignored checkpoint and give one next action at a time. Quick delegates to the existing command and consumes its current full evidence. Standard and Strict use factory start and verify. Strict also needs an explicit independent review acknowledgement per verification.
- Only verify may launch checks. Persist a reservation before launch. On interruption consult matching factory attempt and current report before permitting reuse. Never replay uncertain work on resume. Require explicit verify for another attempt.
- End at an advisory human PR checkpoint. Resume rechecks current evidence. One sequential operator controls state and truthful attestations.

## Risks / Trade-offs
The local workflow cannot enforce operator honesty. An interrupted attempt can consume budget. Unknown outcomes require human inspection. A new change is needed after exhaustion. No historical roadmap phase transition.
