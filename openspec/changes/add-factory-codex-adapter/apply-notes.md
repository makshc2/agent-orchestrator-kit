# Apply notes

- Keep the conductor, workflow gates, Quick and knowledge registry unchanged.
- Use CANONICAL_ROLE_TOKENS and validKnowledgePath. Handle absent tasks during planning and invalid knowledge without echoing input.
- Validate thread ID within 128 UTF-16 units. Reject unsafe usage sums and suppress raw child output on failures.
- Bound the final message file as well as child streams. Clean temporary files on failure.
- Explain that the current call can exceed remaining tokens and unknown cost blocks subsequent capped calls. Prefer description for synthetic tickets.
- Run `node --test test/factory-codex-adapter.test.js` with a fake CLI. Keep the real Reviewer pilot separate and synthetic.
- After independent code review, with 2.1 pending, run `node scripts/factory-workflow.mjs verify add-factory-codex-adapter --reviewed`.
- After full PASS and the final tick, run `node scripts/factory-workflow.mjs resume add-factory-codex-adapter` and check for human-pr.
