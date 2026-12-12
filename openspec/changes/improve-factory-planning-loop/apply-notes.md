# Implementation notes

- Keep edits focused on tasks 1.1–2.3 within the 240-second Implementer window. Leave 2.4 open for operator verification.
- Stub the gate in both isolated fixtures. Exercise the default CLI once in a temporary project with local OpenSpec and offline npm.
- Keep strict budget errors. Treat unavailable nested validation as a private stop even if the outer CLI returns valid failure JSON.
- Save usage under the uncertain reservation before checking. Keep failed feedback in memory only and validate the entire joined string.
- Preserve adapter binding, code repair allowance and workflow checks. Leave the CLI, workflow and request schema unchanged.
- Run only the focused offline tests with fake providers using `node --test test/factory-agents.test.js test/factory-codex-adapter.test.js`.
