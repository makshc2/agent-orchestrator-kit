## MODIFIED Requirements

### Requirement: Детермінована рекомендація режиму
Модуль triage SHALL повертати рекомендований режим Quick, Standard або Strict лише з полів запиту `files`, `quick`, `local`, `knownCheck`, `highRisk`, `description`, `paths`, `risks`, `dependencies`, без читання диска, мережі, дочірніх процесів чи викликів моделі. Режим MUST дорівнювати найвищому режиму серед причин, а запит лише зі старими полями MUST давати той самий режим, що й правило intake до цієї зміни. Сигнали опису MUST враховувати всі підтримувані мови одночасно.

#### Scenario: Старий запит
- **WHEN** запит має `files: 2`, `quick`, `local`, `knownCheck` true, `highRisk` false і без нових полів
- **THEN** рекомендація Quick з єдиною причиною `quick-eligible`

#### Scenario: Високий ризик
- **WHEN** запит має `highRisk: true` і `files: 1`
- **THEN** рекомендація Strict, перша причина `high-risk-flag`

#### Scenario: Чутливий шлях
- **WHEN** запит Quick-придатний, але `paths` містить `bin/agent-orchestrator.js`
- **THEN** рекомендація Standard із причиною `sensitive-path:bin/`

#### Scenario: Широкий чутливий обсяг
- **WHEN** `files` дорівнює 6 і `paths` містить `scripts/x.mjs`
- **THEN** рекомендація Strict із причиною `wide-sensitive-scope`

#### Scenario: Оголошений ризик
- **WHEN** `risks` містить `Security` і `files` дорівнює 1
- **THEN** рекомендація Strict із причиною `risk-declared:security`, а ризик `perf` дає лише Standard із `risk-other:perf`

#### Scenario: Змішаний опис
- **WHEN** український опис містить також англійський відповідник того самого ризику
- **THEN** прямий triage повертає один risk-keyword для категорії й зберігає пороги режимів
