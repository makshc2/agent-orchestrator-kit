## 1. Вибір і оцінка

- [x] 1.1 Додати локальне визначення мови
  Files: new file: scripts/factory-language.mjs, new file: scripts/factory-messages.mjs, new file: scripts/factory-design-messages.mjs, new file: scripts/factory-session-messages.mjs, new file: scripts/factory-agent-messages.mjs, new file: scripts/factory-cli-messages.mjs, new file: test/factory-language.test.js, package.json
  Do: Для uk/en/pl/es/de/fr/ja/zh додати профілі й каталоги з перевіркою ключів і підстановок, розділити каталоги за сферами дизайну, сесії, агентів, CLI та діалогу, включити модулі в пакет. На копії NFC нижнього регістру пропустити код, цитати, URL, шляхи, опції й ID. Рахувати різні характерні слова, фрази й однозначні ознаки за два бали, спільні слова за один. Вибрати єдиного лідера від двох балів, інакше підтримуваний основний код project.agent_language або en. Перевіряти коди за каталогом.
  Done-when: node --test test/factory-language.test.js перевіряє всі мови, змішані описи, нічию, порожній вхід, ID, невідомі коди й паритет каталогів офлайн.

- [x] 1.2 Узгодити оцінки перекладів
  Files: new file: scripts/factory-language.mjs, scripts/factory-prompt-plan.mjs, scripts/factory-triage.mjs, scripts/factory-design.mjs, test/factory-triage.test.js, test/factory-prompt.test.js
  Do: Об’єднати словоформи всіх восьми профілів після відокремлення дизайн-джерела з межами Unicode, запереченнями й усуненням дублікатів категорій. Зберегти шляхи, кількості, пороги, порядок правил, винятки технічних заголовків, UI-перевірок і API, відмінність risk-keyword від високого ризику prompt.
  Done-when: node --test test/factory-triage.test.js test/factory-prompt.test.js підтверджує однакові обсяг, ризики, дизайн і режим для перекладів та змішаного опису.

## 2. Діалог і стан

- [x] 2.1 Локалізувати планування та згоду
  Files: scripts/factory-prompt-plan.mjs, scripts/factory-prompt.mjs, new file: scripts/factory-messages.mjs, templates/.agents/commands/factory-prompt.md, scripts/factory-design.mjs, scripts/factory-figma.mjs, new file: scripts/factory-design-messages.mjs, test/factory-design.test.js, test/factory-prompt.test.js
  Do: Почати чат із factory prompt --json з описом без answers.mode. Для CLI й чату визначати мову за відсутності request.language, перевіряти та повертати код через scope, джерело, дизайн і переоцінку. Додати код у приватний ticket для offerDigest і confirmation та назву в план. Локалізувати всі питання, ціни, відповіді й помилки вісьмома мовами, зіставити з номерами, псевдонімами та канонічними діями. Розділити 3+1, запуск і скасування. Передати мову в designReason, captureDesign і Figma. Локалізувати пояснення, власну прозу нового design-brief.md, обмеження й попередження включно з растровим входом і відсутністю зразка. Зберегти заголовки, поля, дані джерела й активи.
  Done-when: node --test test/factory-prompt.test.js test/factory-design.test.js на імітаторах перевіряє мову брифу й попереджень, незмінність формальних заголовків, джерельних даних і байтів активів, перше питання без запису, незмінність сум, окремі згоди та відхилення невідомої відповіді й старих погоджень після зміни коду.

- [x] 2.2 Зберегти вибір для NAME
  Files: scripts/factory-workflow.mjs, scripts/factory.mjs, scripts/factory-status.mjs, scripts/factory-prompt.mjs, new file: scripts/factory-language.mjs, test/factory-workflow.test.js, test/factory-status.test.js
  Do: Атомарно записати triage.language з ticket або визначити з прямого опису навіть за ID. Зберегти при заміні triage й ескалації поза identity та фактами ревізії. Читати без переходу за посиланнями за NAME, для старих станів використати description identity й запасне правило без запису. Віддати у status JSON лише додатковий перевірений workflow.language.
  Done-when: node --test test/factory-workflow.test.js test/factory-status.test.js покриває чергування двох мов, перезапуск, повторний intake, старий стан, посилання й відсутність витоку опису.

## 3. Виконання та відновлення

- [x] 3.1 Прив’язати мову до запуску
  Files: scripts/factory-agents.mjs, scripts/factory-analysis.mjs, scripts/factory-prompt.mjs, scripts/factory-live.mjs, test/factory-agents.test.js, test/factory-live.test.js
  Do: Додати позначений код у прив’язку нових запусків. Звіряти зі станом і наявним ticket до резервування включно з Quick, після відновлення й перед синтезом. Зберегти стару прив’язку за відсутності коду в старому стані.
  Done-when: node --test test/factory-agents.test.js test/factory-live.test.js доводить відмову без виклику й списання при підміні та успішне відновлення старого запуску.

