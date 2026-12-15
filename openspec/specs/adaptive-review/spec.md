## Purpose

Requirements for adaptive-review, introduced by change add-adaptive-review. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Advisory depth

The repository experiment SHALL recommend Quick, Standard or Strict using requirement count and actual changed paths, exposing reasons and a digest binding both commits and requirements.

#### Scenario: Large contract
- **WHEN** three requirements accompany one changed file
- **THEN** recommend Strict and identify the requirement count

#### Scenario: Broad diff
- **WHEN** five paths change for one requirement
- **THEN** recommend Strict and identify the file count

### Requirement: Comparable reviews

Comparison SHALL require distinct baseline, requirements and architecture reviewers on the same snapshot. Report deduplicated confirmed incremental findings and costs with unknown values preserved. The experiment MUST leave review.md untouched.

#### Scenario: Drift
- **WHEN** one review references another snapshot
- **THEN** reject comparison

#### Scenario: Overlap
- **WHEN** both specialists identify the same confirmed issue absent from baseline
- **THEN** count one incremental issue

### Requirement: Reconciliation

A failed mandatory test MUST block regardless of review agreement. Disputes, unknown test status and exhausted budget SHALL request human review even alongside a blocker.

#### Scenario: Failed test and exhausted budget
- **WHEN** all reviewers report no findings but tests fail and budget is exhausted
- **THEN** report both blocked and human review required

### Requirement: Snapshot-bound manual telemetry

Manual `compare` SHALL optionally accept a closed `telemetry` object containing the current snapshot, baseline, requirements, architecture and consolidation. Each reviewer supplies tokens and durationMs and uses costUsd from its existing review. Consolidation supplies all three measurements. The experiment MUST preserve review independence, existing fields and decisions.

#### Scenario: Original input
- **WHEN** telemetry is omitted
- **THEN** the complete original output is byte-identical and no new review runs

#### Scenario: Input validation
- **WHEN** the snapshot is stale, a field is missing or extra, a reviewer supplies a second cost or a row is duplicated under another key
- **THEN** reject the comparison with nonzero exit and no partial output
- **WHEN** a non-null measurement is negative, tokens or durationMs are not safe integers, or a cost is not finite
- **THEN** reject the comparison

### Requirement: Additional review effort

When supplied, output telemetry SHALL include the snapshot, all four rows with costs and an `additional` row summing requirements, architecture and consolidation only. Each measure SHALL sum independently, returning null when any of its three inputs is null. Unsafe integer sums and nonfinite known cost sums MUST fail.

#### Scenario: Concurrent specialists
- **WHEN** the three extra rows use 10, 20 and 5 tokens, 40, 30 and 10 ms and 1, 2 and 0.5 USD
- **THEN** additional work totals 35 tokens, 80 ms and 3.5 USD even with overlap, and existing costUsd.specialists remains 3
- **AND** baseline is separate and blocked and humanRequired remain unchanged

#### Scenario: Partial measurements
- **WHEN** only consolidation cost is null
- **THEN** additional cost is null, tokens and duration remain measurable and a measured zero stays zero
- **WHEN** all token counts are known and their sum exceeds the safe integer range
- **THEN** reject the comparison without output
