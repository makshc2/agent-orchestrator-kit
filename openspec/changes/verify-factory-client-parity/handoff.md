# Session Handoff

## Closed role
Implementer

## Change
- name: verify-factory-client-parity

## Done
4/4. Перевірено два origin і чотири CLI. Cursor Agent потребує .cursor/mcp.json, Amp отримує відносні шляхи. Desktop і запуск Amp обмежені входом. Рев’ю APPROVE, 865 тестів, 38 перевірок OpenSpec, git diff --check, Strict full PASS.

## Decisions
none

## Blocked
none

## Next command
`npx agent-orchestrator-kit archive verify-factory-client-parity --sync`

## Next role
none

## Attach
docs/factory-client-parity.md

## Subagents to spawn


## Constraints
Архівація лише після злиття й окремого запиту.

## Runtime
- runtime: local
- agent_id: none

## Prompt

```text
npx agent-orchestrator-kit archive verify-factory-client-parity --sync
```
