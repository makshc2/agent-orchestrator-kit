## 1. Перевірка пакета

- [x] 1.1 Зібрати статичні докази
  Files: new file: docs/factory-client-parity.md
  Do: Встановити tgz з .agents/factory/add-factory-consumer-cli у тимчасовий префікс. У двох чистих Git-проєктах із синтетичними GitHub та GitLab origin й окремими профілями без секретів виконати встановлений CLI update, sync і mcp-setup. Українською записати SHA-256, команди, фактичні файли, вибраний і пропущений VCS, launcher-шляхи Browser та Memory, навички й субагентів Cursor, Claude Code, Amp Code та Codex. Виключити виклики моделей та зовнішніх MCP.
  Done-when: Звіт містить результати обох origin для чотирьох клієнтів, включно з відсутніми файлами та перевіркою абсолютних шляхів Amp, wrappers Amp і TOML Codex.

## 2. Клієнтські докази

- [x] 2.1 Перевірити виявлення у клієнтах
  Files: new file: docs/factory-client-parity.md
  Do: В ізольованих копіях із чистим середовищем і тайм-аутами виконати доступні команди перегляду MCP Cursor Agent, Claude Code, Amp Code та Codex лише з локальними stdio-заглушками без секретів, моделей і зовнішніх MCP. Для Cursor порівняти той самий сервер окремо в .mcp.json та .cursor/mcp.json. Записати команди, версії, відповіді та ознаки старту або конкретну причину неможливості проби. Desktop оцінити окремо.
  Done-when: Звіт відрізняє виявлення, запуск заглушки й реального launcher-а, негативний результат, блокування та відсутність клієнта і дає кроки повторення.

- [x] 2.2 Сформулювати висновок за roadmap
  Files: new file: docs/factory-client-parity.md
  Do: Зіставити статичні та клієнтські докази з вимогами паритету openspec/specs/agentic-factory-roadmap/spec.md і openspec/specs/optional-mcp-setup/spec.md, додати посилання. Окремо оцінити portable Browser без зарахування native browser, VCS, Memory, навички й субагентів. Запропонувати виправлення або ручні перевірки кожної прогалини.
  Done-when: Україномовна матриця дає висновок для чотирьох клієнтів з обмеженнями доказів і наступними діями.

## 3. Strict

- [x] 3.1 Провести незалежне рев'ю та повну перевірку
  Files: new file: docs/factory-client-parity.md
  Do: Передати звіт незалежному рецензенту для звірки з результатами проб і критеріями паритету, виправити зауваження до доказів, виконати npm test, npx openspec validate verify-factory-client-parity --strict і git diff --check. Записати результати у свідчення Factory.
  Done-when: Незалежне рев'ю не має блокуючих зауважень, усі три команди успішні й у Factory є результати перевірок.
