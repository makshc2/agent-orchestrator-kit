## Context
The previous comparison identified divergent verdict parsing and a gap before the verifier fingerprints its inputs.

## Goals / Non-Goals
Keep the gate authoritative and only accept evidence against the started plan. Preserve the single-operator workflow.

## Decisions
Extract shared verdict matching without changing the CLI grammar. Re-read the same digest inputs after hooks report. Fail closed on changed or unreadable inputs and save failed attempts against the original run. Review the fix in a disposable Git copy to isolate it from pilot reporting.

## Risks / Trade-offs
Endpoint checks cannot detect transient edits reverted before recheck or edits after it. Review independence is procedural. A single follow-up does not establish cost effectiveness.
