# Apply notes
- Use the checkout CLI via node bin/agent-orchestrator.js. Keep the published CLI, clients, CI and manual apply exceptions unchanged.
- Use verification timeoutMs up to 300000. Ignore run and hook state before starting.
- Run node --test test/factory.test.js with injected commands to avoid recursion.
- After 1.1 run node scripts/factory.mjs start improve-factory-verification. Disclose that bootstrap elapsed time excludes the initial edits.
- Preserve task text in the digest. Repeat both gates and check the verdict before accepting a matching run.
- Keep bind output private. A successful CLI exit can accompany failed tests. Inspect report checks for full scope and PASS, including after verifier errors.
- Count attempts including cache hits. Leave unknown interventions null.
- With 2.1 still pending run node scripts/factory.mjs verify improve-factory-verification and add --interventions N only if known. Record the result in handoff.
