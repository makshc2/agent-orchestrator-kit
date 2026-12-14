## 1. Тести до реалізації

- [x] 1.1 Додати тести статусу оператора (червоні до реалізації)
  Files: new file: test/factory-status.test.js, openspec/changes/add-factory-cli/assets/factory-status.test.js
  Do: Скопіювати готовий файл без жодної зміни: `cp openspec/changes/add-factory-cli/assets/factory-status.test.js test/factory-status.test.js`. Файл у `assets/` не редагувати. Тест містить 14 тестів: (1) таблиця з 58 фікстур для `operatorStatus` із точним `deepEqual` п'яти полів, перевіркою незмінності входу, відсутності рядка `PRIVATE`, наявності буквальної команди в кожній дії та покриття кожного ключа `WORKFLOW_PHASES` і `AGENT_PHASES`; (2) звірка таблиць фаз і кодів причин із вихідним кодом `scripts/factory-workflow.mjs` і `scripts/factory-agents.mjs`; (3) точні рядки `renderOperator`, три варіанти `holdEffect`, рядки для невалідної назви й помилки використання; (4) `factoryStatus` і `statusReport` нічого не пишуть, нечитний файл дає `unknown`; (5) запис про виклик: доведено живий, закритий, мертвий pid, повторно використаний pid, живий без доказу, інший хост, нечитний, відсутній; відмова перезаписати чужий незакритий запис; функція закриття закриває лише власний запис; залишений замок; символічні посилання для `markRunning`, `holdFactory`, `callInfo` і `closeStale`; (6) `operator` у виводі `triage`, `intake`, `start`, `verify`, `resume`, незмінні ключі стану, команди прямого скрипта; (7) перервана перевірка, чужий незакритий запис не дає витратити спробу, кожна причина `inspect` і `exhausted`; (8) `pause` і `stop` блокують `start` і `verify` без витрат, `resume` знімає; (9) при доведено живому виклику `resume`, `start`, `verify`, `intake` нічого не змінюють і не знімають утримання, а `resume` закриває осиротілий запис; (10) `operator` у виводі запуску ролей при успіху, блокуванні й відмові, зокрема відмова через незакритий запис у фазі `review` (мертвий pid та інший хост) з причиною в `next` і командою `resume` в рядку; (11) намір під час виклику Implementer і відсутність повтору після `resume`; (12) намір під час ремонту плану зупиняє наступний виклик Architect і лишає ремонт придатним до продовження; (13) `status`, `watch`, `pause`, `stop`, `run`, `intake`, невалідна назва й помилка використання з командного рядка, а також повний цикл незакритого запису: `status` каже `UNKNOWN` і називає `resume`, `run` відмовляє з тим самим рядком, `resume` закриває запис; (14) прямі скрипти друкують рядок оператора на кожному шляху завершення. Тести, яким потрібен доказ живого процесу, перевіряють наявність `/proc/self/stat`: без `/proc` тест 9 пропускається, а решта очікує `unknown` замість `RUNNING`.
  Done-when: `cmp openspec/changes/add-factory-cli/assets/factory-status.test.js test/factory-status.test.js` завершується кодом 0; `grep -c "^test(" test/factory-status.test.js` дає 14; до завдання 2.1 `node --test test/factory-status.test.js` завершується ненульовим кодом з `ERR_MODULE_NOT_FOUND` для `scripts/factory-status.mjs`; після 2.4 усі 14 тестів проходять.

- [x] 1.2 Розширити тест встановленого пакета (червоний до 3.1)
  Files: test/factory-consumer-cli.test.js
  Do: Внести рівно 4 заміни; решту файла не змінювати.
  (1) Знайти фрагмент (рівно одне входження у файлі):
  ```js
    for (const op of ['intake', 'start', 'verify', 'resume', 'report']) assert.ok(help.includes(op), help);
  ```
  і замінити його на:
  ```js
    for (const op of ['intake', 'start', 'verify', 'resume', 'report', 'status', 'watch', 'run', 'pause', 'stop']) assert.ok(help.includes(op), help);
  ```
  (2) Знайти фрагмент (рівно одне входження у файлі):
  ```js
    assert.equal(run('git', ['status', '--porcelain']), '');
    assert.ok(!existsSync(join(cwd, '.agents/factory')));
  ```
  і замінити його на:
  ```js
    assert.match(factory(['status', 'demo']), /^Factory demo: STOPPED \(nothing is running\) \| phase: none .*factory intake demo FILE\.json\n$/);
    factory(['pause', 'demo'], 1);
    assert.equal(run('git', ['status', '--porcelain']), '');
    assert.ok(!existsSync(join(cwd, '.agents/factory')));
  ```
  (3) Знайти фрагмент (рівно одне входження у файлі):
  ```js
    factory(['start', 'demo'], 1);
    assert.equal(count(), 0);
  ```
  і замінити його на:
  ```js
    factory(['start', 'demo'], 1);
    assert.equal(count(), 0);
    put('../adapter.mjs', "console.log(JSON.stringify({ agent: 'planner', summary: 'PRIVATE plan', tokens: 1, costMicros: 1 }))");
    put('../limits.json', '{"repairs":1}');
    const planned = result(['run', 'demo', '--adapter', '../adapter.mjs', '--limits', '../limits.json']);
    assert.deepEqual([planned.phase, planned.operator.phase, planned.operator.running], ['review', 'agents:review', false]);
    assert.ok(!JSON.stringify(planned).includes('PRIVATE'));
    const refused = result(['run', 'demo', '--adapter', '../missing.mjs', '--limits', '../limits.json'], 1);
    assert.deepEqual([refused.phase, refused.operator.phase], ['blocked', 'agents:review']);
  ```
  (4) Знайти фрагмент (рівно одне входження у файлі):
  ```js
    assert.equal(result(['start', 'demo']).phase, 'apply');
    for (const file of [state, '.agents/factory/demo.json']) run('git', ['check-ignore', file]);
    const verified = result(['verify', 'demo']);
    assert.equal(verified.phase, 'verified');
  ```
  і замінити його на:
  ```js
    assert.equal(result(['stop', 'demo']).hold, 'stop');
    factory(['start', 'demo'], 1);
    assert.equal(JSON.parse(factory(['status', 'demo', '--json'])).hold, 'stop');
    assert.match(result(['resume', 'demo']).operator.operatorAction,
      /^\/opsx:review demo, then npx agent-orchestrator-kit factory run demo --adapter ADAPTER\.mjs --limits LIMITS\.json /);
    assert.equal(result(['start', 'demo']).phase, 'apply');
    for (const file of [state, '.agents/factory/demo.json', '.agents/factory/holds/demo.json', '.agents/factory/running/demo.json']) {
      run('git', ['check-ignore', file]);
    }
    const verified = result(['verify', 'demo']);
    assert.equal(verified.phase, 'verified');
    assert.deepEqual([verified.operator.running, verified.operator.phase, verified.operator.operatorAction],
      [false, 'verified', 'Complete the remaining tasks, then npx agent-orchestrator-kit factory resume demo']);
  ```
  Done-when: `grep -c "'status', 'watch', 'run', 'pause', 'stop'" test/factory-consumer-cli.test.js` дає 1; `grep -c "agents:review" test/factory-consumer-cli.test.js` дає 2; до завдання 3.1 `node --test test/factory-consumer-cli.test.js` завершується ненульовим кодом (у довідці tarball немає `status`), після 3.1 проходить.

