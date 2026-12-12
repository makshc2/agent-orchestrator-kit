## Context
The kit already has review gates and a fingerprinted verification store. Its own checkout lacks a configured command.

## Goals / Non-Goals
Exercise the existing machinery for Standard changes without altering generated clients or consumer semantics.

## Decisions
- A kit-only start/verify script checks both gates and the actual verdict. Bind a run to a digest of planning and review files with task completion marks normalized. Use a single local operator per change. Begin this bootstrap change with the existing manual gates before edits, then exercise start once available.
- Use explicit verification before the final task tick. Run repository tests serially through the hook, then query current evidence even after failure. Reuse existing caching. Keep timing and counters in ignored state so bookkeeping cannot invalidate tests.
- Count repeat verification attempts, including cache hits, separately from actual test executions. Accept an optional cumulative user intervention count.

## Risks / Trade-offs
Local records support coordination, not tamper resistance. Elapsed time includes pauses. Fresh start after plan changes resets the sample. Input edits after verification can stale the snapshot.
