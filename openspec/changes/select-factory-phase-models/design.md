## Context

Prompt intake selects executors before forecasting. Quick reserves in workflow state. Standard and Strict also bind an agent checkpoint. Three parallel analyses share one Architect reservation and synthesis has its own. The current adapter derives model arguments from the presence of a monetary limit. Selection needs to work independently of budget mode.

## Goals / Non-Goals

Make a phase selection reproducible from approval through reporting. Keep task triage, provider choice, analysis eligibility, repair limits and human approval points intact.

## Decisions

### 1. Select after routing

Package a versioned policy with ordered exact IDs and supported low, medium and high effort. The installed Codex catalog lists all three efforts for these visible models, and each has a matching entry in bin/openai-cost-estimate.js. Use the following preference order within each family.

| Family | Exact IDs in preference order |
| --- | --- |
| Luna | gpt-6-luna, gpt-5.6-luna |
| Terra | gpt-6.1-terra |
| Sol | gpt-6.2-sol, gpt-6.1-sol, gpt-6-sol |
| Astra | gpt-6.3-astra, gpt-6.2-astra, gpt-6-astra |

Read only selection metadata from models_cache.json under CODEX_HOME or ~/.codex. When present, intersect the versioned pairs with listed slugs and supported_reasoning_levels[].effort. Exclude hidden or explicitly unsupported entries. An invalid or empty catalog cannot authorize a choice. If the file is absent, use documented bundled pairs and disclose that account access is unverified. Never execute a provider to preview. Require exact codexPricingFor rates independently. Session detection can still order providers. It cannot override phase policy.

Use triage recommendation, selected tier, high risk, sensitive paths and scope size. Strict, high risk or sensitive scope is elevated. Standard or multiple files otherwise means ordinary. A remaining simple Quick task has one file. Direct runs use saved tier and available intake signals.

| Codex phase | Simple | Ordinary | Elevated |
| --- | --- | --- | --- |
| Quick | Luna low | Terra medium | Sol high |
| Architect and Implementer | Terra medium | Terra medium | Astra high |
| Independent analysis slots 1–3 | — | — | Sol high |
| Synthesis | — | — | Astra high |
| Planning corrections, implementation fixes, Reviewer and re-review | Sol high | Sol high | Astra high |

Prefer Astra for difficult decisions and Sol for parallel exploration. Try families in order Luna/Terra/Sol/Astra for economy, Terra/Sol/Astra/Luna for balanced work, Sol/Astra/Terra for strong work and Astra/Sol/Terra for elevated decisions. Keep the requested effort. Pick the first qualified pair before approval and explain the phase, trigger and any fallback with fixed localized reason codes. Block the affected phase if no candidate qualifies. Never substitute after approval. Derive phases from explicit slot index, synthesis state, pending planning feedback, repair counters and review position. An authorized retry reuses its phase entry.

### 2. Quote alternatives before consent

Construct ordered rows containing phase, role, provider, maximum occurrences, forecast input/output per occurrence and, for Codex, model, effort, reason code and frozen input/cache/output rates. Include policy version and normalized complexity inputs. Keep existing non-Codex formulas and the non-Codex-only path.

For each Codex role round its share of the token target up to a whole token. Quick uses 100%, otherwise Architect, Implementer and Reviewer use 25%, 55% and 20%. Give each of the two planning corrections and each permitted fix and re-review a quarter of that role's initial rounded volume, rounded up separately. Enhanced Strict replaces initial planning with three full Architect volumes plus a full synthesis volume. Keep corrections once. For every occurrence round 15% of its volume up for output and use the rest as input. These allowances do not increase call limits.

Price each Codex occurrence with codexCostMicros without cache discounts, sum safe integer micros by role, round each role up to cents once and add displayed roles for the forecast and ceiling comparison. Enhanced minus baseline includes the synthesis price difference. Preserve unclear-scope handling. If only the optional quote fails, explain why, drop stale enhanced consent and present ordinary Strict for new confirmation without dispatch.

