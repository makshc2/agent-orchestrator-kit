## Purpose

Requirements for kit-verifier-test-command, introduced by change speed-up-factory-verifier-tests. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Повний набір із вісьмома процесами
Репозиторій kit SHALL задавати в `.agents/orchestrator.yaml` поле `verifier.test_command` рівно `node --test --test-concurrency=8 test/*.test.js`. Повний запуск цієї команди з кореня репозиторію MUST завершуватися кодом 0, без пропущених тестів і за менше ніж 360 секунд.

#### Scenario: Набір укладається в ліміт перевірки
- **WHEN** з кореня репозиторію виконано `node --test --test-concurrency=8 test/*.test.js`
- **THEN** процес завершується з кодом 0, жоден тест не пропущено, а тривалість менша за 360 секунд
