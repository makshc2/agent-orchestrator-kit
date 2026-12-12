# Retrospective verification notes

- Preserve v1 bindings, import behavior and the closed registry. Upgrade readers before observing v2.
- Exclude whole Markdown files by final suffix. Keep .md.js eligible. Empty samples cannot initialize observation.
- Keep both lessons advisory. Leave ledger policy and active projections untouched.
- Include scripts/pilot-mvp.mjs in the change. Run with the six historical revisions available.
- Run `node --test test/rule*.test.js test/project-knowledge.test.js`.
- Run `node scripts/pilot-mvp.mjs`. Check 23 v1 findings, zero v2 findings, equal JS eligibility and no gaps.
- Separate replay duration from live evidence. Keep missing cost data unknown.
