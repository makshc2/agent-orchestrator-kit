## Why

Review gates and hook binding accept a horizontal tab after a task ID. The factory can skip that task and treat its completion tick as a plan edit.

## What Changes

Accept a space or horizontal tab immediately after an existing two-part numeric ID in both pending task selection and checkbox normalization. Preserve all other characters in the reviewed digest.

## Non-goals

- Do not expand task ID or checkbox syntax, change space-separated behavior, or normalize other whitespace.
- Leave hooks, review gates, and stored state formats unchanged.

## Acceptance criteria

- Verification binds pending tab-separated task 1.1 before pending space-separated task 1.2.
- Checking a tab-separated task with `x` or `X` leaves the reviewed digest unchanged. The digest retains all other formatting and text.
- Changing the title or replacing its tab with a space after start causes verification to reject the plan before binding.
- All three injected-command regressions fail before the fix. After the fix, `node --test test/factory.test.js` passes, including existing space-separated cases.
- The final checkbox remains pending for the operator.

## Capabilities

### Modified Capabilities

- `kit-factory-verification` gains explicit coverage for tab-separated titles.

## Impact

Implementation is confined to `scripts/factory.mjs` and `test/factory.test.js`. Hooks, gates and stored state formats stay unchanged.
