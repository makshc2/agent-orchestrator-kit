## Context

Both Factory modules default to the kit root. Passing a consumer directory only to workflow leaves nested execution and freshness pointed at the kit. The package already includes the hooks report implementation.

## Goals / Non-Goals

Deliver one local workflow through the installed binary. Keep direct script callers, injected test doubles and existing state formats compatible. Exclude agent runners, external providers and Phase 4.

## Decisions

- Package just the two workflow modules alongside bin. Delegate Commander actions to workflow to avoid a second state machine. Format Factory next steps at the installed boundary so script output and semantic opsx actions remain usable.
- Capture invocation cwd and resolve the absolute package CLI from module location. Bind both to default execution and freshness callbacks, including gates, binding, verification and report. A project-relative binary would require a checkout and could run unrelated consumer code. Preserve defaults for direct scripts.
- Share the hooks report action to keep validation, output and errors consistent without intake or mutations. Establish Git exclusions before private writes, outside the reporting path. Keep existing consumer rules intact.

## Risks / Trade-offs

- A checkout can hide missing package files. Install a real tarball offline outside the fixture and test with a decoy project binary.
- Consumer checks can fail independently. Record baseline and changed results separately and exercise the green path with a deterministic fixture. Keep the two repository trials outside the automated suite.
