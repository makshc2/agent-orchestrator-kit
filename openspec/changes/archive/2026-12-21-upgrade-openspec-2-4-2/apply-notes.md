# Migration checks

- Use Node.js >=22.20.0 for development and CI. Preserve the kit runtime floor and consumer control over dependencies.
- Compare all 14 live specs against e974f29 for headings, behaviors and scenarios. Leave archives untouched.
- Preserve multi-package-manager verification and opt-in archive behavior across CI image changes.
- Update instruction sources first and regenerate affected mirrors without overwriting customizations.
- Check 500 and 501 characters separately. A rejected delta cannot exercise projected validation. Preserve legacy INFO handling.
- Run `npm ci` and confirm `npx openspec --version` reports 2.4.2.
- Run `node --test test/archive-from-terminal.test.js test/spec-preflight.test.js`.
- Run `npx openspec validate --all --strict`.
- Run `node bin/agent-orchestrator.js gate-check --review upgrade-openspec-2-4-2`.
- Run `npm test` before completing the final task.