## 2. Реалізація

- [x] 2.1 Створити модуль `scripts/factory-status.mjs`
  Files: new file: scripts/factory-status.mjs, openspec/changes/add-factory-cli/assets/factory-status.mjs
  Do: Скопіювати готовий файл без жодної зміни: `cp openspec/changes/add-factory-cli/assets/factory-status.mjs scripts/factory-status.mjs`. Файл у `assets/` не редагувати. Модуль експортує 22 імені: константи `INSTALLED_PREFIX`, `SCRIPT_PREFIX`, `HOLD_KINDS`, `AGENT_ROLES`, `WORKFLOW_PHASES`, `AGENT_PHASES`; `validName`; чисту функцію `operatorStatus(input)` (повертає `running`, `phase`, `finished`, `operatorAction`, `required`); єдиний рендер `renderOperator(name, status)`; текст `holdEffect(status)`; намір `readHold`, `clearHold`, `holdFactory`; запис про виклик `markRunning`, `callInfo`, `callState`, `guardLive`, `closeStale`; читання без запису `factoryStatus`, `statusReport`; `operatorFor` (ніколи не кидає, також для невалідної назви) і `usageLine`. Імпорти лише вбудовані `node:crypto`, `node:fs`, `node:os`, `node:path`.
  Done-when: `cmp openspec/changes/add-factory-cli/assets/factory-status.mjs scripts/factory-status.mjs` завершується кодом 0; `grep -c "^export " scripts/factory-status.mjs` дає 22; `node --test --test-name-pattern="fixture table|one renderer|reads without writing|only with proof" test/factory-status.test.js` проходить (4 тести зелені); решта десять тестів файла ще червоні до завдань 2.2–2.4.

