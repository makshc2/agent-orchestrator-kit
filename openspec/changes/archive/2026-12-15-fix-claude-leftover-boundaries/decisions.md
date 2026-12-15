# Decisions — fix-claude-leftover-boundaries

<!-- append-only; пише npx agent-orchestrator-kit handoff <name> з handoff.md ## Decisions -->

- 2026-12-15 Рядок на 120-й секунді має належати попередній сесії, якщо наступна починається пізніше. За одночасного початку пріоритет має нова сесія.
- 2026-12-15 Відрізняти прапорець --collect у handoff та archive від окремої команди metrics --collect.
- 2026-12-15 За пізнішого pending для сесії без threadId межа +120 с включна. Якщо старт і межа збігаються, граничний рядок отримує нова сесія. Окрему команду metrics --collect та історичні реєстри збережено.
