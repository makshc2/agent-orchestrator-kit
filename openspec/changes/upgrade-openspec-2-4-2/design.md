## Context

The current kit uses OpenSpec 1.4.1. A 2.4.2 trial found 90 warnings across 14 specs and earlier rejection of long MODIFIED descriptions.

## Goals / Non-Goals

Reproduce the new baseline in clean installs while preserving the kit's consumer-controlled validator selection and custom instructions. Leave historical archives intact.

## Decisions

- Use an exact devDependency with npm ci. Keep the kit runtime separate from the CLI development prerequisite.
- Edit existing main descriptions directly because the new gate checks unchanged files too. Preserve headings, behavior and scenarios, split distinct behaviors and move examples into scenarios. Use deltas for changed runtime contracts at sync.
- Exercise delta rejection and projected main validation separately. Preserve severity handling for older consumer validators.

## Risks / Trade-offs

Compare requirements and scenarios against the prior revision to catch omissions. Keep generated skill customizations by editing their sources and regenerating only affected mirrors.

## Migration Plan

Install the pinned toolchain, migrate specs and CI, verify integrations and run strict checks and tests. Roll back the complete patch and run npm ci to restore the prior baseline.
