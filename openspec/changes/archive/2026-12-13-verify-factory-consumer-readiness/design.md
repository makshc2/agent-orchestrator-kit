## Context

The earlier pilot used worktrees and a local adapter. Shared hooks and source-relative commands would confound an installed-package test.

## Goals / Non-Goals

Produce one Ukrainian operator guide with runnable shell commands and compact per-project evidence. Keep existing runtime behavior and all source repositories intact apart from planned kit documentation and planning artifacts.

## Decisions

- Clone locally with independent Git metadata and objects. Isolate home, Git configuration and hooks. Use a synthetic host-matched origin for static discovery, then a private local bare upstream for handoff. No network access or copied credentials.
- Pack once and install offline. A temporary npm prefix inside the sandbox can isolate unrelated consumer dependencies. Record that boundary and prove which binary and working directory each command uses. Run the supported update against the tracked installation.
- Compare actual Git commits using equivalent staged fixtures. Distinguish initial wiring from explicitly enabled hooks. Preserve return codes and verify HEAD movement to exclude unrelated failures.
- Compare client configuration and synced artifacts with Git evidence and simulated cloud outcomes. Record unavailable live Memory or MCP checks separately. Inspect package contents before attempting Factory operations to avoid falling back to kit sources.

## Risks / Trade-offs

- Cache misses or missing commands → record the failing step and affected checks, continue independent probes.
- Synthetic inputs limit inference → keep expected behavior, actual outcomes and untested live integrations separate. Require a fresh decision before any platform work.
- Private logs → publish only sanitized counts, codes and relevant reasons. Remove disposable roots after recording evidence.
