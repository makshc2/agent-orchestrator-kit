# Spec Review

**Change:** add-codex-client
**Date:** 2026-12-08
**Verdict:** APPROVE

## Checklist summary

- Proposal ✓ — what/why, Non-goals, and acceptance criteria match design and tasks (one-sentence rule with kept literals, Codex window and growth-only dedup, `Design: none`, Cursor/Claude/Amp unchanged).
- Design ✓ — every behaviour has a delta requirement or scenario: owned-sync targets and removal, `openai.yaml`, `status` drift line, one-sentence rule, window and dedup, resolved-client and leftover selection, cached-input estimate, `mcp-setup` browser plus detected VCS, memory-table replace.
- Tasks ✓ — each task is executable from Files/Do/Done-when alone. Line anchors checked against the repo and they exist. They are bin/agent-orchestrator.js 1137, 1188, 1196, 2060, 2157, 2167, 2249, 2460, 2499, 2889, 2894, 2961, 2965, 2967, 4215, 4502, 4513, 4747 and 5382. Also bin/spend-collect.js 11, 83, 117, 868 and 927; owned-sync.js 13, 24, 25, 113, 181 and 251; install.js 477 and 567; test/instruction-text-consistency.test.js:49 and test/fix-next-session-prompt.test.js:252.
- Delta specs ✓ — `codex-client`, `change-metrics`, `agentic-factory-roadmap`, `optional-mcp-setup` and `lean-archive` match design and tasks. No conflict with `pipeline-subagents` (lines 33 and 270) or the other main specs.
- Main specs ✓ — no conflicts found. `pipeline-subagents` stays unmodified. Its trigger clauses survive the `. ` to `; ` join, and no current description contains `CRITICAL` or `MUST NOT`.
- Scope ✓ — no creep versus Non-goals. Neither `~/.codex/prompts` nor a legacy fallback is added, and `HARD STOP` is kept. Cursor, Claude and Amp spend and command paths are not touched.
- Stack: `.agents/orchestrator.yaml` is absent at the kit root (not an install), so no Vue 3 items apply.

## Notes

Non-blocking. These go to apply-notes.md.

- Task 3.1 growth scaling: persist builds a fresh session with empty `sourceTotals`, so `compactCollectedDelta` (agent-orchestrator.js:2239) pushes the full source. The Codex growth rule needs a Codex-only step that uses `existingSourceTotals[id]` as `previous`. That step must also scale `cacheReadTokens`, which is not in the shared field list. The task states both constraints, but the code site is the implementer's call.
- Task 5.2 Done-when requires a version above 0.144.5 in the README from the Codex changelog. That needs a lookup at apply time. If it is unavailable, stop and ask. Do not guess the version.
- The `. ` to `; ` join can turn `e.g. ` or `i.e. ` into an odd `;` join. Check each parsed description after the edit. No such case was found in the current templates.
- The pre-existing `Do NOT use to ...` wording (not `Do NOT use for`) in most subagents is outside this change.

## Previous findings

- Required 1 (one-sentence description rule vs `pipeline-subagents` and pinned tests): resolved. The `codex-client` requirement "Skill descriptions are one sentence" defines the check as no period followed by whitespace and a letter. It keeps `Do NOT use` per subagent, the `code-reviewer` and `session-handoff` literals, and `spec-archiver` `Use ONLY when`. Tasks 2.1 and 6.1 name `test/instruction-text-consistency.test.js` and `test/fix-next-session-prompt.test.js`. No `pipeline-subagents` delta is needed.
- Required 2 (Codex window and dedup semantics, resolved-client and leftover sites, scenario tests): resolved. The `change-metrics` requirement "Codex rollout window and cumulative upgrade" and design "Spend" define the last-`token_count` top-level `timestamp` window and growth-only dedup over `existingSourceTotals`. Task 3.1 names the anchors (2889, 2961, 2460, 868, 927). It also assigns five `codex rollout` tests that map one-to-one to delta scenarios (lines 241, 518, 589, 640, 142).
- Former fix-during-apply items (owned-sync `all` including codex, unknown target stays cursor/claude/amp, `opsx-*` removal not client-gated, `.codex/agents` removal only when codex is active, `openai.yaml`, `status` drift line, `mcp-setup` rule, estimator formula, four-client help strings and scenario titles): resolved. All are now in the design, the delta specs, and tasks 2.1, 2.2, 3.1, 5.1 and 5.2.
