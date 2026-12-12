# Apply notes

- Before editing, run `node scripts/factory.mjs start fix-factory-verification-consistency`. Keep the plain verdict compatible with the current factory.
- Run `node --test test/factory.test.js` before the fix to confirm both expected failures.
- Share matching and normalization. Preserve the first match for status and archive and count every match for the schema and factory.
- Re-read all digest inputs after report, including the sorted spec list. Normalize only task ticks.
- Persist drift or read failure against the initial digest and start time. Count the attempt and exclude raw errors and logs.
- Leave hooks, storage, concurrency and default review depth unchanged.
- Run `node --test test/factory.test.js test/review-md-gate.test.js` and both knowledge lookups in task 2.1.
- Use the absolute delta path for plan and compare in the disposable clone. Keep the pilot write-up outside its diff.
- Before the last tick run `node scripts/factory.mjs verify fix-factory-verification-consistency --interventions 0` with the observed count.
