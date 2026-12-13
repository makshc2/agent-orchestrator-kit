# Session Handoff

## Closed role
Explorer

## Change
- name: explore-factory-phase-4

## Done
Окрема сесія дослідження Phase 4 від 13 грудня 2026 року. Два міжпроєктні Standard дійшли до human-pr. Стан проєктів і межі доказів наведені у docs/pilot-factory-cross-project.md.

## Decisions
Рекомендація — відкласти старт платформи. Першим кроком перевірити встановлення й дію гейтів у двох ізольованих копіях. Умови старту визначає openspec/specs/agentic-factory-roadmap/spec.md. Окреме рішення про запуск і власний change залишаються за командою.

## Blocked
Підключення commit gate не знайдено в обох проєктах. У копіях пілота інвентар навичок застарілий. Даних про відтворюване встановлення, фактичний запуск MCP і дзеркалювання рішень недостатньо.

## Next command
`/opsx:propose verify-factory-consumer-readiness`

## Next role
spec-architect

## Attach
- docs/pilot-factory-cross-project.md
- docs/agent-factory-plan.md
- openspec/specs/agentic-factory-roadmap/spec.md
- openspec/specs/cloud-agent-handoff/spec.md

## Subagents to spawn
spec-architect

## Constraints
Наступна запропонована зміна стосується лише передумов. Без запуску платформи, публікацій, перенесення секретів чи зміни спільних Git hooks.

## Runtime
- runtime: local
- agent_id: none

## Підстави та варіанти

[Зведений звіт](../../../docs/pilot-factory-cross-project.md) показує два локальні успішні завершення. Умова [roadmap](../../specs/agentic-factory-roadmap/spec.md) стосується також дії механізмів фаз 1–3 у цих проєктах. Інсталяції в основних каталогах і пілотах відрізняються. Немає підстав прирівнювати два human-pr до дозволу на серверну оркестрацію.

| Варіант | Перевага | Вартість або ризик |
|---|---|---|
| Читати приватний checkpoint напряму | Швидкий прототип | Містить приватні підсумки, пропускає короткі переходи, uncertain можна помилково прийняти за зависання |
| Локальний журнал дозволених подій і окремий читач | Зберігає одного власника стану, працює офлайн, дає майбутній панелі той самий формат | Потрібні версія формату, порядок подій, обмеження розміру та відновлення читання |
| Серверна черга і Control Plane як виконавець | Централізований запуск кількох проєктів | Потрібні права доступу, ізоляція, блокування і відновлення. Даних про потребу в паралельних запусках немає |

## Як повернутися до рішення

1. Для обох баз у тимчасових клонах з незалежним каталогом Git перевірити штатне встановлення, інвентар навичок та вибір VCS MCP. Зберегти санітизовану матрицю за клієнтами. Відрізняти перевірку конфігурації від реального виклику. Відсутні доступи позначити явно.
2. Перевірити підключення гейта на одній контрольованій зміні. За обов’язкового рев’ю непогоджена зміна має блокуватися, погоджена проходити. За вимкненого рев’ю перевірити пропуск. Зафіксувати коди виходу. Не використовувати спільний каталог hooks пілотних worktree.
3. Перевірити відтворення decisions із Git та дзеркало Memory, інвентар після синхронізації і локальну передачу з runtime. Для cloud окремо перевірити відмову за незбережених артефактів і підтвердження віддаленої гілки у тестовому середовищі. Не вимагати push від локальної сесії.
4. Уточнити спосіб доставки Factory. Перелік files у package.json не охоплює scripts/. У scripts/factory.mjs і scripts/factory-workflow.mjs типові команди прив’язані до кореня kit. Перевірити корінь споживача для старту, перевірок, звіту та resume з установленого пакета без підміни node_modules.
5. Повернутися до рішення за матрицею доказів. Узгодити правило «одна фаза — один change» з п’ятьма робочими назвами в плані. До узгодження це кандидати на обсяг, а не затверджена черга реалізації.

## Якщо команда схвалить Phase 4

Почати з локального моніторингу в існуючому процесі. Запропонований потік даних — власник запуску → журнал дозволених подій → читач CLI → за потреби панель. Читач не змінює стан і не запускає ролей. Для кожної спроби достатньо локального ID, порядкового номера, ролі, фази, типу дії, часу, останньої події, підтверджених лічильників і залишку. Виключити запити, приватні відповіді, токени доступу й сирі журнали.

У scripts/factory-agents.mjs виклик синхронний. Реєстрація початку і завершення доступна окремо від детальних подій адаптера. У scripts/factory-codex-adapter.mjs підсумок надходить після turn.completed. До завершення показувати «очікуємо дані», за відсутності значення після завершення — «невідомо». Жорстку межу витрат така телеметрія не гарантує. За uncertain потрібна перевірка оператором без автоматичного повтору.

Для першого експерименту відтворити локально завершення, ремонт плану, збій та повторне читання. Виміряти повноту й затримку подій, хибні повідомлення про зависання, повторні виклики, перевищення бюджету, частку невідомих витрат і ручні втручання окремо від погоджень. Порівняти з тим самим сценарієм без спостерігача. Критичні умови — жодного витоку приватних полів, додаткового виклику моделі чи дублювання роботи через моніторинг.

## Metrics
- platform: codex
- model: gpt-6
- input_tokens: unknown
- output_tokens: unknown
- cost_usd: unknown
- amp_credits: unknown
- spend_source: unknown

## Prompt

```text
/opsx:propose verify-factory-consumer-readiness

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
Окрема сесія дослідження Phase 4 від 13 грудня 2026 року. Два міжпроєктні Standard дійшли до human-pr. Стан проєктів і межі доказів наведені у docs/pilot-factory-cross-project.md.
- Blocked:
Підключення commit gate не знайдено в обох проєктах. У копіях пілота інвентар навичок застарілий. Даних про відтворюване встановлення, фактичний запуск MCP і дзеркалювання рішень недостатньо.
- Attach:
- docs/pilot-factory-cross-project.md
- docs/agent-factory-plan.md
- openspec/specs/agentic-factory-roadmap/spec.md
- openspec/specs/cloud-agent-handoff/spec.md
- Subagents for this session:
spec-architect
- Constraints:
Наступна запропонована зміна стосується лише передумов. Без запуску платформи, публікацій, перенесення секретів чи зміни спільних Git hooks.
- status: in-progress

## Exit HARD STOP (you are NOT done until this succeeds)
Write `openspec/changes/explore-factory-phase-4/handoff.md` → `npx agent-orchestrator-kit handoff explore-factory-phase-4` (exit 0) → paste CLI stdout as one fenced block (first line `/opsx:…`, not shortened, no banner) → stop.
Full protocol: `.agents/rules/session-handoff.mdc`. OpenSpec files are the source of truth.
```
