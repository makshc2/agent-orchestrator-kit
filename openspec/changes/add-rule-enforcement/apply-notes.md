# Apply notes: add-rule-enforcement

Priority order, resolve while implementing (details in review.md ## Fix During Apply):
1. 3.2 tests need a seam: shim `npx` on PATH to the repo CLI and inject the fixture projection via a test-only NODE_OPTIONS preload. NEVER add a production env/config override for the projection root.
2. Exit codes: malformed project slug or option-like value = usage error (nonzero, never echoed); missing, unknown or all-zero base = unavailable (exit 0). Same table in 3.1 and 3.2 tests.
3. Define added lines as a line-multiset difference (after minus before, CR stripped) in 1.1/1.2 and test it.
4. 1.1: name the scope-path parameter; the 256 cap counts raw records. 1.2: import forms = import-from, side-effect import, export-from; not require or dynamic import.
5. 2.2: approved path comes from the active draft scope in the ledger.

Do NOT touch: templates/.github/workflows/agent-verify.yml (main spec), the `verify` job steps or runs-on, existing learning scan/list behavior, Quick paths. Keep learning modules lazy-loaded; `rules check` must not import learning-ledger.
Node 22 workflow vs Node 20 main spec is pre-existing; leave as is.
README 3.3 also needs: queued job without an aok-rules runner, trusted PR sources only on self-hosted runners, CI job exists only in the kit repo workflow (consumer template unchanged).

Verify: node --test test/rule-diff.test.js test/rule-checks.test.js test/rule-projection.test.js test/rule-decisions.test.js test/learning-ledger.test.js test/rules-cli.test.js test/rules-integrations.test.js; npm test; npx openspec validate --all --strict.
