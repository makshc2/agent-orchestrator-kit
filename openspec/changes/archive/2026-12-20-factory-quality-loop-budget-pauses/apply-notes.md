# Apply notes: factory-quality-loop-budget-pauses

- Apply strictly in order: groups 1, 2, 3, 4, 5 (3 may precede 2; 4 is independent). Run each group's Done-when commands before the next group. No release and no archive before task 5.1.
- Budget-only applies to NEW automatic prompt tasks only: policy `{ budgetOnly: true, checks }`. Numeric policies, direct `factory run` and old checkpoints keep their allowances and stops unchanged.
- UNBOUNDED = 2 ** 52 never appears in status, live or result JSON (maps to null). Only the provider request keeps the number (task 1.3 pins it). Grep outputs for "4503599627".
- Final Reviewer approval with an overrun or no cost is accepted and goes to verification (MODIFIED Completion checks). Only an unknown cost under a Codex phase schedule keeps the terminal stop. Non-approving replies pause.
- Code no-progress and unchanged plan: `stalled` with no paid call. A second unusable code review reply: blocked with the reply reason, each continue is one new paid ask. Plan review keeps 'Check plan revision'.
- Verify attempts are IN this change (task 1.6): budget-only = workflow `prompt.automation.budgetOnly`; never `exhausted` by attempt count; three identical failure signatures stop as `stalled`. In fixture 'verify-same' the Implementer MUST write different code each round, or the code guard stops first.
- A failure with no diagnostic (resume verify, non-TAP output) has no verify guard: bounded by ceiling and code guard only (accepted in design Risks).
- Never MODIFY "Independent approval boundary" (task-021ec639794 already does). Do not edit the three other open changes.
- Do not touch: the Strict analysis stage stop, login, hold, binding and uncertain-call stops, the protected learning decision, the two-changes threshold and `knowledge.json` injection.
- The raise handler returns a refusal result with a code, not a thrown error. `originalLimits` and the binding hash stay untouched.
- New template sections go BEFORE "## Ongoing corrections"; the text after it must contain no "factory prompt --".
- README release banner and CHANGELOG are not edited here. tasks.md is near its 60 KB budget: do not grow it.
- 12 of 24 tasks edit scripts/factory-agents.mjs: keep each task's diff small and run its tests.
- Decided by the user on 2026-12-19: verify attempts join, forecast floor of 1, two learning questions.
- Verification: `node --test <files of the task>`, `./node_modules/.bin/openspec validate factory-quality-loop-budget-pauses --strict`, `npm pack --dry-run --json` (lists scripts/factory-ceiling.mjs), `npm test` (about 4 min, run detached).
