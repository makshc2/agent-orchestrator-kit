## Context

The installed package already contains the Factory CLI, evidence renderer and historical budget filter. The Browser probe rebuilds a two-field Codex entry, which loses environment forwarding. The manual comparison script knows review costs but cannot measure the extra work of reconciling findings.

## Goals / Non-Goals

Prepare one independent consumer trial. Keep the existing workflow, checks, spending policy, state, provider choices and manual review boundary. The trial and any release require later user decisions.

## Decisions

1. **Codex setup.** Generate the ordered names `PLAYWRIGHT_MCP_HEADLESS`, `PLAYWRIGHT_MCP_ISOLATED`, `PLAYWRIGHT_MCP_SANDBOX` in Browser `env_vars`. A static list lets the operator supply values without persisting secrets or changing defaults. Match only the original generated Browser header, command and args for migration. Preserve custom text and neighboring tables. Shared JSON server definitions stay unchanged.
2. **Browser evidence.** Validate each entire record from fresh packed setup and compare the isolated Browser-only copy with its source. Keep the real launcher and plain `codex app-server`. Run the free check offline inside bwrap. Only an explicit browser sandbox error permits one sandbox-off retry there. In its own temporary trusted Git project, Cursor Agent needs explicit Browser enablement before listing tools. Keep any compatibility fix local to the probe and test the observed output shape. Never grant host permissions or change clients to force a pass.
3. **Bounded follow-up.** Separate model calls from scripts and CI. Only the conductor, after free checks and per-client preflight, may use one fresh short request per eligible CLI outside the checkout. Use an unchanged verified record and launcher, temporary profiles, existing authentication, normal host sandbox and a disposable loopback page. Require actual Browser evidence, the matching page request and the exact hidden answer. Keep redacted observations, skip unsafe clients, report uncertainty and clean up. Local progress cannot establish four-client parity.
4. **CLI.** A Commander footer scopes guidance to run help. Make the renderer option default off and enable it only at the Factory Markdown call site. Group the resolved status counts so the underlying checks, hooks, JSON, flags and execution paths remain stable.
5. **Budget diagnosis.** Share the history scan and validation stages. Triage still excludes the current name and matches its requested tier and executors. Diagnosis includes the named workflow, uses its own sealed profile and checks all local candidate identities for duplicates before validating the observation. Inspect the project ledger index only after eligibility to catch cross-change disputes. Use the existing checked file readers. Return only `{status,tokens,difference}`. A duplicate identity takes precedence over a bad observation, and an invalid observation over ledger state. Only accepted records reveal tokens and only confirmed records have a measured difference of zero.
6. **Manual comparison.** Accept an optional closed `telemetry` object with the plan snapshot, `baseline`, `requirements`, `architecture` and `consolidation`. Role rows carry tokens and durationMs. Costs come from reviews, with costUsd supplied directly for consolidation. Echo the four rows with costs and add `additional` for requirements + architecture + consolidation. Calculate each field independently. A missing measurement expressed as null makes its sum null. Reject invalid inputs and overflowing known sums. This measures cumulative work even for concurrent roles. Keep legacy keys, cost semantics and decisions intact.
7. **Pilot procedure.** Use an unpublished tarball, a separate clean project, one authorized task and explicit operator limits. Capture results for user assessment before proposing release work. Keep repository-only instructions separate from packaged documentation.

## Risks / Trade-offs

- A user-managed Browser table can still lack forwarding. Document a manual merge and never overwrite custom settings.
- Client detection, authentication or tool policies can block a read. Preserve earlier evidence and distinguish missing proof from a demonstrated refusal.
- A missing ledger may qualify for history without independent confirmation. Explicit caps and a Reviewer reserve constrain dispatch between calls. A single call can exceed its balance, and actual cost can remain unknown.

## Migration Plan

Rerun `mcp-setup` on an opted-in project and restart the client. A backup of its original Browser table suffices to roll back that configuration. The local trial can discard its isolated package and project copy. There is no state migration.