- [x] 2.2 Додати `operator`, утримання, захист живого виклику та запис про виклик у workflow
  Files: scripts/factory-workflow.mjs
  Do: Внести рівно 13 замін; іншого коду не змінювати. Порядок перевірок після завантаження стану: `guardLive` (відмова при доведено живому чужому виклику, до будь-якого запису), `prepareStore`, утримання (блокує все, крім `intake` і `resume`), для `resume` закриття незакритого запису. Утримання знімається у `finish`, тобто лише коли `resume` дійшов до результату. Запис про виклик створюється до резервування спроби. Четвертий аргумент `finish` — код причини для рядка оператора; у стан він не пишеться.
  (1) Знайти фрагмент (рівно одне входження у файлі):
  ```js
  import { triage, tiers } from './factory-triage.mjs';
  ```
  і замінити його на:
  ```js
  import { triage, tiers } from './factory-triage.mjs';
  import {
    SCRIPT_PREFIX, clearHold, closeStale, factoryStatus, guardLive, markRunning, operatorFor, readHold,
  } from './factory-status.mjs';
  ```
  (2) Знайти фрагмент (рівно одне входження у файлі):
  ```js
    const dir = join(cwd, '.agents/factory/workflows');
  ```
  і замінити його на:
  ```js
    // Operator text always names a runnable command, also when the script is called directly.
    const shown = commandPrefix || SCRIPT_PREFIX;
    const dir = join(cwd, '.agents/factory/workflows');
  ```
  (3) Знайти фрагмент (рівно одне входження у файлі):
  ```js
        wouldRaise: Boolean(prior) && tiers.indexOf(found.tier) > tiers.indexOf(prior.tier), saved: false,
  ```
  і замінити його на:
  ```js
        wouldRaise: Boolean(prior) && tiers.indexOf(found.tier) > tiers.indexOf(prior.tier), saved: false,
        operator: factoryStatus(cwd, name, { prefix: shown }),
  ```
  (4) Знайти фрагмент (рівно одне входження у файлі):
  ```js
    if (!state) throw Error('Run intake first');
    prepareStore?.(cwd);
  ```
  і замінити його на:
  ```js
    if (!state) throw Error('Run intake first');
    guardLive(cwd, name, shown);
    prepareStore?.(cwd);
    const hold = readHold(cwd, name);
    if (hold && action !== 'intake' && action !== 'resume') {
      throw Error('Operator ' + hold + ' is active; ' + shown + 'resume ' + name + ' lifts it');
    }
    if (action === 'resume') closeStale(cwd, name);
  ```
  (5) Знайти фрагмент (рівно одне входження у файлі):
  ```js
    function finish(phase, next, failed = false) {
  ```
  і замінити його на:
  ```js
    function finish(phase, next, failed = false, why) {
  ```
  (6) Знайти фрагмент (рівно одне входження у файлі):
  ```js
      }
      return result;
    }

    function fresh() {
  ```
  і замінити його на:
  ```js
      }
      if (hold && action === 'resume') clearHold(cwd, name);
      result.operator = factoryStatus(cwd, name, { prefix: shown, reason: why });
      return result;
    }

    function fresh() {
  ```
  (7) Знайти фрагмент (рівно одне входження у файлі):
  ```js
      return finish('inspect', 'Inspect missing tasks', true);
  ```
  і замінити його на:
  ```js
      return finish('inspect', 'Inspect missing tasks', true, 'tasks-missing');
  ```
  (8) Знайти фрагмент (рівно одне входження у файлі):
  ```js
  return finish('inspect', 'Check plan and repeat ' + commandPrefix + 'start ' + name, true);
  ```
  і замінити його на:
  ```js
  return finish('inspect', 'Check plan and repeat ' + commandPrefix + 'start ' + name, true, 'plan-changed');
  ```
  (9) Знайти фрагмент (рівно одне входження у файлі):
  ```js
      return finish('exhausted', 'Inspect interrupted verification and exhausted budget', true);
  ```
  і замінити його на:
  ```js
      return finish('exhausted', 'Inspect interrupted verification and exhausted budget', true, 'interrupted-exhausted');
  ```
  (10) Знайти фрагмент (рівно одне входження у файлі):
  ```js
      return finish('inspect', 'Inspect interrupted verification before another explicit ' + launch, true);
  ```
  і замінити його на:
  ```js
      return finish('inspect', 'Inspect interrupted verification before another explicit ' + launch, true, 'interrupted');
  ```
  (11) Знайти фрагмент (рівно одне входження у файлі):
  ```js
      return finish('inspect', 'Restore a pending task and verify the active plan', true);
  ```
  і замінити його на:
  ```js
      return finish('inspect', 'Restore a pending task and verify the active plan', true, 'no-pending-task');
  ```
  (12) Знайти фрагмент (рівно одне входження у файлі):
  ```js
    state.attempts++;
    state.reservation = record.attempts;
    state.phase = 'verifying';
    save(file, state);
    const result = execute(['verify', name]);
  ```
  і замінити його на:
  ```js
    // The record of this call exists before the attempt is reserved; another unclosed call refuses here.
    const end = markRunning(cwd, name, 'verify', shown);
    let result;
    try {
      state.attempts++;
      state.reservation = record.attempts;
      state.phase = 'verifying';
      save(file, state);
      result = execute(['verify', name]);
    } finally {
      end();
    }
  ```
  (13) Знайти фрагмент (рівно одне входження у файлі):
  ```js
      console.log(JSON.stringify(result));
      if (result.failed) process.exitCode = 1;
    } catch (error) {
      console.error(error.message);
  ```
  і замінити його на:
  ```js
      console.log(JSON.stringify(result));
      console.error(result.operator.line);
      if (result.failed) process.exitCode = 1;
    } catch (error) {
      console.error(error.message);
      console.error(operatorFor(root, process.argv[3], { prefix: SCRIPT_PREFIX }).line);
  ```
  Done-when: `node --test test/factory-workflow.test.js test/factory.test.js test/factory-triage.test.js` проходить без зміни тестів; `node --test --test-name-pattern="every workflow command|interrupted verification|pause and stop block|never rewritten" test/factory-status.test.js` проходить (4 тести зелені, а без `/proc` тест «never rewritten» пропущено); `grep -c "factoryStatus(cwd, name" scripts/factory-workflow.mjs` дає 2; `grep -c "markRunning(cwd, name, 'verify', shown)" scripts/factory-workflow.mjs` дає 1; `grep -c "true, '[a-z-]*');" scripts/factory-workflow.mjs` дає 5.

