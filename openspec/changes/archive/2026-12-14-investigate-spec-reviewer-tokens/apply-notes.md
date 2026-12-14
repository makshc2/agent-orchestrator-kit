# Apply notes

- Limit implementation to the named test and report. Preserve CLI, tariffs, project ledgers and archives.
- Use temporary cwd, HOME and CODEX_HOME, synthetic IDs and a fixed child clock. Never read private logs or call models.
- Set --started-at explicitly. The 120-second allowance extends the start only. End at 22:12:32.462Z.
- Control traversal inside the subprocess. Keep timestamps unchanged across permutations. Reset project history between controls and retain it for each paired second window.
- Compare historical sourcesForSessionSpend with current accountedSources and attributeCodex in bin/codex-progress.js. Distinguish missing contributions from zero ledger growth.
- Read seven project ledgers only. Label supplied snapshots separately. Arithmetic agreement cannot establish file order, independent usage, owner or actual cost.
- Run `node --test test/spec-reviewer-tokens.test.js` without requiring Git.
- Run `REPLAY_6048A24=1 node --test test/spec-reviewer-tokens.test.js` with local Git only. Fail if the revision is unavailable.
- Before checking 2.3, obtain independent code review and a strict full `npm test` pass. Record run status only in handoff.
