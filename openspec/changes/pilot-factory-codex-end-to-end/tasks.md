## 1. Factory task parsing

- [x] 1.1 Add tab separator regressions
  Files: test/factory.test.js
  Do: Use fixture(t) and injected commands only. In “bind first tab task” assert hooks bind receives --task 1.1 before space-separated 1.2. In “tab tick stability” compare start state before and after x and X ticks with 1.2 pending. In “tab wording drift” start with only an unchecked tab-separated 1.1 and independently change its wording or separator, expecting Matching reviewed start required before hooks.
  Done-when: node --test test/factory.test.js shows all three named tests fail before the fix (wrong binding, changed digest, no pending task at start respectively) and pass after it.

- [x] 1.2 Accept a horizontal tab after the ID in readPlan
  Files: scripts/factory.mjs
  Do: Replace only the literal post-ID space with `[ \t]` in the first pending match and checked tick lookahead. Preserve the two-part numeric capture, checkbox syntax, flags, replacement and all other digest input.
  Done-when: node --test test/factory.test.js passes including tab selection, both tick cases, wording and separator drift and existing space cases.

## 2. Operator verification

- [x] 2.1 Confirm the focused change (operator only)
  Files: scripts/factory.mjs, test/factory.test.js
  Do: Leave this checkbox pending for the operator. The operator checks implementation scope and runs node --test test/factory.test.js.
  Done-when: The operator confirms the suite passes and implementation edits are confined to the two listed files.
