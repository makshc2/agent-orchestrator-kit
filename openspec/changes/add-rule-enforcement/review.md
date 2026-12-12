# Spec Review

**Change:** add-rule-enforcement
**Date:** 2026-12-12
**Verdict:** APPROVE

Re-review. Both prior blockers and every prior Major and Minor were rechecked against the revised artifacts.

## Checklist

- ✓ proposal ↔ design ↔ tasks consistency: gap semantics (D5: 8 KiB argv, 5 s, 1 MiB per stream, 256 records, 16 MiB, enumerated gap causes), mixed finding plus gap outcome, outcome vocabulary (3.1), CI runner and mount (D6, 3.2, kit-ci-verify delta) and retirement now read the same in proposal, design, tasks and deltas. Proposal Modified Capabilities now lists both touched capabilities and both deltas exist.
- ✓ Delta specs cover all design behavior: protected observation, separate enforcement, retirement, scoped findings, eligible samples, bounded evaluation, findings alongside gaps, visible integration gaps, hostile configuration, optional rules job, CI advisory limit, ledger retirement ordering and failure paths.
- ✓ No conflicts with existing openspec/specs/: kit-ci-verify delta is ADDED only and keeps verify on ubuntu-latest with its fixed step order; the template workflow stays untouched (matches the main "Template workflow" requirement). controlled-learning-loop MODIFIED keeps both original scenarios and adds retirement ones. commit-review-gate: script still invokes `gate-check --staged` and is no-op extended only when AOK_RULE_PROJECT is set; smoke test only matches `/gate-check --staged/`. The Node 22 workflow vs Node 20 spec mismatch is pre-existing and not counted.
- ✓ No scope creep vs Non-goals (no generated executables, dependency or project-wide analysis, automatic promotion, client callbacks, Quick step or remote service). The plan section 4 narrowing to file scope is now declared in proposal Non-goals and README task 3.3.
- ✓ Task self-sufficiency: all seven tasks are executable from Files/Do/Done-when; remaining ambiguities are guessable within the contract and are listed in Fix During Apply.

Focus items:
- Protected read-only projection: ✓ root-owned ancestors, owner/mode/link/size/schema checks, forged checkout copy ignored (spec Invalid inputs, 2.1). Missing projection is `unavailable`, visible, exit 0, in CLI, hook and CI.
- Runner availability: the `rules` job needs a runner labeled aok-rules. Without one it queues (design Risks, README 3.3) and does not affect verify. Acceptable as an opt-in operational prerequisite; see Minor 1.
- Baseline isolation, retirement ordering, injection safety: ✓ (staged = HEAD to index, CI = event base to HEAD, no stored base; removal before decision with recoverable failure order; quoted env only).

## Findings

### Blocker

None.

### Major

1. Subprocess test seam for 3.2 (tasks.md 3.2 Done-when "enforced finding plus gap (both visible, 1)"). The hook and the extracted CI command run the real evaluator as a subprocess, which reads only /var/lib/agent-orchestrator-rules/<slug>/rules.json under root-owned ancestors; the hook also calls `npx agent-orchestrator-kit`, which a fixture repo cannot resolve offline. No seam is stated. The production code must not gain an env or config override for the projection root (it would contradict spec "Invalid inputs"). Fix in apply: shim `npx` on PATH to `node <repo>/bin/agent-orchestrator.js` and inject the fixture projection through a test-only preload (for example `NODE_OPTIONS=--import <test file>` patching fs and getuid), or cover the 1-exit case in-process in rules-cli and keep subprocess cases to absent mount, zero base and hostile values. Add a test asserting no production env override exists.
2. Exit code for malformed values is undefined (spec Hostile configuration, tasks 3.1/3.2). Spec says the evaluator "rejects" a hostile project or base, while Invalid inputs says an unavailable base exits 0 and 3.1 says "validate ... before use" without a status. Decide in apply and test: malformed project slug or option-like value is a usage error (nonzero, no echo); well-formed but missing, unknown or all-zero base is `unavailable` (exit 0). Make 3.1 and 3.2 tests assert the same table.
3. "Added lines" algorithm unspecified (1.1, 1.2). Without an external diff, the implementer must define it. Use a line-multiset difference of after minus before, after stripping a trailing CR, and document it, so a duplicated or moved old violation behaves predictably (a duplicate offending line counts once as new). Add a test for the choice.

