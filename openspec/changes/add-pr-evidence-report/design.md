## Context

The shared CLI runs a bound verifier (`bin/agent-orchestrator.js:5502`). Evidence keys distinguish the base command, actual command and scope (`bin/hooks/workflow/evidence.js:62`). A skipped run has no input digest (lines 158–172). Recorded executions carry pre/post digests (lines 211–230). Quick already defines a single session for one behaviour in 1–3 files (`templates/.agents/commands/opsx-quick.md:12–40`).

## Goals / Non-Goals

Give reviewers a reproducible local snapshot and explicit coverage gaps. Keep quick, manual testing exceptions, completion policy and session metrics independent. No automatic check execution or remote integration.

## Decisions

1. Use an opt-in `hooks report --change <name> [--input <file>] [--json]` in the project root. Resolve only an active local change. Read scoped verification records without creating state or using backup successes. Render stdout from one v1 model. Persisting reports in the worktree could invalidate the next fingerprint.
2. Extend fingerprint use to reporting by recomputing the verifier digest with the same options (`bin/hooks/workflow/fingerprint.js:88`). Identify each check by its evidence key. Compare the current command digest and stable input digests, retaining original status and scope even on drift. Never merge narrowed successes into a full pass. Derive a separate report fingerprint from sorted check identities and results, current input digest, requirement and task identifiers and normalized supplemental data. A finding edit changes the report independently of test status when supplied outside the worktree.
3. Avoid interpreting prose as a review verdict. Optional reviewer-authored JSON outside the worktree supplies `{version:1, change, links:[{requirement,task,check}], findings:[{id,severity,state,summary}]}`. Resolve requirements by capability plus heading and tasks by checkbox ID. Links are assertions of relevance, not proof of semantic correctness. Report current linked passes separately from missing or stale evidence.
4. Derive per-status check counts, open findings by severity and linked-pass coverage on demand. Repeated exports cannot double-count sessions. Time-to-PR and escaped defects require external events beyond this local snapshot.
5. Quick adds one line to Done, e.g. `quality: quick review=APPROVE build=PASS lint=PASS tests=PASS scope=narrowed`. The conductor uses results already in context, including manual runs. This dated-by-session snapshot is separate from current checks. Export it only when explicitly marked in the latest handoff. Tag mode quick from that marker, full from an explicit full marker, unknown otherwise. Use the same line with full for standard apply. Keep the canonical role and tests line unchanged. No parser runs during handoff or archive.

## Risks / Trade-offs

- Manual tests may have no hook record. Expose missing evidence and leave the existing manual path usable.
- Local records can include sensitive diagnostics. Allowlist output fields, escape Markdown and document that reviewer summaries are public-facing.
- Large trees increase fingerprint cost. Compute once per explicit report and keep the operation out of quick.

## Migration Plan

Ship the command and docs together. Old changes need no backfill. Reverting the command leaves their files intact.
