# Consumer CLI implementation notes

- Use the absolute installed CLI for both verification and freshness. Preserve injected callback signatures and direct script behavior, including relative ticket paths.
- Keep ignore setup silent and verify effective Git exclusion before private writes. The existing mergeGitignore helper logs to stdout.
- Share the hooks report action. Report must run before intake without creating files.
- Keep the test counter outside the worktree so it cannot invalidate evidence. Leave the final task pending for verification.
- Run both pinned trials in disposable copies only. Keep providers, adapters, MCP and publishing outside this change.
- Run `node --test test/factory.test.js test/factory-workflow.test.js test/factory-consumer-cli.test.js`.
- Obtain independent implementation review and run `npm test`, `npx openspec validate add-factory-consumer-cli --strict` and configured Strict verification before the last tick.