- [x] 2.3 Додати `operator`, утримання з продовжуваним ремонтом плану, запис про виклик і `commandPrefix` у запуск ролей
  Files: scripts/factory-agents.mjs
  Do: Внести рівно 11 замін; іншого коду не змінювати. Наявне тіло `runAgents` стає внутрішньою функцією `conduct`; нова експортована `runAgents` створює запис про виклик (лише коли intake існує), викликає `conduct`, закриває запис і додає `operator`; нова експортована `blockedRun` будує вивід відмови з `operator`. Утримання перевіряється на початку кожної ітерації циклу. Якщо в цю мить є незавершений ремонт плану (`feedback`), стан зберігається з новою фазою `planning` замість резервування `uncertain`; повторний запуск після зняття утримання знову виконує локальну перевірку плану й продовжує ремонт у межах двох додаткових викликів Architect. Утриманий запуск повертає фазу виводу `held` (код завершення 1).
  (1) Знайти фрагмент (рівно одне входження у файлі):
  ```js
  import { workflow } from './factory-workflow.mjs';
  ```
  і замінити його на:
  ```js
  import { workflow } from './factory-workflow.mjs';
  import { SCRIPT_PREFIX, markRunning, operatorFor, readHold, validName } from './factory-status.mjs';
  ```
  (2) Знайти фрагмент (рівно одне входження у файлі):
  ```js
        || (['review', 'planning-blocked'].includes(run.phase) && i !== 0)
  ```
  і замінити його на:
  ```js
        || (['review', 'planning', 'planning-blocked'].includes(run.phase) && i !== 0)
  ```
  (3) Знайти фрагмент (рівно одне входження у файлі):
  ```js
    const phases = ['uncertain', 'review', 'Implementer', 'Reviewer', 'budget', 'blocked', 'planning-blocked', 'verify'];
  ```
  і замінити його на:
  ```js
    const phases = ['uncertain', 'planning', 'review', 'Implementer', 'Reviewer', 'budget', 'blocked', 'planning-blocked', 'verify'];
  ```
  (4) Знайти фрагмент (рівно одне входження у файлі):
  ```js
    if (run.phase === 'review' || run.phase === 'planning-blocked') {
  ```
  і замінити його на:
  ```js
    // A held plan repair can continue only while a planning repair is left.
    if (run.phase === 'planning' && !(run.planningRepairs < 2)) throw Error('Invalid planning checkpoint');
    if (['review', 'planning', 'planning-blocked'].includes(run.phase)) {
  ```
  (5) Знайти фрагмент (рівно одне входження у файлі):
  ```js
  function handoff(run, name, tier) {
  ```
  і замінити його на:
  ```js
  function handoff(run, name, tier, prefix = SCRIPT_PREFIX) {
  ```
  (6) Знайти фрагмент (рівно одне входження у файлі):
  ```js
      verify: 'node scripts/factory-workflow.mjs verify ' + name + (tier === 'Strict' ? ' --reviewed' : ''),
  ```
  і замінити його на:
  ```js
      verify: prefix + 'verify ' + name + (tier === 'Strict' ? ' --reviewed' : ''),
  ```
  (7) Знайти фрагмент (рівно одне входження у файлі):
  ```js
  export function runAgents(argv, { cwd = root, timeout = 300000, start = workflow, checkPlan = checkTier1 } = {}) {
  ```
  і замінити його на:
  ```js
  function conduct(argv, {
    cwd = root, timeout = 300000, start = workflow, checkPlan = checkTier1, commandPrefix = SCRIPT_PREFIX,
  } = {}) {
  ```
  (8) Знайти фрагмент (рівно одне входження у файлі):
  ```js
    while (['Architect', 'review', 'Implementer', 'Reviewer'].includes(run.phase)) {
      const role = run.phase === 'review' ? 'Implementer' : run.phase;
  ```
  і замінити його на:
  ```js
    while (['Architect', 'planning', 'review', 'Implementer', 'Reviewer'].includes(run.phase)) {
      if (readHold(cwd, name)) {
        // A pending plan repair becomes a checkpoint that can continue, not an uncertain reservation.
        if (feedback) {
          run.phase = 'planning';
          save(file, run);
        }
        return result('held', run, 'Lift the operator hold with ' + commandPrefix + 'resume ' + name);
      }
      if (run.phase === 'planning') {
        // Findings are never stored, so the local check runs again before the next repair.
        feedback = planningFeedback(checkPlan, cwd, name);
        if (!feedback) {
          run.previous = feedback === '' ? 'Planning check passed after an operator hold' : 'Planning check failed';
          run.phase = feedback === '' ? 'review' : 'planning-blocked';
          save(file, run);
          break;
        }
        run.phase = 'Architect';
      }
      const role = run.phase === 'review' ? 'Implementer' : run.phase;
  ```
  (9) Знайти фрагмент (рівно одне входження у файлі):
  ```js
          return handoff(run, name, tier);
        } else if (role === 'Architect') {
  ```
  і замінити його на:
  ```js
          return handoff(run, name, tier, commandPrefix);
        } else if (role === 'Architect') {
  ```
  (10) Знайти фрагмент (рівно одне входження у файлі):
  ```js
        return handoff(loadRun(file, binding, limits), name, tier);
  ```
  і замінити його на:
  ```js
        return handoff(loadRun(file, binding, limits), name, tier, commandPrefix);
  ```
  (11) Знайти фрагмент (рівно одне входження у файлі):
  ```js
    return handoff(run, name, tier);
  }

  if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
      const output = runAgents(process.argv.slice(2));
      console.log(JSON.stringify(output));
      if (!['review', 'verify'].includes(output.phase)) process.exitCode = 1;
    } catch {
      console.log(JSON.stringify(result('blocked', null, 'Check intake, adapter, limits and checkpoint')));
      process.exitCode = 1;
    }
  }
  ```
  і замінити його на:
  ```js
    return handoff(run, name, tier, commandPrefix);
  }

  export function runAgents(argv, options = {}) {
    const cwd = options.cwd ?? root;
    const prefix = options.commandPrefix ?? SCRIPT_PREFIX;
    const name = argv[1];
    const known = validName(name) && existsSync(join(cwd, '.agents/factory/workflows', name + '.json'));
    let end = () => {};
    try {
      if (known) end = markRunning(cwd, name, 'run', prefix);
    } catch (error) {
      // Only the call-record refusal is shown: it carries no private text and names the way out.
      if (error.refusal !== true) throw error;
      return blockedRun(cwd, name, prefix, error.message);
    }
    let output;
    try {
      output = conduct(argv, options);
    } finally {
      end();
    }
    const agentsNext = output.phase === 'blocked' ? output.next : undefined;
    return { ...output, operator: operatorFor(cwd, name, { prefix, agentsNext }) };
  }

  // A refused run still tells the operator what is running and what to do.
  export function blockedRun(cwd, name, prefix = SCRIPT_PREFIX, why = 'Check intake, adapter, limits and checkpoint') {
    return { ...result('blocked', null, why), operator: operatorFor(cwd, name, { prefix }) };
  }

  if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    let output;
    try {
      output = runAgents(process.argv.slice(2));
    } catch {
      output = blockedRun(root, process.argv[3]);
    }
    console.log(JSON.stringify(output));
    console.error(output.operator.line);
    if (!['review', 'verify'].includes(output.phase)) process.exitCode = 1;
  }
  ```
  Done-when: `node --test test/factory-agents.test.js test/factory-codex-adapter.test.js` проходить без зміни тестів; `node --test --test-name-pattern="phase tables|agent run output|hold recorded during|hold during plan repair|direct scripts" test/factory-status.test.js` проходить (5 тестів зелені); `grep -c "^function conduct(argv, {" scripts/factory-agents.mjs` дає 1; `grep -c "^export function runAgents(argv, options = {}) {" scripts/factory-agents.mjs` дає 1; `grep -c "^export function blockedRun(" scripts/factory-agents.mjs` дає 1; `grep -c "node scripts/factory-workflow.mjs" scripts/factory-agents.mjs` дає 0; `grep -c "'planning'" scripts/factory-agents.mjs` дає 7.