Expose both schedules in the offer and the chosen schedule in the preview, including over-budget output. Keep chat instructions and CLI messages consistent on pairs, reasons, token volumes, allowances, rates and the increment. Ask separately for a 3+1 decision and later approval of the selected preview, including in auto mode.

### 3. Freeze and validate

Bind both alternatives to the offer digest and the selected rows, decision, limits and routes to final confirmation. Recompute before acceptance including after design capture. Store the selected plan inside workflow prompt data and bind its digest into the agent checkpoint or Quick reservation before dispatch. Extend closed prompt and analysis consent validators together. For direct built-in Codex runs freeze at explicit launch in the agent binding even without a monetary limit or task budget. Custom adapters retain their contract.

Validate exact fields, phase coverage, order, counts, allowed pairs, rates, decision and cross-record bindings before reservation and on resume. Use versioned readers and frozen rates through catalog, session and configuration changes. Reject damaged, stripped, conflicting or unknown versions. Keep interrupted Quick and analysis reservations non-replayable.

Read genuine legacy records in their original format, including unpriced calls. Resume only with the original binding computation and matching inputs. Retain route map, router and bundled adapter hashes, direct adapter path and bytes, and enhanced coordinator and binary identity where bound. If an upgrade changed bound code, status remains readable and continuation blocks before dispatch. Never rewrite a digest, drop identity checks or reconstruct a legacy selection from current defaults.

### 4. Dispatch and reconcile

Pass the validated pair only to built-in Codex. Distribute slot-specific requests via coordinator stdin. Add paired fields to closed request validation, keeping legacy model-only requests separate. Supply one --model argument and one -c argument with a TOML-quoted model_reasoning_effort value via argv. Preserve read-only analysis and review, approval settings and isolation. Missing optional identity fields alone do not invalidate valid usage.

Only a paired Reviewer with --defer-verdict, successful codex exec, valid completed telemetry and invalid answer file may return split usage on CODEX_RESPONSE_EXIT. Emit a closed object with tokens, inputTokens, outputTokens, optional cacheReadTokens and null costMicros. Require safe nonnegative integers, total equal to input plus output and cache at most input. The router validates again and returns usageOnly. Absent cache uses the existing zero discount convention. The legacy deferred Reviewer keeps tokens and null costMicros only. Other answer-file failures emit no counters. Preserve the separate in-process analysis usageOnly path.

For paired usageOnly reviews charge the frozen-rate estimate exactly once. Persist budget on an exceeded allowance or unknown capped meter, otherwise uncertain with the reservation. Never accept, repair or replay the review. Contradictory model, effort or usage invalidates the telemetry. Emit no counters or invented charge, keep the reservation uncertain and retain existing batch stop rules for unusable analysis evidence.

Attach phase and occurrence to Quick, each batch item and each ordinary charge, including direct runs without a task budget. Retain input, output and cached counts for validation. Sum the three items once into the batch charge. Keep synthesis separate. Derive model and role totals from the same calls. Recompute Codex estimates from frozen rates even when a provider supplies a cost. Preserve microdollar precision, pending and unknown states, known partial evidence and budget-stop precedence. Validate charge order and totals before continuation.

### 5. Report from approved state

Project bounded, validated Codex catalog selections, fixed reasons and forecast versus incurred amounts from prompt, quickCall and agent state. Pass the projection through status text and JSON, status --live and watch --live. Include it in the watch signature. Quick needs neither an event journal nor a task budget. Preserve live process proof and existing journal schema. Keep other provider models, arbitrary strings, session data, raw content and paths out of this projection.

## Risks / Trade-offs

Correction allowances may raise quotes. Label them separately from actual usage. Account access can differ from local catalog evidence. Surface launch failures without substitution. Versioned readers add maintenance cost but avoid rewriting approved history.

## Migration Plan

Ship readers, writers, packaged selector, commands and adapter together. Exercise unchanged and changed legacy bindings and installed CLI tests before release. Finish bound runs with their matching installation when possible. On rollback stop creating new plans and retain a compatible reader for in-flight runs. Never downgrade checkpoints by removing fields.
