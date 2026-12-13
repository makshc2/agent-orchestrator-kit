# Consumer readiness

- Keep the Ukrainian guide and prior pilot link as the only documentation changes. Leave consumers, production files and roadmap untouched.
- Start the kit run after approval with `node scripts/factory-workflow.mjs start verify-factory-consumer-readiness`.
- Isolate environment, hooks and Git configuration. Use local file transport only and a credential-free offline cache. Skip npm pack lifecycle scripts to avoid prepack chmod.
- Resolve the installed binary from each clone, including inside the hook. Compare equivalent staged edits and verify HEAD and diagnostics.
- Separate client examples from active configuration. Compare a synthetic persisted decision with its local mirror without exposing private text.
- Replace synthetic origins before any push. Check the persisted runtime and upstream commit independently.
- Distinguish installed hooks report/verify from Factory workflow support. Keep source-based Strict checks in the kit only.
- Record blockers and clean up disposable roots. Verify originals remain unchanged.
- Run `npx --offline openspec validate verify-factory-consumer-readiness --strict`.
- After independent approval run `node scripts/factory-workflow.mjs verify verify-factory-consumer-readiness --reviewed`.
- Tick 2.2 only after full PASS, then run `node scripts/factory-workflow.mjs resume verify-factory-consumer-readiness`.
