# Decisions — add-controlled-learning-loop

<!-- append-only; пише npx agent-orchestrator-kit handoff <name> з handoff.md ## Decisions -->

- 2026-12-12 Групувати відібрані вручну посилання на випадки окремим запуском поза Quick.
- 2026-12-12 Для активації запропоновано ізольований обліковий запис супровідника й захищений журнал поза репозиторієм. Без цього доступні лише чернетки.
- 2026-12-12 Spec review APPROVE: fix the five Major items during apply (check-kind field names fingerprint and check, helper export in bin/project-knowledge.js, --project slug validation before any path join, Quick independence proved by baseline equality plus lazy loading of the learning modules, decide reads inputs from the current project root and rejects unknown or surplus --ack ids).
- 2026-12-12 Ledger lock: a stale .lock after a crash fails closed and must be removed by hand. The README documents this.
- 2026-12-12 `learning list --json` was added as a small extra beyond the spec.
