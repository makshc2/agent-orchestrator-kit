# Decisions — add-factory-provider-routing

<!-- append-only; пише npx agent-orchestrator-kit handoff <name> з handoff.md ## Decisions -->

- 2026-12-15 Grok напряму працює через довірений локальний модуль оператора. Окремого grok CLI у PATH немає. Grok через Cursor вимагає явної моделі. Список моделей містив grok-4.7-medium.
- 2026-12-15 Перевірено локальну довідку та ізольовані імітації. Реальних запитів до моделей через нові маршрути не виконували. Невідомі обмежені метрики зупиняють цикл.
