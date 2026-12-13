# Session Handoff

## Closed role
Explorer

## Change
- name: explore-factory-phase-4

## Done
Повторне дослідження після архівації п’яти змін 13 грудня 2026 року. У чистих копіях Activity Watch і Agent Factory Control Plane перевірено гейти, навички, дзеркало рішень, handoff і встановлений CLI до human-pr. Пройшли 897/897 і 226/226 тестів відповідно. У Cursor Desktop у GitLab після локального ввімкнення через обгортку Browser повернув 25 інструментів і Memory 9. Для GitHub у Desktop підтверджено виявлення. Прямі локальні дії пройшли на обох origin, Chrome у bwrap потребував окремої умови ізоляції.

## Decisions
Рекомендація повторного explore — відкласти старт платформи Phase 4 та add-factory-live-monitoring. Доставку CLI у двох проєктах підтверджено. Спершу локально перевірити атрибуцію спільного Codex rollout між змінами. Окремо провести verify-factory-portable-browser-parity за наявності погоджених клієнтів. До рішення про старт звірити паритет із roadmap, включно з VCS та ізоляцією субагентів. Старт потребує рішення команди й власної зміни.

## Blocked
Для Claude Code і Codex у клієнтських пробах використано заглушки, для Amp підтверджено конфігурацію без запуску. Запуск portable Browser у цих трьох клієнтах лишається непідтвердженим. У п’яти архівах виявлено різні підсумки токенів за зміною й за моделлю та спільний rollout. Причину не встановлено. Ці числа не можна підсумовувати як фактичні витрати.

## Next command
`/opsx:propose verify-factory-spend-attribution`

## Next role
spec-architect

## Attach
docs/agent-factory-plan.md
docs/pilot-factory-cross-project.md
docs/factory-consumer-readiness.md
docs/factory-client-parity.md
openspec/changes/archive/2026-12-13-verify-cursor-desktop-mcp/apply-notes.md
openspec/specs/agentic-factory-roadmap/spec.md
openspec/specs/change-metrics/spec.md

## Subagents to spawn
spec-architect

## Constraints
Локальні фікстури без викликів моделей. Перевірити дві зміни зі спільним rollout, лічильник 100 → 140 → 140 і пізні події. Приріст 40 врахувати один раз, за невідомої належності позначити невизначеність. Не переписувати історичні архіви. Amp поза обсягом цієї перевірки.

## Runtime
- runtime: local
- agent_id: none

## Prompt

```text
/opsx:propose verify-factory-spend-attribution

You are the conductor for the next role session of change `explore-factory-phase-4`.
Reply language: English (`project.agent_language: en`). Do not mix phases: the next role starts in a NEW chat after HARD STOP.

## Role
- Next role / phase subagent: `spec-architect`
- Amp: spawn isolated skill `subagent-<phase-specialist>` with fresh context — the specialist body never runs in Amp's main thread.
- Cursor / Claude: spawn `.cursor/agents/<name>.md` / `.claude/agents/<name>.md`.
- The parent is conductor-only: verify the report, do not do the specialist's work.

## Start
`npx agent-orchestrator-kit handoff explore-factory-phase-4 --restore` is the canonical briefing (handoff.md, decisions.md, Attach). Read `openspec/changes/explore-factory-phase-4/handoff.md` only if restore failed. Only then spawn the phase specialist. Free-form "continue" / "next" with one active change = `Handoff.next_command`.

## Context (self-contained)
- Closed role: Explorer
- Change: explore-factory-phase-4
- Done:
Повторне дослідження після архівації п’яти змін 13 грудня 2026 року. У чистих копіях Activity Watch і Agent Factory Control Plane перевірено гейти, навички, дзеркало рішень, handoff і встановлений CLI до human-pr. Пройшли 897/897 і 226/226 тестів відповідно. У Cursor Desktop у GitLab після локального ввімкнення через обгортку Browser повернув 25 інструментів і Memory 9. Для GitHub у Desktop підтверджено виявлення. Прямі локальні дії пройшли на обох origin, Chrome у bwrap потребував окремої умови ізоляції.
- Blocked:
Для Claude Code і Codex у клієнтських пробах використано заглушки, для Amp підтверджено конфігурацію без запуску. Запуск portable Browser у цих трьох клієнтах лишається непідтвердженим. У п’яти архівах виявлено різні підсумки токенів за зміною й за моделлю та спільний rollout. Причину не встановлено. Ці числа не можна підсумовувати як фактичні витрати.
- Attach:
docs/agent-factory-plan.md
docs/pilot-factory-cross-project.md
docs/factory-consumer-readiness.md
docs/factory-client-parity.md
openspec/changes/archive/2026-12-13-verify-cursor-desktop-mcp/apply-notes.md
openspec/specs/agentic-factory-roadmap/spec.md
openspec/specs/change-metrics/spec.md
- Subagents for this session:
spec-architect
- Constraints:
Локальні фікстури без викликів моделей. Перевірити дві зміни зі спільним rollout, лічильник 100 → 140 → 140 і пізні події. Приріст 40 врахувати один раз, за невідомої належності позначити невизначеність. Не переписувати історичні архіви. Amp поза обсягом цієї перевірки.
- status: in-progress

## Exit HARD STOP (you are NOT done until this succeeds)
Write `openspec/changes/explore-factory-phase-4/handoff.md` → `npx agent-orchestrator-kit handoff explore-factory-phase-4` (exit 0) → paste CLI stdout as one fenced block (first line `/opsx:…`, not shortened, no banner) → stop.
Full protocol: `.agents/rules/session-handoff.mdc`. OpenSpec files are the source of truth.
```