- [x] 2.4 Додати рядок оператора на кожному шляху та команди `status`, `watch`, `run`, `pause`, `stop` у CLI
  Files: bin/agent-orchestrator.js
  Do: Внести рівно 3 заміни; іншого коду у файлі не змінювати. Імена `resolve`, `join`, `existsSync` і функція `prepareFactoryStore` у файлі вже є. Усі відмови йдуть через одну функцію `refuse(name, message)`: повідомлення, рядок оператора, код 1. Конфігурація виводу commander спільна для всіх команд, тому рядок для помилок використання додається лише коли `process.argv[2]` дорівнює `factory`, а `process.argv[3]` не дорівнює `report`.
  (1) Знайти фрагмент (рівно одне входження у файлі):
  ```js
  import { reviewVerdicts } from './review-verdict.js';
  ```
  і замінити його на:
  ```js
  import { reviewVerdicts } from './review-verdict.js';
  import {
    INSTALLED_PREFIX as FACTORY_PREFIX, factoryStatus, holdFactory, operatorFor, statusReport, usageLine, validName,
  } from '../scripts/factory-status.mjs';
  ```
  (2) Знайти фрагмент (рівно одне входження у файлі):
  ```js
  const factoryCommand = program.command('factory').description('Run the local Factory workflow in this project');

  async function runWorkflow(...args) {
    try {
      const { workflow } = await import('../scripts/factory-workflow.mjs');
      const result = workflow(args, {
        cwd: process.cwd(), prepareStore: prepareFactoryStore, commandPrefix: 'npx agent-orchestrator-kit factory ',
      });
      console.log(JSON.stringify(result));
      if (result.failed) process.exitCode = 1;
    } catch (error) {
      // JSON.parse diagnostics can include private ticket or checkpoint text.
      console.error(error instanceof SyntaxError ? 'Invalid Factory JSON' : error.message);
      process.exitCode = 1;
    }
  }
  ```
  і замінити його на:
  ```js
  // Commander shares one output configuration, so the usage line is limited to Factory commands other than report.
  program.configureOutput({
    outputError: (text, write) => write(process.argv[2] === 'factory' && process.argv[3] !== 'report' ? text + usageLine() + '\n' : text),
  });
  const factoryCommand = program.command('factory').description('Run the local Factory workflow in this project');
  // Every refusal ends with the line that states running or stopped, the phase and the required action.
  function refuse(name, message) {
    console.error(message);
    console.error(operatorFor(process.cwd(), name, { prefix: FACTORY_PREFIX }).line);
    process.exitCode = 1;
  }

  async function runWorkflow(...args) {
    try {
      const { workflow } = await import('../scripts/factory-workflow.mjs');
      const result = workflow(args, {
        cwd: process.cwd(), prepareStore: prepareFactoryStore, commandPrefix: FACTORY_PREFIX,
      });
      console.log(JSON.stringify(result));
      console.error(result.operator.line);
      if (result.failed) process.exitCode = 1;
    } catch (error) {
      // JSON.parse diagnostics can include private ticket or checkpoint text.
      refuse(args[1], error instanceof SyntaxError ? 'Invalid Factory JSON' : error.message);
    }
  }
  ```
  (3) Знайти фрагмент (рівно одне входження у файлі):
  ```js
  evidenceOptions(factoryCommand.command('report <name>').allowExcessArguments(false)
    .description('Read PR evidence without running checks or changing state'))
    .action((name, opts) => printEvidence({ ...opts, change: name }));
  ```
  і замінити його на:
  ```js
  evidenceOptions(factoryCommand.command('report <name>').allowExcessArguments(false)
    .description('Read PR evidence without running checks or changing state'))
    .action((name, opts) => printEvidence({ ...opts, change: name }));
  factoryCommand.command('status <name>').allowExcessArguments(false)
    .description('Show whether anything is running, the phase and the required operator action without changing state')
    .option('--json', 'machine-readable status')
    .action((name, opts) => {
      if (!validName(name)) return refuse(name, 'Invalid name');
      const report = statusReport(process.cwd(), name, { prefix: FACTORY_PREFIX });
      console.log(opts.json ? JSON.stringify(report) : report.operator.line);
    });
  factoryCommand.command('watch <name>').allowExcessArguments(false)
    .description('Follow an in-flight Factory call by polling status until no call is proven to be running')
    .option('--interval <seconds>', 'polling interval', '2')
    .option('--timeout <seconds>', 'stop watching after this long', '3600')
    .action(async (name, opts) => {
      const interval = Number(opts.interval);
      const timeout = Number(opts.timeout);
      if (!validName(name) || !(interval > 0 && interval <= 3600) || !(timeout > 0 && timeout <= 86400)) {
        return refuse(name, 'Invalid name, interval or timeout');
      }
      const deadline = Date.now() + timeout * 1000;
      let last;
      for (;;) {
        const status = factoryStatus(process.cwd(), name, { prefix: FACTORY_PREFIX });
        if (status.line !== last) console.log(last = status.line);
        if (status.running !== true) return;
        if (Date.now() >= deadline) {
          console.error('Watch timed out while a Factory call is still running');
          process.exitCode = 1;
          return;
        }
        await new Promise(done => setTimeout(done, interval * 1000));
      }
    });
  factoryCommand.command('run <name>').allowExcessArguments(false)
    .description('Run Architect, Implementer and Reviewer for Standard or Strict through a trusted local adapter')
    .requiredOption('--adapter <file>', 'trusted adapter module (.mjs)')
    .requiredOption('--limits <file>', 'limits JSON')
    .action(async (name, opts) => {
      const cwd = process.cwd();
      const { blockedRun, runAgents } = await import('../scripts/factory-agents.mjs');
      const { workflow } = await import('../scripts/factory-workflow.mjs');
      let output;
      try {
        output = runAgents(['run', name, resolve(cwd, opts.adapter), resolve(cwd, opts.limits)], {
          cwd, commandPrefix: FACTORY_PREFIX,
          start: (args, options) => workflow(args, { ...options, prepareStore: prepareFactoryStore, commandPrefix: FACTORY_PREFIX }),
        });
      } catch {
        // Adapter and checkpoint diagnostics can include private text.
        output = blockedRun(cwd, name, FACTORY_PREFIX);
      }
      console.log(JSON.stringify(output));
      console.error(output.operator.line);
      if (!['review', 'verify'].includes(output.phase)) process.exitCode = 1;
    });
  for (const kind of ['pause', 'stop']) {
    factoryCommand.command(kind + ' <name>').allowExcessArguments(false)
      .description('Record an operator ' + kind + ': no further launch until resume; the in-flight call is not interrupted')
      .action(name => {
        const cwd = process.cwd();
        try {
          if (!validName(name)) throw Error('Invalid name');
          if (!existsSync(join(cwd, '.agents/factory/workflows', name + '.json'))) throw Error('Run intake first');
          prepareFactoryStore(cwd);
          const held = holdFactory(cwd, name, kind, { prefix: FACTORY_PREFIX });
          console.log(JSON.stringify(held));
          console.error(held.operator.line);
        } catch (error) {
          refuse(name, error.message);
        }
      });
  }
  ```
  Done-when: `node --test test/factory-status.test.js` проходить усі 14 тестів; `node bin/agent-orchestrator.js factory --help` містить рядки для `status`, `watch`, `run`, `pause`, `stop` і завершується кодом 0; `grep -c "^function refuse(name, message) {" bin/agent-orchestrator.js` дає 1; `grep -c "refuse(" bin/agent-orchestrator.js` дає 5; `grep -c "console.error(result.operator.line);" bin/agent-orchestrator.js` дає 1; `grep -c "from '../scripts/factory-status.mjs';" bin/agent-orchestrator.js` дає 1; у порожньому тимчасовому каталозі `node "$OLDPWD/bin/agent-orchestrator.js" factory status demo` друкує `Factory demo: STOPPED (nothing is running) | phase: none | finished: nothing yet | action required: npx agent-orchestrator-kit factory intake demo FILE.json`, а `ls -A` після цього нічого не показує.

