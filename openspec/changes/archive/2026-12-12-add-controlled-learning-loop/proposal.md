## Why

Review findings, failed checks and human corrections recur across changes. Section 3 of docs/agent-factory-plan.md calls for turning repeated observations into reviewable lessons while keeping people in control of activation.

## What Changes

- Add an explicit offline CLI to group curated incidents, show evidence and draft scoped advisory rules.
- Flag duplicate and conflicting guidance against project knowledge and other rules.
- Verify human decisions outside the agent's authority and retain versioned history.

## Non-goals

No automatic enforcement, model calls, review routing, Quick hooks, registry writes or changes to evidence freshness.

## Acceptance criteria

- Two distinct analogous incidents produce one complete draft. Replaying either incident adds no votes.
- Only a human-authorized revision can become active. Rejection and disabling remain auditable.
- Quick completes without reading inputs, computing candidates or waiting on decisions.

## Capabilities

### New Capabilities

- `controlled-learning-loop` groups incidents and projects human-approved advisory rules.

### Modified Capabilities

## Impact

Extends the shared Node CLI and adds optional project data. Reuses report references and registry v1 validation. Existing clients, gates and restore stay unchanged. Human decisions require an isolated maintainer account.
