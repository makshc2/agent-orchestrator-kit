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
