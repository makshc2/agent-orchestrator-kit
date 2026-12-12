## Why

Approved lessons currently remain advice. Teams need to measure how a deterministic check behaves on real changes before deciding whether new findings should stop a commit or CI job.

## What Changes

- Let the isolated maintainer bind an approved revision to a registered check in observe mode, then separately authorize enforcement after seeing counts.
- Compare added lines for local rules and baseline versus candidate files for architectural rules.
- Share one evaluator across manual CLI, the opt-in Git pre-commit hook and CI. Retire bindings on disable or replacement.

## Capabilities

### New Capabilities
- `rule-enforcement` covers protected bindings, observation, scope, outcomes and integrations.

### Modified Capabilities

- `controlled-learning-loop` requires safe retirement before disable or replacement.
- `kit-ci-verify` adds an optional downstream rules job while preserving verify.

## Impact

Extends the Node CLI, learning ledger coordination, managed pre-commit script, kit CI, tests and README. Opt-in projects provision a read-only projection for local and CI readers. CI requires an isolated disposable self-hosted runner. Evaluator edits can bypass CI enforcement. No new package dependency.

## Non-goals

No generated executables, arbitrary commands, automatic promotion, dependent-module or project-wide analysis from factory plan section 4, client-specific callbacks, Quick step or remote policy service.

## Acceptance criteria

- Observe exposes counts without blocking. Only a separate authorized decision enables blocking.
- Old violations survive unrelated edits. A new scoped violation fails enforcement consistently across entry points.
- Disable restores prior behavior. Untrusted text and forged bindings cannot activate checks.
- Hook and CI expose unavailable inputs with exit 0 unless a confirmed enforced finding still requires exit 1.
