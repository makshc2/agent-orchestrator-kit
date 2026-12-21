## Why

OpenSpec 2.4.2 requires Node.js >=22.20.0 and flags long requirement descriptions in strict mode. Upgrading the kit requires a coordinated migration of the main specs and verification paths.

## What Changes

- Pin the CLI and lockfile, align CI runtimes and installation guidance.
- Migrate main requirements in place, preserving scenarios and behavior except the explicit runtime upgrade.
- Verify CLI, gates, skills and regression tests against the new validator.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `kit-ci-verify` — enforce the pinned development baseline and compatible runner.
- `gitlab-consumer-verify` — ship a compatible Node image.

## Impact

Kit contributors, CI, consumer templates, tests, documentation and live main specs.

## Non-goals

No automated consumer dependency upgrades, rewriting archived changes or relaxing strict validation.

## Acceptance criteria

A clean npm install resolves 2.4.2. All live specs and the change pass strict validation, the review gate and full suite pass, and supported CI runtimes meet the CLI minimum.
