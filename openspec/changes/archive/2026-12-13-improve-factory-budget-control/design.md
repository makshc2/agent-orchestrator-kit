## Context

Codex CLI 0.177.3 exposes JSONL. The adapter reads turn.completed usage after execution and has no reliable running cost or token counter.

## Goals / Non-Goals

Protect a share for review at dispatch. Preserve independent review, repair counts and uncertainty handling. No guessed streaming meter or forced cancellation.

## Decisions

Normalize optional roles and reviewerReserve in stable order for binding. Each accepts positive safe token or microdollar caps per meter. A reserve needs a corresponding global cap and must fit it and any explicit Reviewer cap. Reject empty maps, arrays and unexpected keys.

For each meter take the minimum applicable role and global balance. For non-review global balances subtract max(0, reserve minus Reviewer spend). A single shared reserve avoids replenishment on repair. A role cap can stand alone.

Count reservations before launch. Sum valid replies including failed planning checks. Persist known usage even if a verdict is invalid. Unknown propagates independently per meter and scope. Uncertain attempts remain distinguishable from confirmed usage. Keep old checkpoints without role data usable under old configuration with breakdown unavailable.

## Risks / Trade-offs

A call can consume the reserve before the next check. Record actuals and stop on excess, including at approval. Only a reliable provider counter or enforced cap could support earlier intervention. External reviews are outside these totals.

For every valid Architect reply, run Tier 1 before applying the completion decision. A budget violation takes precedence over the check outcome. Green plans within allowance still need independent approval before implementation.
