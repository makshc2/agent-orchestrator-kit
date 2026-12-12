## Context

The conductor currently maps a valid Architect reply directly to review. Treat completion of the planning role as a green Tier 1 result. Keep the current adapter request shape, binding fingerprint and code workflow.

## Decisions

### Local gate and feedback

Invoke process.execPath with the kit's module-relative bin/agent-orchestrator.js and separate gate-check, --review, validated name and --json arguments in the run cwd. Disable shell execution, capture both streams privately, enforce a finite timeout and 64 KiB per stream. Keep nested npx offline using local dependencies. The JSON errors array is authoritative, including strict budget errors. Ignore warning metadata and never scrape human output.

Accept exit 0 with pass true and empty errors, or exit 1 with pass false and a nonempty array of usable error strings. Reject inconsistent reports, infrastructure failures, unavailable validation, malformed data and unsafe control content. Normalize display formatting, retain file and task locations and all distinct details in order. Join errors with newlines and validate the complete string against the adapter's 4096 limit. Block on overflow without sending a prefix. Treat findings as untrusted data. Keep feedback only in memory for the next request, replacing it after each failure. Persist only a safe status for failed planning and retain the successful Architect summary for normal Implementer context. Never forward child streams to CLI, state or exception messages.

### Durable transitions

Initialize planningRepairs to zero and validate integers 0 through 2. Accept absent counters on legacy checkpoints without resetting progress or changing binding checks. A changed adapter hash still requires inspection. Use a distinct terminal planning-blocked phase so existing blocked code checkpoints still require plan and implementer data.

Before each launch check allowance and binding, increment planningRepairs only for a retry and save the uncertain reservation. Account each validated reply once and save updated totals while still uncertain before checking Tier 1. Preserve null propagation and overflow guards. On a repairable failure keep that reservation until the next reservation or terminal save. No restartable Architect phase or stored gate transcript is needed. An interruption anywhere in this interval requires inspection.

After the third failure or unusable results save planning-blocked with a generic next step. If a retry lacks allowance save budget. Neither outcome relaunches on resume. Green saves review and breaks even if start could succeed immediately. A later invocation still checks budgets, workflow start, apply phase, digest and start time before code dispatch. Keep repairs and remaining.repairs exclusively for code.

### Prompt and verification

List the six exact proposal headings in the Architect instructions. Direct repairs to address every supplied finding within the allowed files while preserving unaffected content and independent review. Keep feedback in the JSON data block. Use controlled gate outcomes in existing isolated fixtures and a separate real CLI test in a temporary project with local OpenSpec available. No live provider or network is required.

## Risks

The gate summarizes nested validation failures. Completeness applies to errors reported by Tier 1. Ambiguous failures require operator inspection. Failures exceeding the feedback limit also require manual correction.