- [x] 3.2 Передати мову кожній ролі
  Files: scripts/factory-prompt.mjs, scripts/factory-agents.mjs, scripts/factory-analysis.mjs, scripts/factory-live.mjs, scripts/factory-providers.mjs, scripts/factory-codex-adapter.mjs, new file: scripts/factory-messages.mjs, new file: scripts/factory-agent-messages.mjs, test/factory-codex-adapter.test.js, test/factory-providers.test.js, test/factory-agents.test.js
  Do: Провести перевірений код через Quick, усі ролі, три аналізи, повтори й синтез. У закритому контексті дозволити необов’язковий код. Перед даними подати локалізовані інструкції вісьмома мовами з вимогою відповідної прози результатів, артефактів і рев’ю та збереження формальних заголовків і коду. Для grok і --adapter задати FACTORY_TASK_LANGUAGE і FACTORY_TASK_INSTRUCTIONS лише дитині без зміни stdin чи повторів заради перекладу.
  Done-when: node --test test/factory-codex-adapter.test.js test/factory-providers.test.js test/factory-agents.test.js перевіряє інструкції всіх маршрутів на імітаторах, протокол і незмінність глобального оточення.

- [x] 3.3 Локалізувати CLI і звіт
  Files: scripts/factory.mjs, scripts/factory-status.mjs, scripts/factory-live.mjs, scripts/factory-agents.mjs, new file: scripts/factory-messages.mjs, new file: scripts/factory-cli-messages.mjs, bin/agent-orchestrator.js, bin/hooks/workflow/pr-report.js, test/factory-consumer-cli.test.js, test/pr-report.test.js
  Do: Передати каталог задачі у вивід CLI для статусів, бюджетів, підказок і безпечних помилок без сирих даних адаптера. Лише для Factory Markdown зі збереженим кодом локалізувати всю власну прозу й підсумок перевірок у рендерері для восьми мов без замін у готовому тексті. Зберегти технічні значення й групування статусів.
  Done-when: node --test test/factory-consumer-cli.test.js test/pr-report.test.js звіряє локалізовані рядки й лічильники, старий Markdown, незмінність hooks і байтів JSON.

- [x] 3.4 Відновлювати мову сесії
  Files: bin/agent-orchestrator.js, new file: scripts/factory-messages.mjs, bin/session-recovery.js, new file: scripts/factory-session-messages.mjs, templates/.agents/rules/session-handoff.mdc, templates/.agents/skills/agent-orchestration/SKILL.md, test/instruction-mirrors.test.js, test/restore-recovery-briefing.test.js
  Do: Для поточного NAME застосувати перевірену мову Factory перед project.agent_language у restore навіть без handoff, секції Prompt і stdout. Додати тексти вісьмома мовами зі збереженням лімітів, полів, команд, карти ролей, протоколу батьківського агента й винятку archive без запису конфігурації. Синхронізувати session-exit правила й дзеркала SKILL.md. У buildRecoveryBriefing приймати необов’язковий каталог лише для Factory, формувати пояснення, запитання й текст пропусків до обрізання, зберегти поведінку hooks. Перекласти older entries, more omitted і рольову прозу, зберегти заголовки, мітки полів, джерела, HARD STOP, conductor і службові рядки Memory.
  Done-when: node --test test/restore-recovery-briefing.test.js перевіряє різні мови задачі й проєкту, повне й неповне відновлення та звичайну сесію поза Factory. Багатобайтовий неповний бриф локалізовано до обрізання, максимум 40 рядків, 4096 байтів і 200 символів у рядку, джерела збережено, hooks без каталогу дають попередній результат. Проходить node --test test/instruction-mirrors.test.js.

## 4. Постачання

- [x] 4.1 Перевірити встановлений пакет і описати межі
  Files: test/factory-consumer-cli.test.js, docs/factory-prompt-intake.md, docs/reference.md, README.md, package.json
  Do: Задокументувати вісім мов, запасний вибір, перенесення коду, повторне погодження й межі відповідальності зовнішніх адаптерів. Додати офлайн-сценарій встановленого архіву з імітаторами від першого питання до звіту після перезапуску та відновлення старого стану.
  Done-when: node --test test/factory-consumer-cli.test.js підтверджує українську, англійську й польську у встановленому пакеті та сумісність старого стану без мережі.
