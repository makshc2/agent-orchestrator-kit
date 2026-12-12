# Spec Review

**Change:** add-controlled-learning-loop
**Date:** 2026-12-12
**Verdict:** APPROVE

## Checklist

- ✓ Consistency: proposal, design, tasks and decisions.md agree on curated incidents, explicit scan, maintainer-only decisions in an external ledger, and advisory-only output.
- ✓ Delta spec covers the design: drafts, collisions, authority (draft-only without isolation), replay and lifecycle, replacement. Lock, atomic rename and ledger layout are covered by tasks 2.1 and 2.2.
- ✓ Main specs: no conflict with project-knowledge-registry (read in full, reused read-only), pr-evidence-report, session-handoff, tiered-review or pipeline-subagents Quick requirements. No delta modifies an existing requirement.
- ✓ Scope: nothing beyond Non-goals. No enforcement, model calls, review routing, Quick hooks, registry writes or freshness changes appear in any task.
- ✓ Task self-sufficiency: all six tasks are executable from Files/Do/Done-when. Gaps are fixable within the contracts (see Fix During Apply). Referenced paths exist (bin/agent-orchestrator.js, bin/project-knowledge.js, README.md, test/) or are new files under existing directories. bin/ ships through package.json files.
- ✓ Vue 3 checks are inapplicable (no .agents/orchestrator.yaml, Node CLI).

Focus judged as requested:
1. Grouping of the two cases: consistent. The decision (manual references, separate run outside Quick) maps to optional openspec/learning.json plus the explicit `learning scan`. The threshold is two distinct source/ref pairs in one group, across kinds. This matches plan §3 and the acceptance "two analogous incidents form one draft; replay adds no votes" (spec scenarios One pattern, Insufficient evidence; task 1.2 Done-when).
2. Activation permissions: consistent across proposal (isolated maintainer account, protected log), design decisions 4-5, spec "Human decision authority", and tasks 2.1/2.2/3.1. Testable through injected fs fixtures (forged workspace/HOME, uid mismatch, unsafe modes, lock contention). Without isolation only `scan` without `--project` works; `list` and `decide` refuse.
3. Quick independence: no coupling. No task edits templates, the Quick command, restore, handoff, hooks or gates. The only shared-code edits are a new subcommand and helper exports in project-knowledge.js. The spec scenario "Quick isolation" and the 3.1 Done-when pin this.

## Findings (Blocker / Major / Minor)

### Blocker
none

### Major
- 3.1 Quick independence proof is under-specified. "Unchanged Quick completion" is a prompt flow, not a CLI. Use a measurable proxy: run the CLI commands Quick uses (restore, gate-check, knowledge) in a temp project with malformed openspec/learning.json and no ledger, and assert output and exit equal to a baseline without it. Also assert that learning modules are not loaded when other commands run (dynamic import; the existing knowledge import is static at the top of bin/agent-orchestrator.js).
- 1.1 The incident schema is not fully named. Field names and formats for the check fingerprint and failed check key are not given. Fix: use `fingerprint` (64 lowercase hex, same shape as hooks report reportFingerprint) and `check` (safe slug), required exactly when kind is check and rejected otherwise. Review and correction incidents carry their reference in `ref`.
- 1.1 The Do lists bin/project-knowledge.js but does not say what changes there. The safe/slug/closed/size/symlink helpers are private and readKnowledge is hardwired to knowledge.json. Export or generalize them without changing knowledge behavior.
- 2.1/3.1 `--project <slug>` forms a path under a protected root, but slug validation is not stated. Validate it with the registry slug rule before any path join.

### Minor
- Delta "Scoped collisions" says scan compares active advice, but scan without `--project` has no ledger access and compares only peers and registry. Task 3.1 already states this. Test the draft-only behavior.
- 1.2 and 2.2 mark bin/learning.js and bin/learning-ledger.js as `new file:` although the earlier tasks (1.1, 2.1) already create them. Extend the existing file.
- 2.2/3.1 do not say where decide reads the inputs: use the project root of the current directory, which is the protected checkout holding reviewed copies of openspec/learning.json and knowledge.json.
- 2.2 Behavior for unknown or surplus `--ack` ids is not stated. Reject ids that are not required by the current comparison.
- 3.1 The env-ignoring ledger root needs a function-parameter seam for tests. Tests call exported handlers in-process, never through env or CLI flags.
- Operational limit: the tool cannot detect an agent that shares the maintainer uid. The README must say that separation of accounts is an operational prerequisite.
- openspec/changes/explore-agent-factory is a second directory in changes (explore-only, no tasks, kept intentionally by an earlier commit). It does not affect this change.

## Required Before Apply

None.

## Task verdicts

1.1 | ✓ | Validation rules, size and symlink checks and negative tests are specified; field names for the check kind are fixed in Fix During Apply.
1.2 | ✓ | Grouping key, ordering, hashing, comparison rules and the proof tests are explicit.
2.1 | ✓ | Ledger location, permissions, lock, atomic write and fixtures are specified and testable without a real /var/lib directory.
2.2 | ✓ | Decision rules, exclusions, replay, disable without inputs and history folding have matching Done-when proofs.
3.1 | ✓ | Commands, flags, draft-only and refusal behavior are clear; the Quick proxy test is pinned in Fix During Apply.
3.2 | ✓ | README target exists; required examples and authority boundaries are listed.

## Fix During Apply

- 1.1 Name the check fields `fingerprint` (64 hex) and `check` (slug); require them only for kind check and reject them for other kinds. Export or generalize the shared helpers in bin/project-knowledge.js and keep test/project-knowledge.test.js passing unchanged.
- 2.1/3.1 Validate `--project` with the slug rule before building a path. Test traversal and uppercase values.
- 2.2 Read reviewed inputs from the current project root. Reject unknown or surplus `--ack` ids.
- 3.1 Prove Quick independence through the proxy described in Findings: baseline equality of restore, gate-check and knowledge with malformed learning.json, plus lazy loading of the learning modules.
- 3.2 State that account separation between agent and maintainer is a prerequisite the tool cannot verify.

## Previous findings

none — first review cycle
