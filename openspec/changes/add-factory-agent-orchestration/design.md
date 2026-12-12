## Context
Standard and Strict already have reviewed starts, verification budgets and human handoff.

## Goals / Non-Goals
Coordinate semantic work locally with one sequential operator. Keep specification approval and actual test verification separate.

## Decisions
- An explicit trusted Node adapter gets JSON on stdin in a fresh process per role. Agent instructions and ticket content are data. The adapter controls actual model invocation and read-only reviewer isolation.
- Pause after Architect. Continue via the existing workflow start and bind to its reviewed digest and start timestamp. One run per intake name. Reviewer feedback is the repair input.
- Persist private atomic state before and after each dispatch. A partial launch requires inspection. Budget checks use integer tokens and micro-USD. A call can exceed the remaining allowance, which the adapter also receives.
- Approval refers to recorded work only. Repeat calls never grant current PR readiness. Workflow verify and resume remain explicit.

## Risks / Trade-offs
The operator trusts adapter code, reported identities and usage. A fresh reviewer process cannot prove model independence. Keep raw logs and credentials out of checkpoints. Treat summaries as private. Use a new name after an ambiguous launch, changed plan or terminal failure.
