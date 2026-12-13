# Готовність двох проєктів до роботи з Factory

> Оновлення для `add-factory-consumer-cli`. Висновки про відсутність workflow стосуються початкового пакета. [Повторний пілот](#повторний-пілот-з-локальним-cli) перевіряє нову локальну збірку до публікації.

13 грудня 2026 · `verify-factory-consumer-readiness` · [Попередній пілот](pilot-factory-cross-project.md)

**Рекомендація — продовжити локальну роботу й відкласти старт платформи Phase 4.** У двох чистих клонах встановлений kit після явного налаштування блокує непогоджені коміти, синхронізує навички й перевіряє передачу роботи. Оператор усе ще не може відтворити повний цикл Factory з одного встановленого пакета. Для Cursor немає активного файлу MCP у перевіреному проєктному шляху. Фактичні інтеграції із сервісами й паритет чотирьох клієнтів залишаються непідтвердженими.

## Що перевірено

| Спостереження | Activity Watch | Agent Factory Control Plane |
|---|---|---|
| База ізольованого клону | `fa2bed3` | `a968b48` |
| Встановлення і `update` з каталогу споживача | 0 і 0, CLI 0.26.0 | 0 і 0, CLI 0.26.0 |
| Після update → після sync | 21 stale → 21 ok | 12 stale → 12 ok |
| Вибір за синтетичним origin | GitLab, GitHub пропущено | GitHub, GitLab пропущено |
| Статус до додаткового mcp-setup | Memory ok, GitLab not configured | Memory ok, GitHub not configured |
| Файли архівних рішень у Git | 11 | 8 |
| Читання першого рішення з HEAD | Успіх | Успіх |
| Тестовий запис у decisions і локальному Memory JSON | Знайдено для обох runtime | Знайдено для обох runtime |

Пакет отримано з kit на базі `4ec7cfb` через `npm pack` із вимкненими lifecycle-скриптами. SHA-256 архіву `agent-orchestrator-kit-0.26.0.tgz` у цьому запуску — `c7d0d8591422108af7c90f1b73bac7a757c86dfb8b4d0353f52cb7801a38e2e3`. Це локальний архів, публікацію в реєстрі не перевіряли. Пакет і дві залежності встановлено окремо над кожним клоном, поза його маніфестами. Поточний каталог CLI — корінь відповідного клону. Перевірено шлях `node_modules/agent-orchestrator-kit/bin/agent-orchestrator.js` у кожному префіксі, зокрема в дочірньому процесі `npx` під час коміту. Залежності застосунків не встановлювали.

## Фаза 1 · Git і MCP

До `hooks-setup` у клонів немає активного pre-commit та `core.hooksPath`. Після підключення обидва використовують локальний `.githooks/pre-commit`. У всіх шести спробах SHA-256 поетапно підготовленої правки був однаковий — `c054ef6ef2b61ad8aafa82026d50a3a6fa88c2a4b2a288268d573900b0eac7b2`.

| Умова | Очікування | Activity Watch | Control Plane | Ознака в журналі |
|---|---|---|---|---|
| Рев’ю потрібне, файла немає | Блокування | 1, HEAD той самий | 1, HEAD той самий | no review.md |
| Рев’ю потрібне, є APPROVE | Пропуск | 0, HEAD змінився | 0, HEAD змінився | review gate passed |
| Рев’ю вимкнене, файла немає | Пропуск | 0, HEAD змінився | 0, HEAD змінився | review not required |

Це тест розпізнавання синтетичного вердикту. Незалежність рецензента в цих тестових комітах не перевіряється. Початкова прогалина в підключенні усувається окремою командою в клоні. Робочі репозиторії не переналаштовували.

### Клієнти після sync та mcp-setup --no-browser

У таблиці наведено назви знайдених посилань на launcher у файлах проєкту. Для двох споживачів на диску є всі п’ять скриптів у `scripts/`. Статус конфігурації сам по собі не доводить доступності сервісу.

| Клієнт і перевірений шлях | Activity Watch | Control Plane |
|---|---|---|
| Cursor · `.cursor/mcp.json` | Файл відсутній, 21 SKILL.md у дзеркалі | Файл відсутній, 17 SKILL.md у дзеркалі |
| Claude Code · `.mcp.json` | Memory, Figma, GitLab, 21 SKILL.md | Memory, Figma, Browser, GitHub, 17 SKILL.md |
| Amp · `.amp/settings.json` | Memory, Figma, GitLab | Memory, Figma, GitHub |
| Codex · `.codex/config.toml` | Memory, GitLab, 12 агентів TOML | Memory, GitHub, 12 агентів TOML |

У Control Plane посилання на GitHub і Browser уже існували в `.mcp.json` до mcp-setup. Параметр `--no-browser` не видаляв чинні записи. Обидва файли прикладів у `.agents/` містять обидва VCS. Їх виключено з оцінки активних конфігурацій. Персональні налаштування IDE та реальні виклики MCP не досліджували.

## Фаза 2 · Навички та рішення

Перевірка status рахує налаштовані навички. Кількість файлів у дзеркалі може бути більшою. У спільному каталозі `.agents/skills` знайдено 41 і 37 файлів SKILL.md відповідно, у `.amp/skills` — жодного в обох клонах. В обох status є 12/12 навичок субагентів і 8/8 opsx. Наявність файлів не доводить їх завантаження клієнтом.

Новий запис із синтетичним маркером перевірено в `decisions.md` і `.cursor/memory.json`. Після коміту рішення для cloud повторно прочитано через `git show`. Це локальне дзеркало. Відновлення через живий Memory MCP не перевіряли.

## Фаза 3 · Передача роботи

Обидва клони отримали власний локальний bare remote. Коди відповідають очікуванням. Статус чистоти стосується каталогу тестової зміни. Оновлені файли kit поза ним не входять до цієї перевірки.

| Записаний runtime і стан | Очікуваний код | Activity Watch | Control Plane | Спостереження |
|---|---|---|---|---|
| local, артефакти поза Git | 0 | 0 | 0 | Попередження зі шляхом зміни |
| cloud, артефакти поза Git | 1 | 1 | 1 | Помилка зі шляхом зміни |
| cloud, коміт лише локально | 1 | 1 | 1 | Випередження на один коміт, підказка push |
| cloud, локальний remote синхронізовано | 0 | 0 | 0 | cloud-check passed, HEAD дорівнює upstream і гілці в bare |

Це симуляція перевірки Git. Запуск зовнішнього хмарного агента, доступ до віддаленого хостингу та відновлення після мережевого збою залишаються поза вибіркою.

## Доставка Factory і рішення про подальші дії

У пакеті є CLI та немає `scripts/factory*.mjs`. Перевірка списку команд і довідки в обох коренях дала однаковий результат. Локальні адаптери з попереднього пілота не використовували.

| Операція | Activity Watch | Control Plane |
|---|---|---|
| start | Команди workflow немає | Команди workflow немає |
| verify | Є hooks verify, відсутній workflow verify | Є hooks verify, відсутній workflow verify |
| report | hooks report виконався, UNAVAILABLE / no-evidence | hooks report виконався, UNAVAILABLE / no-evidence |
| resume | Команди workflow немає | Команди workflow немає |

Для синтетичної зміни не запускали тести споживача, тому відсутність доказу у звіті очікувана. Опція hooks verify потребує прив’язаної сесії. Її виконання в цьому досліді не перевірялося.

За [критеріями фаз 1–3](../openspec/specs/agentic-factory-roadmap/spec.md) обидва проєкти мають локальні підтвердження роботи гейта після підключення, Git-рішень та правил завершення сесії. Залишаються прогалини в підтвердженні паритету клієнтів. Для наступної зміни пропонуємо перевірити штатну доставку локального workflow через пакет із явним коренем проєкту для усіх операцій. Окремо звірити шлях MCP Cursor і перевірити доступні інтеграції в дозволених середовищах. Після цього повернутися до рішення про Phase 4 в окремій explore-сесії та оформити власну зміну за умови схвалення. Платформу цим пілотом не запущено.

## Відтворення

Запустіть блок із кореня kit у Bash на Linux. Звірено з Node.js 22.23.4, npm 12.2.2 і Git 2.53.0. Потрібні GNU coreutils, tar, сусідні локальні репозиторії з указаними комітами і два архіви в стандартному кеші npm. Перевірка читає лише два об’єкти кешу за SHA-512 з package-lock.json. Якщо об’єкт відсутній, підготовка зупиниться до інсталяції. Мережевий fallback відсутній.

Запуск створює тимчасові коміти та виконує push тільки до локальних bare-репозиторіїв. Git дозволяє лише транспорт file. У звіті залишаються підсумки, тимчасовий каталог автоматично видаляється. Наприкінці кожної проби порівнюються HEAD, статус, хеш diff та хеш локальної конфігурації оригіналу. Для обох збіг підтверджено.

```bash
env -i PATH="$PATH" CACHE="$HOME/.npm" KIT="$PWD" bash <<'PILOT'
set -euo pipefail
umask 077
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
export HOME="$tmp/home" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export GIT_ALLOW_PROTOCOL=file GIT_TERMINAL_PROMPT=0 GIT_TEMPLATE_DIR="$tmp/empty"
export npm_config_offline=true npm_config_ignore_scripts=true npm_config_audit=false
export npm_config_update_notifier=false npm_config_fund=false npm_config_loglevel=error npm_config_cache="$tmp/cache"
export DO_NOT_TRACK=1 OPENSPEC_TELEMETRY=0
mkdir "$HOME" "$GIT_TEMPLATE_DIR"
cd "$tmp"
node <<'JS'
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { packages } = require(process.env.KIT + '/package-lock.json')
for (const name of ['commander', 'picocolors']) {
  const { integrity, version } = packages['node_modules/' + name]
  const hex = Buffer.from(integrity.slice(7), 'base64').toString('hex')
  const base = process.env.CACHE + '/_cacache/content-v2/sha512/'
  const data = fs.readFileSync(base + hex.slice(0,2) + '/' + hex.slice(2,4) + '/' + hex.slice(4))
  if (createHash('sha512').update(data).digest('hex') !== hex) throw Error(name)
  fs.writeFileSync(name + '-' + version + '.tgz', data)
}
JS
pkg="$tmp/$(npm pack "$KIT")"
sha256sum "$pkg"
tar tzf "$pkg" > package.list
grep -E '^package/(scripts/factory|bin/agent-orchestrator.js)' package.list
snapshot() {
  git --no-optional-locks -C "$1" rev-parse HEAD
  git --no-optional-locks -C "$1" status --porcelain=v1
  git --no-optional-locks -C "$1" diff --binary HEAD | sha256sum
  git -C "$1" config --local --list | sha256sum
}
probe() (
  name=$1 base=$2 host=$3
  src="$KIT/../$name"
  snapshot "$src" > "$tmp/$name.before"
  mkdir "$tmp/$name"
  cd "$tmp/$name"
  npm install --no-save --prefix "$PWD" "$pkg" "$tmp"/{commander-12.1.0,picocolors-1.1.1}.tgz
  export PATH="$PWD/node_modules/.bin:$PATH"
  cli="$PWD/node_modules/agent-orchestrator-kit/bin/agent-orchestrator.js"
  git clone -q --no-local --no-checkout "$src" project
  cd project
  git switch -q -c pilot "$base"
  git config user.name Pilot
  git config user.email pilot@example.invalid
  git remote set-url origin "https://$host/example/pilot.git"
  git rev-parse --short HEAD
  test "$(git rev-parse --show-toplevel)" = "$PWD"
  test "$(realpath "$(command -v agent-orchestrator-kit)")" = "$cli"
  kit() { agent-orchestrator-kit "$@"; }
  kit --version
  kit --help > ../help
  kit hooks --help > ../hooks
  grep -E 'factory|start |verify |resume |report ' ../help ../hooks || true
  kit hooks verify --help | sed -n 1p
  kit hooks report --help | sed -n 1p
  kit update > ../update 2>&1
  kit status > ../before 2>&1
  kit sync > ../sync 2>&1
  kit status > ../after 2>&1
  for f in ../before ../after; do
    awk '/^Skill health/{on=1;next} on && !NF{exit} on{print $NF}' "$f" | sort | uniq -c
    grep -E '^  (memory|github|gitlab) ' "$f"
  done
  for dir in .agents/skills .cursor/skills .claude/skills .amp/skills .codex/agents; do
    echo "$dir $(find "$dir" -type f \( -name SKILL.md -o -name '*.toml' \) 2>/dev/null | wc -l || :)"
  done
  clients() {
    for f in .cursor/mcp.json .mcp.json .amp/settings.json .codex/config.toml \
             .agents/mcp.json.example .agents/amp.settings.json.example; do
      echo "$f"
      if test -f "$f"; then
        grep -Eo '[a-z]+-mcp-launcher.cjs' "$f" | sort -u | xargs
      else echo absent; fi
    done
  }
  clients
  kit mcp-setup --no-browser > ../mcp 2>&1
  clients
  ls scripts/*mcp-launcher.cjs
  git ls-tree -r --name-only HEAD openspec/changes/archive |
    grep '/decisions.md$' > ../known
  path=$(head -1 ../known)
  git show "HEAD:$path" | grep '^[-*] ' > /dev/null
  wc -l < ../known
  test ! -x "$(git rev-parse --git-path hooks/pre-commit)"
  test -z "$(git config --get core.hooksPath || :)"
  kit hooks-setup
  test "$(git config --local core.hooksPath)" = .githooks
  test -x .githooks/pre-commit
  change=readiness-probe
  dir=openspec/changes/$change
  mkdir "$dir"
  echo 'Design: none' > "$dir/proposal.md"
  cfg=.agents/orchestrator.yaml
  grep 'require_spec_review: true' "$cfg"
  cp "$cfg" ../original
  cat > ../trace.cjs <<'JS'
const fs = require('node:fs')
if (process.argv.includes('gate-check') && process.argv.includes('--staged') &&
    fs.realpathSync(process.argv[1]) === process.env.PROBE_CLI)
  fs.writeFileSync(process.env.PROBE_TRACE, 'installed')
JS
  attempt() {
    echo '// review probe' > src/readiness-probe.js
    git add src/readiness-probe.js
    git diff --cached | sha256sum
    old=$(git rev-parse HEAD)
    rc=0
    PROBE_CLI="$cli" PROBE_TRACE="$tmp/$name/$1.trace" NODE_OPTIONS="--require=$tmp/$name/trace.cjs" \
      git commit -qm "$1" > "../$1.log" 2>&1 || rc=$?
    echo "$1 rc=$rc"
    if test "$old" = "$(git rev-parse HEAD)"; then echo unchanged; else echo moved; fi
    grep -E 'review gate|review not required' "../$1.log" || tail -5 "../$1.log"
    test -s "../$1.trace"
  }
  attempt missing
  test "$rc" = 1 && test "$old" = "$(git rev-parse HEAD)" || exit 1
  grep -q "no review.md" ../missing.log
  echo 'Verdict: APPROVE' > "$dir/review.md"
  attempt approved
  test "$rc" = 0 && test "$old" != "$(git rev-parse HEAD)" || exit 1
  grep -q "review gate passed" ../approved.log
  git switch -qc disabled "$base"
  rm "$dir/review.md"
  sed -i 's/require_spec_review: true/require_spec_review: false/' "$cfg"
  attempt disabled
  test "$rc" = 0 && test "$old" != "$(git rev-parse HEAD)" || exit 1
  grep -q "review not required" ../disabled.log
  cp ../original "$cfg"
  git switch -q pilot
  remote="$tmp/$name/remote.git"
  git init -q --bare "$remote"
  git remote set-url origin "$remote"
  test "$(git remote get-url --push origin)" = "$remote"
  git push -qu origin pilot
  persist() {
    kit handoff "$change" --runtime "$1" --agent-id probe --platform codex \
      --model offline-probe --no-metrics --closed-role Explorer \
      --done probe --decisions "probe-decision-$1" --blocked none \
      --next-command "/opsx:propose $change" --next-role spec-architect \
      > "../persist-$1" 2>&1
    grep -F -- "runtime: $1" "$dir/handoff.md"
    grep -Fq "probe-decision-$1" "$dir/decisions.md"
    grep -Fq "probe-decision-$1" .cursor/memory.json
  }
  check() {
    rc=0
    kit handoff "$change" --cloud-check > "../$1" 2>&1 || rc=$?
    echo "$1 rc=$rc ahead=$(git rev-list --count '@{u}..HEAD')"
    tail -5 "../$1"
    test "$rc" = "$2"
  }
  persist local
  check local-dirty 0
  persist cloud
  check cloud-dirty 1
  git add "$dir"
  git commit -qm handoff
  git show "HEAD:$dir/decisions.md" | grep -Fq probe-decision-cloud
  git show "HEAD:$dir/handoff.md" | grep -Fq 'runtime: cloud'
  check unpublished 1
  git push -q origin pilot
  test "$(git rev-parse HEAD)" = "$(git rev-parse '@{u}')"
  test "$(git rev-parse HEAD)" = "$(git --git-dir="$remote" rev-parse refs/heads/pilot)"
  check published 0
  kit hooks report --change "$change" --json > ../report.json
  node -e 'console.log("hook checks:",require("../report.json").checks.map(x=>[x.status,x.reason]))'
  snapshot "$src" | cmp - "$tmp/$name.before"
)
probe activity-watch fa2bed3 gitlab.com
probe agent-factory-control-plane a968b48 github.com
PILOT
```

## Повторний пілот з локальним CLI

13 грудня 2026 · `add-factory-consumer-cli`. Локальний npm-архів kit на базі `4ec7cfb` із правками цієї зміни має версію 0.26.0 та SHA-256 `4c1206248b8e1ea59d8372ce0becb35787bac861498527d578cbc026e839db4c`. Це ідентичність перевіреної збірки, публікації в реєстрі не було. Перший і повторний архіви мають різний вміст за тієї самої версії.

| Перевірка | Activity Watch | Agent Factory Control Plane |
|---|---|---|
| База та робочий каталог | fa2bed3 · `$run/activity-watch` | a968b48 · `$run/agent-factory-control-plane` |
| Прямий npm test з архівом | 897/897 | 226/226 |
| intake → start → verify → resume | proposal → apply → verified → human-pr | proposal → apply → verified → human-pr |
| report --json | full PASS · `f4d56f5fbddc0c4b` | full PASS · `047bd8e3e9040e72` |
| Спроби перевірки | 1 із 2 | 1 із 2 |

Усі п’ять операцій в обох клонах повернули код 0. Git підтвердив виключення обох записів стану в кожному проєкті. Відтворено попередні зміни Standard із уже схваленими матеріалами. Прямі тести вимірюють результат на тому самому коді поза Factory. Кількість тестів збігається з [попереднім запуском](pilot-factory-cross-project.md). Тести не перевіряють запуск провайдера, живі інтеграції MCP чи відповідність клієнтів. Висновки про ці обмеження залишаються чинними.

У попередній пробі з `--save-dev` npm записав шлях file до архіву в package.json. В Activity Watch тест узгодженості інструментів вимагав точну версію 0.21.0 із kit_version. Пройшли 896 із 897 тестів, у Control Plane — 226 із 226. Чисті клони з `--no-save` зберегли обидва маніфести й усі перевірки. При постійному оновленні залежності в Activity Watch потрібно погодити версію пакета з конфігурацією проєкту.

### Як повторити

З кореня kit запустіть окремий Bash із локальним кешем залежностей обох проєктів. Потрібні дві вихідні робочі копії попереднього пілота з незакоміченими правками та каталогами OpenSpec за вказаними шляхами. Сценарій переносить їх у чисті клони, не копіює приватні стани й запускає встановлений бінарний файл. Виконуйте тільки з довіреними тестовими командами. Після перевірки журналів видаліть надрукований тимчасовий каталог.

```bash
set -euo pipefail
export npm_config_offline=true npm_config_loglevel=error DO_NOT_TRACK=1 OPENSPEC_TELEMETRY=0
export GIT_ALLOW_PROTOCOL=file GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
run=$(mktemp -d)
echo "$run"
pkg="$run/$(npm pack --ignore-scripts --pack-destination "$run")"
sha256sum "$pkg"
trial() (
  repo=$1 base=$2 name=$3 last=$4 files=$5
  src="$HOME/orca/workspaces/$repo/$name"
  test "$(git -C "$src" rev-parse --short HEAD)" = "$base"
  git clone --no-local --no-checkout -q "../$repo" "$run/$repo"
  cd "$run/$repo"
  git switch -qc pilot "$base"
  git -C "$src" diff --binary HEAD -- src tests | git apply
  cp -R "$src/openspec/changes/$name" openspec/changes/
  npm install --offline --no-save --ignore-scripts --no-audit --no-fund "$pkg"
  git diff --exit-code -- package.json package-lock.json
  test "$(realpath node_modules/.bin/agent-orchestrator-kit)" = "$PWD/node_modules/agent-orchestrator-kit/bin/agent-orchestrator.js"
  npx --offline agent-orchestrator-kit --version
  npm test > "../$repo.log" 2>&1
  grep -E 'Test Files|Tests  ' "../$repo.log"
  tasks="openspec/changes/$name/tasks.md"
  sed -i "/^- \[x\] $last /s/\[x\]/[ ]/" "$tasks"
  printf '{"ticket":"pilot","files":%s,"quick":false,"local":true,"knownCheck":true,"highRisk":false}\n' "$files" > "../$repo.json"
  factory() { npx --offline agent-orchestrator-kit factory "$1" "$name" "${@:2}"; }
  factory intake "../$repo.json"
  factory start
  factory verify
  sed -i "/^- \[ \] $last /s/\[ \]/[x]/" "$tasks"
  factory resume
  factory report --json > "../$repo-report.json"
  node -e 'console.log(require(process.argv[1]).checks)' "../$repo-report.json"
  git check-ignore ".agents/factory/workflows/$name.json" ".agents/factory/$name.json"
)
trial activity-watch fa2bed3 fix-invalid-retry-after-dates 2.1 3
trial agent-factory-control-plane a968b48 add-compact-session-metrics 3.1 4
```
