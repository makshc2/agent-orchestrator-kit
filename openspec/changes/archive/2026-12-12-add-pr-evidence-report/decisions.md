# Decisions — add-pr-evidence-report

<!-- append-only; пише npx agent-orchestrator-kit handoff <name> з handoff.md ## Decisions -->

- 2026-12-12 Quick keeps its minimal flow and reuses existing evidence without extra model calls or duplicate checks. Automatic routing comes later.
- 2026-12-12 Повернути зміну на уточнення пріоритету STALE і UNAVAILABLE у завданні 1.3.
- 2026-12-12 Для not-run із підтвердженою зміною входів зберігати первинний статус і рахувати лише STALE. Без ознак зміни входів рахувати лише UNAVAILABLE.
- 2026-12-12 Специфікацію схвалено для реалізації. Тест дубліката latest залишається в межах завдання 1.2.
- 2026-12-12 Звіт без `--input` лишає рев’ю `unknown`; без записів при налаштованій команді — одна перевірка `configured` зі статусом UNAVAILABLE.
