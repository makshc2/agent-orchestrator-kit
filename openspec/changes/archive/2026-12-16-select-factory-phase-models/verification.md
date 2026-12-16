# Verification evidence

The parent ran these offline checks from the source checkout on 2026-12-16 with Node 22.23.4. The installed consumer uses an isolated home and local provider doubles.

| Check | Result |
| --- | --- |
| `node --test --test-concurrency=2 test/factory*.test.js` | 331 passed, none failed or skipped in the initial implementation pass. Includes adapter, routing, accounting, consent, live status and watch. |
| `node --test --test-concurrency=2 test/factory-phase-models.test.js test/factory-workflow.test.js test/factory-status.test.js test/factory-consumer-cli.test.js` | 58 passed, none failed or skipped after the first implementation pass. Includes packed CLI execution outside the source checkout, continuation, Quick, live status and phase pricing. |
| `npm pack --dry-run --ignore-scripts --json` | The selector, adapter, status, live, prompt modules and packaged instructions are present. Local Factory checkpoints are excluded. |
| `node --test --test-name-pattern=Quick test/factory-workflow.test.js` | Four passed after the Quick checkpoint repair. This includes rejection of a completely stripped schedule and recovery of a genuine legacy reservation. |
| `node --test --test-concurrency=2 test/factory-{workflow,status,prompt,consumer-cli,live,live-cli}.test.js` | 107 passed, none failed or skipped after the repair. The packed CLI consumer, continuation, status and watch tests passed in the parent environment. |
| `node --test --test-concurrency=1 test/factory-provider-routing.test.js test/factory-agents.test.js` | 93 passed, none failed or skipped. A regression test reproduced a direct run overwriting a changed checkpoint during reviewed start. The fix blocks the new call and preserves the changed file. |
| `node --test --test-concurrency=2 test/*.test.js` | 1,273 passed, none failed or skipped in a local copy of commit `0749ee9` with only the phase-model implementation, documentation, plan and tests applied. |
| Shared checkout integration | Three affected-test inventory tests caught missing entries for the new module and its test. All three passed after registering the module, its consumers and the new test in the concurrent dependency map. |
| Final shared checkout run of `node --test --test-concurrency=2 test/*.test.js` | 1,300 passed, none failed, cancelled or skipped in 289.84 seconds. The parent verified the working directory, all 83 test paths and the TAP summary of the existing local run. No code or test changes were detected during this run. |

For the review finding, the parent reproduced the failure with all three phase fields removed. After the repair, all seven nonempty combinations of missing plan, digest and calls were rejected for both pending and completed Quick checkpoints. The original and legacy records still resumed without replay.

An additional loopback test used Codex CLI 0.177.4 and 0.178.0 with a temporary home and a local Responses API double. All 13 requests per version matched the preview for model and effort. They covered Quick, Standard planning and correction, implementation, review, fix, re-review, three Strict analyses, synthesis, implementation and review. The simulated usage matched the phase totals. This test does not establish remote model access.

## Review and verification scope

Independent review confirmed compliance after the checkpoint fixes and separately checked the dependency map integration and six shared files. The original paid role run reached its one-repair limit. Both analysis and synthesis completed. The existing 3+1 workflow rejects manual verification at this terminal checkpoint before it can run tests. An earlier hook result became stale during concurrent edits. The final passing suite is manual evidence. It does not change the Factory workflow to `human-pr`. No paid calls were repeated.