## 3. Пакування та документація

- [x] 3.1 Додати модулі до пакета й описати статус оператора в README
  Files: package.json, README.md
  Do: У `package.json` у масиві `files` одразу після рядка `"scripts/factory-triage.mjs",` додати два рядки з тим самим відступом: `"scripts/factory-status.mjs",` і `"scripts/factory-agents.mjs",`; більше нічого не змінювати. У `README.md` у розділі `## Local Factory workflow`: (1) замінити речення `It does not start a model or open a PR.` (одне входження) на `Only `factory run` starts your trusted adapter. No other command starts a model, and none opens a PR.`; (2) одразу перед абзацом, що починається словами `Keep private records under`, вставити новий абзац і порожній рядок після нього. Текст абзацу дослівно:
  ```text
  **Operator status and control.** Every Factory command except `report`, `status` and `watch` keeps its JSON on stdout, adds an `operator` object (`running`, `phase`, `finished`, `operatorAction`, `required`, `line`) and prints the same `line` as the last line of stderr, on success and on every refusal; `status` and `watch` print that line on stdout. For example `Factory NAME: STOPPED (nothing is running) | phase: verified | finished: verify (passed) | action required: Complete the remaining tasks, then npx agent-orchestrator-kit factory resume NAME`. The action always names the next command or says that the state is terminal. `running` is `true` only when a recorded Factory process is proven alive (same host, same boot and same process start time, read from `/proc`), `false` when nothing is running and `"unknown"` when that cannot be established. Unknown is never guessed: without `/proc` a live process is reported as unknown. `npx agent-orchestrator-kit factory status NAME [--json]` shows the same status without changing anything and exits 0 also for unknown. `factory watch NAME` polls that status and exits when no call is proven to be running. It shows saved checkpoints, not live tokens. Factory cannot interrupt a call that is already running: it finishes on its own, and stopping its process by hand leaves the adapter or check process running and its result unrecorded. While a call is proven alive, `intake`, `start`, `verify`, `resume` and `run` change nothing and tell you to retry after `factory watch NAME` ends. An unclosed call record (left by a killed command or written on another host) blocks `verify` and `run` at any phase: the status is then unknown, never stopped, and both the status line and the refused command name the way out. When you have checked that no Factory command for the change is running, `factory resume NAME` closes the stale record and prints the next step. `factory pause NAME` and `factory stop NAME` record an operator hold: `start`, `verify` and `run` launch nothing, also between plan repair calls, and `factory resume NAME` lifts the hold without repeating finished work. `pause` and `stop` differ only in the recorded label; `stop` is not final. A held `factory run` returns `phase: "held"` with exit code 1. `factory run NAME --adapter FILE.mjs --limits FILE.json` runs Architect, Implementer and Reviewer through your trusted adapter for Standard or Strict.
  ```
  Done-when: `grep -c '"scripts/factory-status.mjs"' package.json` дає 1; `grep -c '"scripts/factory-agents.mjs"' package.json` дає 1; `npm pack --dry-run 2>&1 | grep -c "scripts/factory-\(status\|agents\).mjs"` дає 2; `grep -c "Operator status and control" README.md` дає 1; `grep -c "starts your trusted adapter" README.md` дає 1; `grep -c "It does not start a model or open a PR" README.md` дає 0; `grep -c "closes the stale record" README.md` дає 1; `node --test test/factory-consumer-cli.test.js` проходить.

## 4. Перевірка та завершення

