## 1. Тести до реалізації

- [x] 1.1 Додати таблицю фікстур для `triage` (червоні до реалізації)
  Files: new file: test/factory-triage.test.js
  Do: Створити файл. Імпорти: `test` з `node:test`, `assert` з `node:assert/strict`, `readFileSync` з `node:fs`, `triage`, `tiers`, `QUICK_MAX_FILES`, `WIDE_FILES`, `SENSITIVE_PREFIXES` з `../scripts/factory-triage.mjs`. База `const base = { description: 'Rename a local helper', files: 2, quick: true, local: true, knownCheck: true, highRisk: false };`, допоміжна `const codes = result => result.reasons.map(r => r.code);`. Тест 1 «fixture table» перебирає масив `[patch, recommended, codes]` і для кожного перевіряє `triage({ ...base, ...patch })`: `recommended` дорівнює очікуваному і `codes(...)` дорівнює очікуваному масиву точно (`deepEqual`). Рядки таблиці: (а) `{}` → Quick, `['quick-eligible']`; (б) `{ paths: ['test/a.test.js', 'docs/a.md'] }` → Quick, `['quick-eligible']`; (в) `{ paths: ['bin/agent-orchestrator.js'] }` → Standard, `['sensitive-path:bin/']`; (г) `{ files: 4 }` → Standard, `['files-over-quick-limit']`; (д) `{ highRisk: true, files: 4 }` → Strict, `['high-risk-flag', 'files-over-quick-limit']`; (е) `{ files: 6, paths: ['scripts/x.mjs'] }` → Strict, `['wide-sensitive-scope', 'files-over-quick-limit', 'sensitive-path:scripts/']`; (є) `{ files: 6, paths: ['docs/a.md'] }` → Standard, `['files-over-quick-limit']`; (ж) `{ risks: ['Security'] }` → Strict, `['risk-declared:security']`; (з) `{ risks: ['perf'] }` → Standard, `['risk-other:perf']`; (и) `{ description: 'Update migration notes' }` → Standard, `['risk-keyword:migration']`; (і) `{ dependencies: ['add-x'] }` → Standard, `['dependencies-declared']`; (ї) `{ knownCheck: false, local: false, quick: false }` → Standard, `['quick-not-requested', 'not-local', 'no-known-check']`; (й) `{ highRisk: true, files: 4, knownCheck: false }` → Strict, `['high-risk-flag', 'files-over-quick-limit', 'no-known-check']`; (к) `{ paths: ['package.json'] }` → Standard, `['sensitive-path:package.json']`; (л) `{ paths: ['package.json.bak'] }` → Quick, `['quick-eligible']`. Тест 2 «unknown is labelled, not guessed»: `triage(base).unknown` дорівнює `['paths', 'risks', 'dependencies']`, `signals.paths`, `signals.risks`, `signals.dependencies` дорівнюють рядку `'unknown'`; для `{ ...base, paths: [] }` `signals.paths` дорівнює `[]` і `unknown` дорівнює `['risks', 'dependencies']`; для `{ ...base, description: undefined }` `unknown` закінчується елементом `'description'`, а `signals.keywords` дорівнює `'unknown'`. Тест 3 «keywords keep text out»: для `description: 'Migration and release notes with PRIVATE-TOKEN'` `signals.keywords` дорівнює точно `['migration', 'release']`, і `JSON.stringify(result)` не містить `PRIVATE-TOKEN`. Тест 4 «invalid fields»: для `{ paths: ['../x'] }`, `{ paths: ['/abs'] }`, `{ paths: ['a' + String.fromCharCode(92) + 'b'] }` (шлях із зворотною косою рискою), `{ paths: ['a', 'b', 'c'] }` при `files: 2`, `{ paths: 'bin/' }`, `{ risks: [''] }`, `{ dependencies: [1] }`, `{ paths: Array(51).fill('a') }` з `files: 60` `assert.throws(() => triage(...), { message: /^Invalid triage field / })` (регулярний вираз із `^` треба передавати як властивість `message`, бо без об'єкта він зіставляється з рядком `Error: ...` і не збігається); кожне ім'я поля (`paths`, `risks`, `dependencies`) зустрічається хоча б в одному очікуваному повідомленні. Тест 5 «thresholds are exported»: `QUICK_MAX_FILES` дорівнює 3, `WIDE_FILES` дорівнює 6, `tiers` дорівнює `['Quick', 'Standard', 'Strict']`, `SENSITIVE_PREFIXES` містить `'bin/'`, `'scripts/'`, `'templates/'`, `'profiles/'`, `'openspec/specs/'`, `'.github/'`, `'package.json'`. Тест 6 «normalizes and dedupes paths»: `triage({ ...base, paths: ['./bin/a.js', 'bin/a.js'] }).signals.paths` дорівнює `['bin/a.js']`. Тест 7 «stays local»: прочитати `scripts/factory-triage.mjs` як текст, прибрати коментарі (`source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')`) і перевірити очищений текст: `assert.doesNotMatch(code, /\bimport\s*[\w{*(]|\bfetch\s*\(|child_process|\bspawn\w*\s*\(|\bexec\w*\s*\(|\brequire\s*\(/)`; тест шукає синтаксис імпорту й викликів, а не голі слова.
  Done-when: `node --test test/factory-triage.test.js` до завдання 2.1 завершується помилкою (модуль `scripts/factory-triage.mjs` не існує), а після 2.1 усі сім тестів проходять; `grep -c "^test(" test/factory-triage.test.js` дає 7.

- [x] 1.2 Додати тести інтеграції в workflow (червоні до реалізації)
  Files: test/factory-workflow.test.js
  Do: Наявні тести та їхні очікування не змінювати. У кінець файла додати шість тестів, що використовують наявні допоміжні `fixture(t)` (його `intake(patch)` пише запит `{ ticket: 'KIT-1', files: 3, quick: true, local: true, knownCheck: true, highRisk: false, ...patch }`) і `conductor(t, { quick: false })` (його `intake`, `invoke`, `tasks(text)`). Перед написанням тестів до імпортів файла додати `existsSync` до рядка `import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';` і новий рядок `import { createHash } from 'node:crypto';`. Тест «intake records triage and keeps description out of triage»: `intake({ ticket: undefined, description: 'PRIVATE migration plan', paths: ['bin/a.js'], files: 3 })` повертає `tier` Standard, `triage.recommended` Standard, `triage.source` `'recommended'`, `triage.revision` 1, `triage.signals.paths` дорівнює `['bin/a.js']`, коди причин містять `'sensitive-path:bin/'` і `'risk-keyword:migration'`; `JSON.stringify` усього виводу не містить `PRIVATE` (вивід не має поля `identity`). Стан читається як `JSON.parse(readFileSync(checkpoint))`: `state.identity` дорівнює `'description:PRIVATE migration plan'` (наявна поведінка, опис без `ticket` лежить лише в `identity`), а `JSON.stringify(state.triage)` і `JSON.stringify({ ...state, identity: undefined })` не містять `PRIVATE`. Тест «operator tier can only raise»: `intake({ files: 4, tier: 'Quick' })` кидає `/Operator tier is below the triage recommendation/` і файл `checkpoint` не створено (`existsSync` false); `intake({ files: 4, tier: 'Bogus' })` кидає `/Invalid tier/`; `intake({ files: 4, tier: 'Strict' })` дає `tier` Strict, `reason` `'operator-tier'`, `triage.source` `'operator'`. Тест «triage preview never writes»: після `intake({ budget: 3 })` (Quick) зняти `sha256` файла `checkpoint` (`createHash` з `node:crypto`), викликати `invoke('triage', inputPath)`, де `inputPath` — файл запиту з `files: 4`, перевірити `saved` false, `current` `'Quick'`, `effective` `'Standard'`, `wouldRaise` true, `recommended` `'Standard'`, а `sha256` файла без змін; для нової назви без стану `workflow(['triage', 'fresh', inputPath], deps)` дає `current` null, `wouldRaise` false і `existsSync(join(cwd, '.agents/factory/workflows/fresh.json'))` false; зміна `budget` у запиті на наявний стан кидає `/budget/`. Тест «legacy state without triage gains none unless raised»: `mkdirSync` каталогу `.agents/factory/workflows` у `cwd`, записати файл `checkpoint` у канонічному вигляді, як його пише `save()`: `writeFileSync(checkpoint, JSON.stringify(legacy, null, 2) + '\n')`, де `const legacy = { identity: 'ticket:KIT-1', budget: 2, tier: 'Standard', reason: 'standard-scope', attempts: 0, phase: 'proposal' };` (порядок ключів саме такий). `intake({ files: 4 })` повертає об'єкт без властивості `triage`, а `JSON.parse(readFileSync(checkpoint, 'utf8'))` дорівнює `legacy` (`deepEqual`: ключа `triage` немає, `tier`, `budget`, `identity`, `attempts`, `phase` ті самі; перезапис файла через `finish()` дозволений, перевіряється вміст, а не хеш). Потім `intake({ highRisk: true })` повертає `tier` Strict із `triage.revision` 1, `attempts` 0 і `budget` 2. Тест «repeat intake refreshes triage without changing tier»: `intake({ budget: 3, files: 3, paths: ['bin/a.js'] })` дає `tier` Standard, `triage.signals.files` 3, `triage.revision` 1; `intake({ files: 5, paths: ['bin/a.js'] })` дає `tier` Standard, `budget` 3, `attempts` 0, `triage.signals.files` 5, `triage.revision` 2; той самий виклик вдруге дає `triage.revision` 2 (ідентичні факти не змінюють нічого); `intake({ files: 3, paths: [] })` дає `tier` Standard, `triage.recommended` Quick, `triage.effective` Standard, `triage.revision` 3, `budget` 3. Тест «retriage warns on task files beyond declared scope»: через `conductor(t, { quick: false })` створити зміну з `files: 3` (режим Standard, `resume` повертає результат `finish`), записати `tasks('- [ ] 1.1 a\n  Files: a.js, new file: b.js, `c.js`, openspec/changes/demo/tasks.md\n  Do: x')` (четвертий запис під `openspec/changes/` не враховується), вивід `invoke('resume')` не має властивості `retriage`; записати `tasks('- [ ] 1.1 a\n  Files: a.js, b.js, c.js, d.js\n  Files: new file: e.js')`, вивід `invoke('resume')` має `retriage` що збігається з `/Task files exceed declared scope/`, а `phase` і `next` дорівнюють значенням до попередження (порівняти з виводом при `tasks('- [ ] 1.1 a')`); після повторного `intake({ quick: false, files: 5 })` (той самий режим Standard, виклик `intake` із результату `conductor`) вивід `invoke('resume')` знову не має `retriage`; стан без ключа `triage` (записаний вручну, як у попередньому тесті) із тим самим великим `tasks.md` не дає `retriage`. Якщо в `conductor` немає параметра для `files`, передати його через запис запиту до `intake` у тесті, не змінюючи `conductor`.
  Done-when: до завдань 2.2 і 2.3 `node --test test/factory-workflow.test.js` падає саме на шести нових тестах (за іменами «intake records triage», «operator tier can only raise», «triage preview never writes», «legacy state without triage», «repeat intake refreshes triage», «retriage warns»), старі тести проходять; після 2.2 усі проходять.

## 2. Реалізація

- [x] 2.1 Створити модуль `scripts/factory-triage.mjs`
  Files: new file: scripts/factory-triage.mjs
  Do: Створити файл із цим вмістом дослівно (без імпортів, без введення-виведення):
  ```js
  export const tiers = ['Quick', 'Standard', 'Strict'];
  export const QUICK_MAX_FILES = 3;
  export const WIDE_FILES = 6;
  export const SENSITIVE_PREFIXES = ['bin/', 'scripts/', 'templates/', 'profiles/', 'openspec/specs/', '.github/', 'package.json'];
  export const STRICT_RISKS = ['security', 'secrets', 'credentials', 'migration', 'data-loss', 'release', 'publish', 'breaking-change'];
  export const DESCRIPTION_KEYWORDS = ['security', 'secret', 'credential', 'migration', 'delete', 'breaking', 'release', 'publish',
    'безпек', 'секрет', 'міграці', 'видален', 'публікац', 'реліз'];

  const list = value => Array.isArray(value) && value.length <= 50
    && value.every(item => typeof item === 'string' && item.trim() && item.length <= 200);
  const hit = (path, prefix) => prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix;

  function normalize(path) {
    const clean = path.trim().replace(/^\.\//, '');
    if (!clean || clean.startsWith('/') || clean.includes('\\') || clean.split('/').includes('..')) {
      throw Error('Invalid triage field paths');
    }
    return clean;
  }

  export function triage(input) {
    const { files, quick, local, knownCheck, highRisk } = input;
    for (const key of ['paths', 'risks', 'dependencies']) {
      if (input[key] !== undefined && !list(input[key])) throw Error('Invalid triage field ' + key);
    }
    const paths = input.paths === undefined ? null : [...new Set(input.paths.map(normalize))];
    if (paths && paths.length > files) throw Error('Invalid triage field paths');
    const risks = input.risks === undefined ? null : [...new Set(input.risks.map(item => item.trim().toLowerCase()))];
    const dependencies = input.dependencies === undefined ? null : [...new Set(input.dependencies.map(item => item.trim()))];
    const text = typeof input.description === 'string' ? input.description.toLowerCase() : '';
    const keywords = DESCRIPTION_KEYWORDS.filter(word => text.includes(word));
    const sensitive = SENSITIVE_PREFIXES.filter(prefix => (paths ?? []).some(path => hit(path, prefix)));
    const reasons = [];
    const add = (tier, code, detail) => reasons.push({ tier, code, detail });
    if (highRisk) add('Strict', 'high-risk-flag', 'highRisk is true');
    for (const risk of risks ?? []) {
      if (STRICT_RISKS.includes(risk)) add('Strict', 'risk-declared:' + risk, 'declared risk ' + risk);
    }
    if (files >= WIDE_FILES && sensitive.length) {
      add('Strict', 'wide-sensitive-scope', files + ' files (wide from ' + WIDE_FILES + ') touching ' + sensitive.join(', '));
    }
    if (files > QUICK_MAX_FILES) add('Standard', 'files-over-quick-limit', files + ' files, Quick allows ' + QUICK_MAX_FILES);
    if (!quick) add('Standard', 'quick-not-requested', 'operator did not request Quick');
    if (!local) add('Standard', 'not-local', 'change is not local');
    if (!knownCheck) add('Standard', 'no-known-check', 'no known check is available');
    for (const prefix of sensitive) add('Standard', 'sensitive-path:' + prefix, 'touches ' + prefix);
    for (const risk of risks ?? []) {
      if (!STRICT_RISKS.includes(risk)) add('Standard', 'risk-other:' + risk, 'declared risk ' + risk);
    }
    for (const word of keywords) add('Standard', 'risk-keyword:' + word, 'description mentions ' + word);
    if (dependencies?.length) add('Standard', 'dependencies-declared', dependencies.length + ' declared dependencies');
    if (!reasons.length) add('Quick', 'quick-eligible', 'small local change with a known check');
    const unknown = ['paths', 'risks', 'dependencies'].filter(key => input[key] === undefined);
    if (!text) unknown.push('description');
    return {
      recommended: reasons[0].tier,
      reasons,
      signals: {
        files, quick, local, knownCheck, highRisk,
        paths: paths ?? 'unknown', risks: risks ?? 'unknown', dependencies: dependencies ?? 'unknown',
        keywords: text ? keywords : 'unknown',
      },
      unknown,
    };
  }
  ```
  Done-when: `node --test test/factory-triage.test.js` проходить усі сім тестів; `grep -c "^import" scripts/factory-triage.mjs` дає 0; `grep -c "const QUICK_MAX_FILES = 3;" scripts/factory-triage.mjs` дає 1.

- [x] 2.2 Підключити triage до `intake`, додати дію `triage` і попередження `retriage`
  Files: scripts/factory-workflow.mjs
  Do: (1) Після рядка `import { fileURLToPath } from 'node:url';` додати рядок `import { triage, tiers } from './factory-triage.mjs';` і видалити рядок `const tiers = ['Quick', 'Standard', 'Strict'];`. (2) Замінити весь блок `function intake(input, prior) { ... }` (від рядка `function intake(input, prior) {` до його закривальної `}` перед `function save(file, state) {`) на два блоки:
  ```js
  function assess(input, prior) {
    const { description, ticket, files, quick, local, knownCheck, highRisk } = input;
    const budget = input.budget === undefined ? prior?.budget ?? 2 : input.budget;
    if ((ticket === undefined && description === undefined)
        || [ticket, description].some(v => v !== undefined && (typeof v !== 'string' || !v.trim()))
        || !positive(files) || !positive(budget)
        || ![quick, local, knownCheck, highRisk].every(v => typeof v === 'boolean')) {
      throw Error('Invalid scope, ticket or budget');
    }
    const identity = ticket ? 'ticket:' + ticket.trim() : 'description:' + description.trim();
    if (prior && (prior.identity !== identity || prior.budget !== budget)) {
      throw Error('Cannot change ticket identity or budget');
    }
    const assessment = triage(input);
    const chosen = input.tier;
    if (chosen !== undefined && !tiers.includes(chosen)) throw Error('Invalid tier');
    if (chosen !== undefined && tiers.indexOf(chosen) < tiers.indexOf(assessment.recommended)) {
      throw Error('Operator tier is below the triage recommendation');
    }
    return { identity, budget, chosen, assessment, tier: chosen ?? assessment.recommended };
  }

  function intake(input, prior) {
    const { identity, budget, chosen, assessment, tier } = assess(input, prior);
    if (prior && tiers.indexOf(tier) <= tiers.indexOf(prior.tier)) {
      if (prior.triage) {
        const next = {
          recommended: assessment.recommended, effective: prior.tier,
          source: chosen === undefined ? prior.triage.source : 'operator',
          reasons: assessment.reasons, signals: assessment.signals, unknown: assessment.unknown,
        };
        const { revision, ...old } = prior.triage;
        if (JSON.stringify(old) !== JSON.stringify(next)) prior.triage = { ...next, revision: revision + 1 };
      }
      return prior;
    }
    const reason = input.highRisk ? 'high-risk'
      : chosen !== undefined && chosen !== assessment.recommended ? 'operator-tier'
        : tier === 'Strict' ? 'triage-strict' : tier === 'Quick' ? 'small-local-known-check' : 'standard-scope';
    return {
      identity, budget, tier, reason, attempts: prior?.attempts ?? 0,
      triage: {
        recommended: assessment.recommended, effective: tier, source: chosen === undefined ? 'recommended' : 'operator',
        reasons: assessment.reasons, signals: assessment.signals, unknown: assessment.unknown,
        revision: (prior?.triage?.revision ?? 0) + 1,
      },
    };
  }
  ```
  (3) Після функції `taskStatus` додати:
  ```js
  function taskPaths(cwd, name) {
    const path = join(cwd, 'openspec/changes', name, 'tasks.md');
    if (!existsSync(path)) return 0;
    const found = new Set();
    for (const line of readFileSync(path, 'utf8').matchAll(/^[ \t]*Files:[ \t]*(.+)$/gm)) {
      for (const item of line[1].split(',')) {
        const entry = item.trim().replace(/^new file:\s*/i, '').replace(/`/g, '').trim();
        if (entry && !entry.startsWith('openspec/changes/')) found.add(entry);
      }
    }
    return found.size;
  }
  ```
  (4) У `workflow`: у списку дій замінити `['intake', 'start', 'verify', 'resume']` на `['intake', 'triage', 'start', 'verify', 'resume']`; умову `(action === 'intake' ? args.length !== 1 : args.length && !reviewed)` замінити на `(action === 'intake' || action === 'triage' ? args.length !== 1 : args.length && !reviewed)`; текст помилки замінити на `'Expected intake NAME FILE.json, triage NAME FILE.json, start NAME, verify NAME [--reviewed] or resume NAME'`. Одразу після рядка `const prior = existsSync(file) ? load(file) : null;` вставити:
  ```js
  if (action === 'triage') {
    const found = assess(load(resolve(cwd, args[0])), prior);
    return {
      ...found.assessment, effective: found.tier, current: prior?.tier ?? null,
      wouldRaise: Boolean(prior) && tiers.indexOf(found.tier) > tiers.indexOf(prior.tier), saved: false,
    };
  }
  ```
  (5) У `finish` замінити `return { tier, reason, attempts, budget, phase, next, failed };` на:
  ```js
    const result = { tier, reason, attempts, budget, phase, next, failed };
    if (state.triage) {
      result.triage = state.triage;
      if (taskPaths(cwd, name) > state.triage.signals.files) {
        result.retriage = 'Task files exceed declared scope; repeat intake with updated facts';
      }
    }
    return result;
  ```
  (6) У блоці запуску з командного рядка замінити `if (args[0] === 'intake' && args[2]) args[2] = resolve(args[2]);` на `if ((args[0] === 'intake' || args[0] === 'triage') && args[2]) args[2] = resolve(args[2]);`. Ніяких інших змін у `workflow` не вносити.
  Done-when: `node --test test/factory-workflow.test.js test/factory-triage.test.js test/factory-agents.test.js test/factory-codex-adapter.test.js` проходить (`test/factory-consumer-cli.test.js` встановлює пакет із tarball і стає зеленим лише після завдання 3.1, тож його червоний результат тут не є регресією); `grep -c "const tiers = " scripts/factory-workflow.mjs` дає 0; `grep -c "from './factory-triage.mjs'" scripts/factory-workflow.mjs` дає 1; `grep -c "saved: false" scripts/factory-workflow.mjs` дає 1.

- [x] 2.3 Додати підкоманду `factory triage`
  Files: bin/agent-orchestrator.js
  Do: Одразу після блоку `factoryCommand.command('intake <name> <file>')...action((name, file) => runWorkflow('intake', name, file));` додати:
  ```js
  factoryCommand.command('triage <name> <file>').allowExcessArguments(false)
    .description('Show the recommended Quick, Standard or Strict mode with reasons without saving state')
    .action((name, file) => runWorkflow('triage', name, file));
  ```
  Шлях `file` `runWorkflow` передає у `workflow`, який сам розв'язує його відносно `cwd`. Інших змін у файлі не вносити.
  Done-when: `node bin/agent-orchestrator.js factory triage --help` друкує рядок `Show the recommended Quick, Standard or Strict mode` і завершується кодом 0; `git diff --stat -- bin/agent-orchestrator.js` показує лише додані рядки (жодного видаленого).

## 3. Пакування та документація

- [x] 3.1 Додати модуль до пакета й описати `triage` у README
  Files: package.json, README.md
  Do: У `package.json` у масиві `files` одразу після рядка `"scripts/factory-workflow.mjs",` додати рядок `"scripts/factory-triage.mjs",`; більше нічого не змінювати. У `README.md` у розділі `## Local Factory workflow`, одразу після абзацу, що починається словами `Follow the returned \`/opsx:propose\` action`, додати новий абзац із заголовком-жирним `**Triage before launch.**`. Текст дослівно: «**Triage before launch.** Run `npx agent-orchestrator-kit factory triage "$name" "$ticket"` before intake to see the recommended mode (Quick, Standard or Strict), the ordered reasons, the signals used and the data you did not provide (`unknown`). The command saves nothing. The request accepts optional `paths` (touched files), `risks`, `dependencies` and `tier`. Paths under `bin/`, `scripts/`, `templates/`, `profiles/`, `openspec/specs/`, `.github/` or `package.json` require at least Standard, six or more files with such a path, or a declared risk such as `security`, require Strict. A `tier` you set can only be equal to or higher than the recommendation. Intake stores the assessment under `triage` in the workflow state, and a repeated intake refreshes it without changing the tier, budget, identity or attempts. When `tasks.md` lists more distinct `Files:` paths (paths under `openspec/changes/` are ignored) than the declared `files`, workflow output carries `retriage`; it is an advisory that can be a false positive, and repeating intake with updated facts clears it only when the new `files` is at least the number of counted `Files:` paths. The tier is never lowered after intake.»
  Done-when: `grep -c '"scripts/factory-triage.mjs"' package.json` дає 1; `grep -c "Triage before launch" README.md` дає 1; `npm pack --dry-run 2>&1 | grep -c "scripts/factory-triage.mjs"` дає 1; `node -e "JSON.parse(require('fs').readFileSync('package.json','utf8'))"` завершується кодом 0; `node --test test/factory-consumer-cli.test.js` проходить.

