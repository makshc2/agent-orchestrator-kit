## Why

Two local Standard runs reached human review using an adapter. The team still needs evidence that installed consumers can reproduce the safeguards behind the Phase 4 decision.

## What Changes

- Publish a repeatable offline runbook and sanitized results for Activity Watch and Agent Factory Control Plane.
- Compare installed behavior with phases 1–3 and identify gaps in Factory delivery.

## Capabilities

### New Capabilities

- `factory-consumer-readiness` defines evidence for evaluating two isolated consumers.

### Modified Capabilities

None.

## Impact

One documentation report linked from the cross-project pilot. All test mutations stay in disposable environments. No runtime, API or dependency changes.

## Non-goals

No platform launch, deployment, external calls, credentials, shared hooks, publishing, consumer repairs or roadmap changes.

## Acceptance criteria

- Exact commands reproduce installation, update, gate controls, client inventory, Git decisions and runtime checks against both pinned bases.
- The report distinguishes static, simulated, observed and blocked evidence, including Memory and installed Factory entry points.
- A recommendation cites remaining gaps and reserves Phase 4 for a separate decision.