### Minor

1. Queued-runner behavior is only in design Risks and README, not in the kit-ci-verify delta. Optionally add one sentence in README that a configured variable with no aok-rules runner leaves the job queued without affecting verify.
2. Fork PRs on a self-hosted runner execute PR code (`npm ci --ignore-scripts`, then the checkout CLI). README 3.3 should say to enable the variable only for trusted PR sources or private repositories, in addition to the disposable no-secrets VM.
3. The `rules` job exists only in the kit repo's own workflow; the consumer template stays unchanged (main spec). README 3.3 should state this so consumers do not expect a CI job from `init`.
4. 1.1 does not name the scope-path parameter or whether the 256-record cap counts raw records or only in-scope ones. State both (recommended: cap raw records, as the design says) and cover them in the limit tests.
5. 1.2 "static one-line import specifiers" does not enumerate forms. Define: `import ... from '...'`, side-effect `import '...'`, `export ... from '...'`; exclude `require` and dynamic `import()`. Add test cases.
6. 2.2 says "approved path" without its source; take it from the active draft's scope in the ledger.
7. Spec Boundaries does not list entry into scope as creation (design D5 and 1.1 do); add it to the 1.1 tests.

## Required Before Apply

None. No blockers remain.

## Fix During Apply

- Resolve Major 1 (test seam) before writing 3.2 tests; no production override.
- Resolve Major 2 (exit-code table for malformed vs unavailable inputs) in 3.1 and align 3.2.
- Resolve Major 3 (added-line algorithm) in 1.1 and 1.2 with a test.
- README 3.3: queued-runner note, trusted-PR-source warning, consumer template unchanged (Minor 1 to 3).
- 1.1/1.2 tests: scope parameter, record-cap counting, import forms, entry into scope as creation (Minor 4, 5, 7). 2.2: path from draft scope (Minor 6).

## Task verdicts

1.1 | ✓ | executable; bounds, gaps and records defined; fix scope parameter and added-line algorithm in apply
1.2 | ✓ | executable; eligibility defined per check; enumerate import forms in apply
2.1 | ✓ | fully specified schema, ownership, modes and injected-fs fixtures
2.2 | ✓ | executable; test file now in Files, failure ordering and peers covered
3.1 | ✓ | outcomes, mixed gap and finding, redaction defined; settle exit code for malformed values in apply
3.2 | ✓ | runner, labels, mount, step order and env-only wiring explicit; add a subprocess test seam in apply
3.3 | ✓ | executable from Do/Done-when; add three notes listed above

## Previous findings

1. Blocker 1 (gap semantics under-specified, fail-open invisible in hook and CI, mixed finding plus gap): resolved. Design D5 and spec "Bounded evaluation" define limits and gap causes; "Findings alongside gaps" fixes exit 1 for confirmed enforced findings beside gaps; "Visible integration gaps" scenario covers hook and CI; 3.2 Done-when runs missing projection, enforced plus gap and zero/missing base.
2. Blocker 2 (CI runner and kit-ci-verify conflict, absent projection behavior): resolved. kit-ci-verify delta (ADDED "Optional rules job") keeps verify on ubuntu-latest unchanged; 3.2 specifies the separate `rules` job, needs verify, labels, infrastructure-side mount, step order (checkout, setup-node, npm ci, CLI) and unavailable exit 0 on absent mount.
3. Major (evaluator trust in CI): resolved. Delta states CI is advisory against evaluator changes; design Risks and README task say so.
4. Major (eligible file undefined, outcome vocabulary): resolved. Spec "Eligible samples" and 1.2; 3.1 enumerates blocked, observed, unavailable, clean, skipped with precedence.
5. Major (learning disable/approve failure mode without MODIFIED delta): resolved. controlled-learning-loop delta added with unsafe-projection and ledger-failure scenarios; proposal lists the capability.
6. Major (injection Done-when in 3.2): resolved. Hostile project/base Done-when and spec scenario added (new Major 1 concerns only the test seam).
7. Minor (2.2 Files omitted learning-ledger test): resolved. Listed in 2.2 Files.
8. Minor (trusted maintainer clone absent from tasks): resolved. In 2.2 Do and README 3.3.
9. Minor (plan section 4 narrowing): resolved. Proposal Non-goals and README 3.3.
10. Minor (control characters in text output): resolved. 3.1 Do and Done-when require escaping.