## 4. Перевірка та завершення

- [x] 4.1 Мутаційна перевірка нового коду
  Files: openspec/changes/add-factory-task-triage/tasks.md
  Do: Створити тимчасову копію проєкту й виконати список мутантів, не змінюючи робочого дерева: `tmp=$(mktemp -d); git ls-files -z --cached --others --exclude-standard | xargs -0 cp --parents -t "$tmp" 2>/dev/null; ln -s "$PWD/node_modules" "$tmp/node_modules"`. Для кожного мутанта скопіювати початкові `scripts/factory-triage.mjs` і `scripts/factory-workflow.mjs` у копію наново, застосувати один `sed -i` у `$tmp` і виконати `(cd "$tmp" && node --test test/factory-triage.test.js test/factory-workflow.test.js)`; очікування: ненульовий код (мутанта вбито). Мутанти: T1 у `scripts/factory-triage.mjs` `s/QUICK_MAX_FILES = 3/QUICK_MAX_FILES = 4/`; T2 там само `s/WIDE_FILES = 6/WIDE_FILES = 7/`; T3 там само `s/'bin\/', //`; T4 там само `s/if (highRisk) add/if (false) add/`; T5 там само `s/paths ?? 'unknown'/paths ?? []/`; T6 там само `s/recommended: reasons\[0\].tier/recommended: reasons.at(-1).tier/`; T7 у `scripts/factory-workflow.mjs` `s/< tiers.indexOf(assessment.recommended)/> tiers.indexOf(assessment.recommended)/`; T8 там само `s/taskPaths(cwd, name) > state.triage.signals.files/taskPaths(cwd, name) >= state.triage.signals.files/`; T9 там само `s/tiers.indexOf(tier) <= tiers.indexOf(prior.tier)/tiers.indexOf(tier) < tiers.indexOf(prior.tier)/`. Перед кожним застосуванням перевірити, що `sed` справді змінив файл (`cmp` початкового і мутованого дає відмінність), інакше мутант недійсний. Результати (таблиця T1–T9 із позначкою killed) записати лише в handoff, не в репозиторій. Видалити `$tmp`.
  Done-when: усі дев'ять мутантів T1–T9 завершуються ненульовим кодом тестів; `git status --short -- scripts test` після перевірки показує лише файли, змінені завданнями 1.1–3.1.

- [x] 4.2 Завершити Strict після незалежного перегляду
  Files: openspec/changes/add-factory-task-triage/tasks.md
  Do: Залишити цей пункт відкритим до успіху `node --test --test-concurrency=1 test/*.test.js`, `npx openspec validate add-factory-task-triage --strict`, `npx openspec validate --all --strict` та повної перевірки Factory після незалежного перегляду коду. Перед завершенням виконати `node scripts/factory-workflow.mjs triage add-factory-task-triage .agents/factory/add-factory-task-triage-request.json` і переконатися, що `saved` дорівнює false, а `recommended` дорівнює Strict. Результати записати лише в handoff. Після PASS позначити пункт виконаним.
  Done-when: `node scripts/factory-workflow.mjs verify add-factory-task-triage --reviewed` завершується повним PASS до закриття пункту.