- [x] 4.1 Мутаційна перевірка нового коду
  Files: openspec/changes/add-factory-cli/tasks.md
  Do: Виконати перевірку лише в тимчасовій копії, не змінюючи робочого дерева. З кореня репозиторію:
  ```sh
  tmp=$(mktemp -d)
  git ls-files -z --cached --others --exclude-standard | xargs -0 cp --parents -t "$tmp" 2>/dev/null
  ln -s "$PWD/node_modules" "$tmp/node_modules"
  cat > "$tmp/sweep.mjs" <<'EOF'
  import { spawnSync } from 'node:child_process';
  import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
  import { join } from 'node:path';
  const [repo, copy] = process.argv.slice(2);
  const targets = ['scripts/factory-status.mjs', 'scripts/factory-workflow.mjs', 'scripts/factory-agents.mjs', 'bin/agent-orchestrator.js'];
  const list = [...readFileSync(join(repo, 'openspec/changes/add-factory-cli/tasks.md'), 'utf8')
    .matchAll(/^  - (M\d\d) `([^`]+)`: «(.*)» → «(.*)»$/gm)];
  let bad = list.length === 62 ? 0 : 1;
  for (const [, id, file, anchor, next] of list) {
    for (const target of targets) copyFileSync(join(repo, target), join(copy, target));
    const text = readFileSync(join(copy, file), 'utf8');
    if (text.split(anchor).length !== 2) {
      console.log(id + ' ANCHOR');
      bad++;
      continue;
    }
    writeFileSync(join(copy, file), text.replace(anchor, () => next));
    const run = spawnSync(process.execPath, ['--test', 'test/factory-status.test.js'], { cwd: copy, stdio: 'ignore' });
    if (run.status === 0) bad++;
    console.log(id + (run.status === 0 ? ' SURVIVED' : ' killed'));
  }
  console.log(list.length + ' mutants, ' + bad + ' problems');
  process.exitCode = bad ? 1 : 0;
  EOF
  node "$tmp/sweep.mjs" "$PWD" "$tmp"
  ```
  Скрипт сам читає список мутантів із `openspec/changes/add-factory-cli/tasks.md` (рядки нижче), для кожного відновлює чотири файли з робочого дерева в копію, вимагає рівно одне входження якоря у файлі, застосовує заміну й запускає `node --test test/factory-status.test.js` у копії. Формат рядка: ідентифікатор, файл, «якір» → «заміна»; порожня заміна «» видаляє якір. Рядки списку не редагувати:
  - M01 `scripts/factory-status.mjs`: «if (call === 'alive') {» → «if (call === 'never') {»
  - M02 `scripts/factory-status.mjs`: «if (call === 'unproven') {» → «if (call === 'never') {»
  - M03 `scripts/factory-status.mjs`: «if (inFlight && call !== 'gone') {» → «if (inFlight && call === 'none') {»
  - M04 `scripts/factory-status.mjs`: «operatorAction: hold ? 'Operator '» → «operatorAction: false ? 'Operator '»
  - M05 `scripts/factory-status.mjs`: «RESUMABLE.includes(key) && » → «»
  - M06 `scripts/factory-status.mjs`: «Boolean(agents) && ['proposal', 'apply'].includes(workflow.phase)» → «Boolean(agents)»
  - M07 `scripts/factory-status.mjs`: «!Object.hasOwn(table, key)» → «!(key in table)»
  - M08 `scripts/factory-status.mjs`: «? 'STOPPED (nothing is running)'» → «? 'RUNNING'»
  - M09 `scripts/factory-status.mjs`: «['tier', 'phase', 'attempts', 'budget']» → «['identity', 'tier', 'phase', 'attempts', 'budget']»
  - M10 `scripts/factory-status.mjs`: «mark.done === true» → «mark.done === 1»
  - M11 `scripts/factory-status.mjs`: « || mark.host !== hostname()» → «»
  - M12 `scripts/factory-status.mjs`: «state: identity === mark.proc ? 'alive' : 'orphaned'» → «state: 'alive'»
  - M13 `scripts/factory-status.mjs`: «state: typeof mark.proc === 'string' ? 'orphaned' : 'unproven'» → «state: 'alive'»
  - M14 `scripts/factory-status.mjs`: «state: error.code === 'ESRCH' ? 'orphaned' : 'unknown'» → «state: 'unknown'»
  - M15 `scripts/factory-status.mjs`: «if (info.open && !info.mine) throw» → «if (false) throw»
  - M16 `scripts/factory-status.mjs`: «if (info.state === 'alive' && !info.mine) throw» → «if (false) throw»
  - M17 `scripts/factory-status.mjs`: «if (!info.open || info.state === 'alive') return false;» → «if (!info.open) return false;»
  - M18 `scripts/factory-status.mjs`: «if (linked(cwd, kind)) throw» → «if (false) throw»
  - M19 `scripts/factory-status.mjs`: «if (linked(cwd, 'running')) return {» → «if (false) return {»
  - M20 `scripts/factory-status.mjs`: «if (linked(cwd, 'running')) throw» → «if (false) throw»
  - M21 `scripts/factory-status.mjs`: «const unclosed = open === true || » → «const unclosed = »
  - M22 `scripts/factory-status.mjs`: « || call === 'orphaned';» → «;»
  - M23 `scripts/factory-status.mjs`: «if (unclosed && !inFlight) {» → «if (false) {»
  - M24 `scripts/factory-status.mjs`: «hold: readHold(cwd, name), call: state, open, pid,» → «hold: readHold(cwd, name), call: state, pid,»
  - M25 `scripts/factory-status.mjs`: «if (record(now) && now.id === mark.id) write» → «if (record(now)) write»
  - M26 `scripts/factory-status.mjs`: «String(process.pid), { mode: 0o600, flag: 'wx' }» → «String(process.pid), { mode: 0o600, flag: 'w' }»
  - M27 `scripts/factory-status.mjs`: «!info.open && existsSync(lockFile(cwd, name)) ?» → «false ?»
  - M28 `scripts/factory-status.mjs`: «    rmSync(lockFile(cwd, name), { force: true });» → «    void 0;»
  - M29 `scripts/factory-status.mjs`: «rmSync(lockFile(cwd, name), { force: true }); // a leftover lock goes with the stale record» → «void 0;»
  - M30 `scripts/factory-agents.mjs`: «if (error.refusal !== true) throw error;» → «throw error;»
  - M31 `scripts/factory-agents.mjs`: «return blockedRun(cwd, name, prefix, error.message);» → «return blockedRun(cwd, name, prefix);»
  - M32 `scripts/factory-status.mjs`: «if (!validName(name)) return { ...NOT_RUN.name» → «if (false) return { ...NOT_RUN.name»
  - M33 `scripts/factory-workflow.mjs`: «if (hold && action !== 'intake' && action !== 'resume') {» → «if (false) {»
  - M34 `scripts/factory-workflow.mjs`: «clearHold(cwd, name);» → «void 0;»
  - M35 `scripts/factory-workflow.mjs`: «, reason: why }» → « }»
  - M36 `scripts/factory-workflow.mjs`: «const end = markRunning(cwd, name, 'verify', shown);» → «const end = () => {};»
  - M37 `scripts/factory-workflow.mjs`: «operator: factoryStatus(cwd, name, { prefix: shown }),» → «»
  - M38 `scripts/factory-workflow.mjs`: «guardLive(cwd, name, shown);» → «void 0;»
  - M39 `scripts/factory-workflow.mjs`: «if (action === 'resume') closeStale(cwd, name);» → «void 0;»
  - M40 `scripts/factory-workflow.mjs`: «const shown = commandPrefix || SCRIPT_PREFIX;» → «const shown = commandPrefix;»
  - M41 `scripts/factory-workflow.mjs`: «console.error(result.operator.line);» → «void 0;»
  - M42 `scripts/factory-workflow.mjs`: «console.error(operatorFor(root, process.argv[3], { prefix: SCRIPT_PREFIX }).line);» → «void 0;»
  - M43 `scripts/factory-agents.mjs`: «if (readHold(cwd, name)) {» → «if (false) {»
  - M44 `scripts/factory-agents.mjs`: «if (feedback) {» → «if (false) {»
  - M45 `scripts/factory-agents.mjs`: «return result('held', run,» → «return result(run.phase, run,»
  - M46 `scripts/factory-agents.mjs`: «if (run.phase === 'planning' && !(run.planningRepairs < 2)) throw» → «if (false) throw»
  - M47 `scripts/factory-agents.mjs`: «verify: prefix + 'verify '» → «verify: SCRIPT_PREFIX + 'verify '»
  - M48 `scripts/factory-agents.mjs`: «if (known) end = markRunning(» → «if (true) end = markRunning(»
  - M49 `scripts/factory-agents.mjs`: «end = markRunning(cwd, name, 'run', prefix);» → «void 0;»
  - M50 `scripts/factory-agents.mjs`: «const agentsNext = output.phase === 'blocked' ? output.next : undefined;» → «const agentsNext = undefined;»
  - M51 `scripts/factory-agents.mjs`: «return { ...output, operator: operatorFor(cwd, name, { prefix, agentsNext }) };» → «return { ...output };»
  - M52 `scripts/factory-agents.mjs`: «output = blockedRun(root, process.argv[3]);» → «output = result('blocked', null, 'Check intake, adapter, limits and checkpoint');»
  - M53 `scripts/factory-agents.mjs`: «console.error(output.operator.line);» → «void 0;»
  - M54 `bin/agent-orchestrator.js`: «console.error(result.operator.line);» → «void 0;»
  - M55 `bin/agent-orchestrator.js`: «console.error(output.operator.line);» → «void 0;»
  - M56 `bin/agent-orchestrator.js`: «console.error(held.operator.line);» → «void 0;»
  - M57 `bin/agent-orchestrator.js`: «console.error(operatorFor(process.cwd(), name, { prefix: FACTORY_PREFIX }).line);» → «void 0;»
  - M58 `bin/agent-orchestrator.js`: «output = blockedRun(cwd, name, FACTORY_PREFIX);» → «output = { phase: 'blocked', usage: null, byRole: null, next: 'Check intake, adapter, limits and checkpoint' };»
  - M59 `bin/agent-orchestrator.js`: «process.argv[2] === 'factory' && process.argv[3] !== 'report'» → «false»
  - M60 `bin/agent-orchestrator.js`: « && process.argv[3] !== 'report'» → «»
  - M61 `bin/agent-orchestrator.js`: «if (status.running !== true) return;» → «if (status.running === true) return;»
  - M62 `bin/agent-orchestrator.js`: «if (status.line !== last) console.log(last = status.line);» → «console.log(last = status.line);»
  Таблицю результатів записати лише в handoff, не в репозиторій. `test/factory-status.test.js` змінювати лише тоді, коли мутант вижив: додати перевірку, яка його вбиває, і повторити; готовий код не послаблювати. Якщо всі мутанти вбито, жоден файл не змінюється.
  Done-when: скрипт друкує 62 рядків `Mxx killed` і останній рядок `62 mutants, 0 problems`, код завершення 0; жоден рядок не містить `SURVIVED` чи `ANCHOR`; `git status --short -- scripts test bin` після перевірки показує лише файли, змінені завданнями 1.1–3.1.

- [x] 4.2 Завершити Strict після незалежного перегляду
  Files: openspec/changes/add-factory-cli/tasks.md
  Do: Залишити цей пункт відкритим до успіху `node --test --test-concurrency=1 test/*.test.js`, `node_modules/.bin/openspec validate add-factory-cli --strict`, `node_modules/.bin/openspec validate --all --strict` та повної перевірки Factory після незалежного перегляду коду. Перед завершенням виконати `node bin/agent-orchestrator.js factory status add-factory-cli` і переконатися, що рядок починається з `Factory add-factory-cli: ` і містить `| action required: `. Результати записати лише в handoff. Після PASS позначити цей пункт виконаним у `tasks.md`.
  Done-when: `node scripts/factory-workflow.mjs verify add-factory-cli --reviewed` завершується повним PASS до закриття пункту, а останній рядок його stderr починається з `Factory add-factory-cli: STOPPED (nothing is running) | phase: verified`.
