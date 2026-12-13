# Паритет клієнтів Factory · 13 грудня 2026

## Повторна перевірка після fix-factory-client-parity

**Обидва дефекти генерації виправлено.** Cursor Agent знаходить сервери через створений пакетом файл, Amp бачить абсолютні шляхи з кореня й підтеки. Повний паритет виконання залишається непідтвердженим.

Перевірено локальний архів `agent-orchestrator-kit-0.26.0.tgz` із SHA-256 `8b66d0085d8ae56d1eb3cd1594b2c10cb7ad638b288be4a63a0b49daf16f555a`. Версія збігається з попередньою, вміст відрізняється. В обох чистих проєктах встановлений CLI успішно виконав `init --profile generic --ci none`, `update`, `sync`, `mcp-setup` та `status`. Статичні перевірки прикладів, навичок і субагентів пройшли.

Нижче **V** означає тільки `github` для GitHub і тільки `gitlab` для GitLab, **M** — Memory, **B** — Browser, **F** — Figma. Результати однакові для обох origin. Остання колонка показує кількість записів `start` / `initialize` / `tools/list` за одну пробу на одному origin. Клієнти можуть запускати один сервер кілька разів.

| Клієнт і вхідний файл | Виявлення й дозвіл | Події заглушок |
|---|---|---|
| Cursor Agent 2026.12.10-bbb5732, лише згенерований `.cursor/mcp.json` | M B F V очікують схвалення. До дозволу Browser повертає 1. Після `mcp enable` для M B V усі три повернули `parity_ping` | 6 / 6 / 3 |
| Той самий Agent, контроль лише з `.mcp.json` | Порожній список, Browser відсутній | 0 / 0 / 0 |
| Claude Code 2.1.346, `.mcp.json` | M B F V перейшли з Pending approval до Connected після дозволу в тимчасовому профілі | 4 / 4 / 4 |
| Amp 0.0.1797163260-g3cc5a8, `.amp/settings.json` | І в корені, і в `sub/` видно M B F V. Для M B V аргументи мають вигляд `/work/proj/scripts/<name>-mcp-launcher.cjs`, F зберігає відносний шлях. Без ключа `approve` та `doctor` вимагають входу, офлайн повертають 1 | 0 / 0 / 0 у кожній пробі |
| Codex 0.177.4, `.codex/config.toml` | Після довіри проєкту M B V увімкнені, `app-server` повернув `parity_ping` для кожного | 6 / 6 / 6 |

У кожній із 12 проб збережено оригінальний файл відповідного клієнта й адресу проєкту в контейнері. За перевіреними шляхами розміщено тільки локальні заглушки. Моделі, реальні MCP та Cursor Desktop у повторній перевірці не запускали. Для остаточного висновку потрібні авторизовані перевірки Amp і Desktop та окрема перевірка справжніх серверів. Зміну origin без очищення конфігів перевірено тестами для трьох JSON. Повторний вибір VCS у Codex TOML залишено поза межами виправлення.

## Історичний результат до виправлення

**Повного паритету немає.** У двох чистих проєктах Cursor Agent пропустив кореневий `.mcp.json`, який створив пакет. Коли єдиною зміною розташування конфігурації було копіювання тих самих байтів у `.cursor/mcp.json` замість кореневого файла, клієнт побачив чотири сервери. Після схвалення трьох із них він отримав інструмент від кожного. В Amp усі шляхи відносні всупереч [вимозі roadmap](../openspec/specs/agentic-factory-roadmap/spec.md).

### Що встановив пакет

Локальний `agent-orchestrator-kit-0.26.0.tgz` з пілота `add-factory-consumer-cli`, SHA-256
`4c1206248b8e1ea59d8372ce0becb35787bac861498527d578cbc026e839db4c`.
Linux x64, Node 22.23.4. Для обох origin встановлений CLI успішно виконав `init --profile generic --ci none`, `update`, `sync`, `mcp-setup` із Browser за замовчуванням і `status`.

У таблиці M означає `memory`, B означає `browser`, F означає `figma`. У кожній колонці відсутній інший VCS.

| Клієнт і файл після setup | github.com/example/probe.git | gitlab.com/example/probe.git |
|---|---|---|
| Cursor Agent, `.cursor/mcp.json` | файла немає | файла немає |
| Claude Code і передбачений kit шлях Cursor, `.mcp.json` | M B F github | M B F gitlab |
| Amp Code, `.amp/settings.json` | M B F github | M B F gitlab |
| Codex, `.codex/config.toml` | M B github | M B gitlab |

Для кожного запису команда — `node`, єдиний аргумент — `scripts/memory-mcp-launcher.cjs`, `scripts/browser-mcp-launcher.cjs` або аналогічний `scripts/<назва>-mcp-launcher.cjs`. Усі п’ять файлів існують. Приклади `.agents/mcp.json.example`, `.agents/amp.settings.json.example` і `.agents/codex.config.toml.example` містять усі п’ять записів з однаковими шляхами, включно з обома VCS. Генерація прикладів і вибір VCS відповідають [optional-mcp-setup](../openspec/specs/optional-mcp-setup/spec.md). Figma є лише в прикладі Codex серед його MCP-конфігурацій. Варто уточнити очікування для її активації окремо.

В обох проєктах `status` показав для Memory і Browser `ok`, для Figma та вибраного VCS `not configured`, для іншого VCS `skipped (no origin match)`. Ця діагностика не доводить, що клієнт запустив сервер.

### Що вдалося відтворити у клієнтах

Результати CLI однакові для обох origin. Кожна проба отримала окремий HOME і лише один конфіг із перевіреними аргументами. Замість справжніх launcher-файлів за тими самими шляхами лежали локальні stdio-заглушки. Доказ старту — запис `start` у власному журналі проби. Для підтвердження обміну перевірено `initialize` і `tools/list` з робочої теки `/work/proj`. Заглушка оголошувала лише `parity_ping`. Викликів `tools/call`, запитів до моделей і підключень до зовнішніх MCP не було.

| Клієнт | Виявлення | Запуск і межа доказу |
|---|---|---|
| Cursor Agent 2026.12.10-bbb5732, тільки `.mcp.json` | `mcp list` повернув 0 і `No MCP servers configured` | `list-tools browser` повернув 1, `not found in config`. Стартів немає |
| Той самий Agent, тільки `.cursor/mcp.json` | 4 записи, `needs approval`. Навіть із `--trust` Browser до схвалення повернув 1 | Після `mcp enable` для M, B і вибраного VCS усі три `list-tools` повернули 0 і `parity_ping`. F не схвалювали |
| Claude Code 2.1.346 | `claude mcp list` показав 4 × `Pending approval` | Після дозволу в тимчасовому профілі 4 × `Connected`, обмін з усіма чотирма |
| Amp Code 0.0.1797163260-g3cc5a8 | `amp mcp list` показав 4 записи Workspace, код 0. Дані облікового запису недоступні | `mcp approve browser` і `mcp doctor` повернули 1, `No API key found`, вхід заблокований офлайн. Стартів немає, працездатність відносних шляхів невідома |
| Codex 0.177.3 | До довіри проєкту список порожній, після неї 3 × `enabled` | `app-server` в ефемерному треді без ходу моделі повернув `parity_ping` для M, B і вибраного VCS. Є попередження про недоступність вкладених user namespaces для sandbox Codex. Виконання команд моделлю не перевіряли |

**Cursor Desktop 3.34.14** (збірка `7150af14776f93fecc5aa6e07b0ad37930f6e920`). Окремо відкрили дві копії GitHub із заглушками в Xvfb, із чистими профілями та окремими каталогами розширень. Перший запуск у bwrap зупинився на SUID sandbox Electron. Лише в одноразовому ізольованому просторі без мережі повторили з `--no-sandbox` і сеансовою D-Bus. Обидва вікна показали GROK BUILD і вимогу входу, у кореневій пробі також діалог keyring. Стартів немає. Виявлення в Desktop **невідоме**. Усі чотири CLI були доступні, Amp встановили тимчасово. Блокування входу й відсутність клієнта слід позначати окремо.

### Навички та субагенти

В обох проєктах у `.agents/skills/` є 8 спільних навичок, 8 `opsx-*` і 12 `subagent-*`. Зіставлено з 12 джерелами `.agents/subagents/*.md`.

| Клієнт | Що перевірено |
|---|---|
| Cursor і Claude Code | У кожного 8 побайтово однакових копій спільних SKILL.md у власній теці skills і 12 файлів із тілами джерел у відповідній теці agents |
| Amp | 12 обгорток у спільних skills містять тіла й інструкцію запускати окремого субагента. У додатковій копії GitHub `amp skills list` заблокований входом |
| Codex | Усі 12 `.codex/agents/<name>.toml` містять відповідне тіло в `developer_instructions`. У копії GitHub зі спільними навичками `skills/list` після довіри повернув усі 28 шляхів проєкту |

Це підтверджує генерацію. Фактичне делегування й ізоляцію тредів не перевіряли. У Claude `agents --json` перелічує фонові сеанси, тож його порожній результат не враховано.

### Рекомендовані наступні перевірки та зміни

1. Додати підтримку `.cursor/mcp.json` у setup зі збереженням користувацьких записів і кореневого файла Claude. Перевірити повторний setup і зміну origin. У Desktop з авторизованим тестовим профілем і штатною ізоляцією відкрити кожну копію окремо, перевірити список MCP, схвалити Browser, звірити журнал і `parity_ping`.
2. Генерувати абсолютні шляхи в локальному конфігу Amp для Memory, Browser і VCS. Залишити приклади переносними. Повторити з авторизованим тестовим профілем із кореня й підтеки, перевірити повторну генерацію після перенесення проєкту.
3. До підтвердження паритету запустити справжні launcher-и в кожному клієнті в окремо підготовленому середовищі. Для portable Browser перевірити локальну сторінку без токена, для Memory — запис і читання в тимчасовому сховищі, для кожного VCS — читання тестового репозиторію з мінімальними правами. Native browser Cursor не зараховується. У цьому пілоті реальна робота всіх трьох типів MCP залишається неперевіреною.
4. У кожному клієнті перевірити вибір спільної навички та делегування однієї ролі за журналом окремого треду, зокрема для Amp. Це потребує окремого запуску з бюджетом на моделі.

## Повторення CLI-проб

На Linux із bwrap, GNU timeout, Git, Python 3.11+, Node, встановленими Cursor Agent, Claude і Codex виконайте перший блок із кореня репозиторію. Він створить тимчасову теку й перейде до неї. Потрібні виконувані файли клієнтів, доступні через PATH, і checkout із виправленнями. Встановлення Amp потребує доступу до npm перед ізоляцією. Запишіть блоки нижче у відповідні файли в цій теці. Запускайте лише з чистими профілями всередині контейнера. Дозвіл Claude для всіх серверів призначений виключно для перевірених заглушок.

```bash
lab=$(mktemp -d)
npm pack --pack-destination "$lab"
tgz=$(find "$lab" -name "*.tgz" -print -quit)
sha256sum "$tgz"
cd "$lab"
mkdir home display
npm install --prefix "$lab/kit" --offline --no-audit --no-fund --ignore-scripts "$tgz"
env -i PATH="$PATH" HOME="$lab/home" npm install --prefix "$lab/amp-cli" --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org @sourcegraph/amp@0.0.1797163260-g3cc5a8
```

<details>
<summary>Файли для повторення</summary>

`box`

```bash
#!/bin/bash
set -eu
b=$(dirname "$(realpath "$0")")
mkdir -p "$b/$1"/{home,proj,xdg}
chmod 700 "$b/$1/xdg"
exec timeout -k 3 35 bwrap --unshare-net --unshare-pid --die-with-parent --new-session --clearenv \
 --ro-bind /usr /usr --ro-bind /etc /etc --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run \
 --ro-bind "$(dirname "$(dirname "$(realpath "$(which node)")")")" /tools/node \
 --ro-bind "$(dirname "$(realpath "$(which cursor-agent)")")" /tools/ca \
 --ro-bind "$(realpath "$(which claude)")" /tools/bin/claude \
 --ro-bind "$(realpath "$(which codex)")" /tools/bin/codex \
 --ro-bind "$b/amp-cli/node_modules/@ampcode/cli-linux-x64/amp" /tools/bin/amp \
 --ro-bind "$b/display" /display --ro-bind "$b/kit" /kit --bind "$b/$1" /work \
 --setenv HOME /work/home --setenv XDG_RUNTIME_DIR /work/xdg --setenv XDG_CONFIG_HOME /work/home/.config \
 --setenv PATH /kit/node_modules/.bin:/tools/bin:/tools/ca:/tools/node/bin:/usr/bin:/bin \
 --setenv NO_COLOR 1 --setenv npm_config_offline true --setenv OPENSPEC_TELEMETRY 0 --setenv DO_NOT_TRACK 1 --setenv CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC 1 --setenv GIT_ALLOW_PROTOCOL file \
 --chdir /work/proj "${@:2}"
```

`setup`

```bash
set -e
git init -q
git remote add origin "https://$1.com/example/probe.git"
echo '{"name":"pilot","version":"1.0.0","private":true}' >package.json
for op in 'init --profile generic --ci none' update sync mcp-setup status; do
  agent-orchestrator-kit $op >../${op%% *}.log 2>&1 || { tail ../${op%% *}.log; exit 1; }
done
```

`static.py`

```python
from pathlib import Path
import json,tomllib
for h in ('github','gitlab'):
 p=Path(h+'-ok/proj')
 assert (p/'.cursor/mcp.json').is_file()
 for f,key in [('mcp.json','mcpServers'),('amp.settings.json','amp.mcpServers'),('codex.config.toml','mcp_servers')]:
  servers=(tomllib if 'toml' in f else json).loads((p/'.agents'/(f+'.example')).read_text())[key]
  assert set(servers)==set('memory browser figma github gitlab'.split())
  for k,v in servers.items():
   assert v['command']=='node' and v['args']==[f'scripts/{k}-mcp-launcher.cjs'] and (p/v['args'][0]).is_file()
 for c in ['.claude','.cursor']:
  skills=list((p/c/'skills').glob('*/SKILL.md'))
  assert len(skills)==8
  for s in skills: assert s.read_bytes()==(p/'.agents/skills'/s.parent.name/'SKILL.md').read_bytes()
 src=list((p/'.agents/subagents').glob('*.md'))
 assert len(src)==12
 for s in src:
  body=s.read_text().split('---',2)[2].strip()
  for c in ['.claude','.cursor']:assert body in (p/c/'agents'/s.name).read_text()
  w=(p/'.agents/skills'/('subagent-'+s.stem)/'SKILL.md').read_text()
  assert 'isolated subagent' in w and body in w
  t=tomllib.loads((p/'.codex/agents'/(s.stem+'.toml')).read_text())
  assert t['developer_instructions'].strip()==body,s
 print(h,'OK')
```

`prep`

```python
import sys,json,tomllib,shutil,pathlib as pl
label,kind,host=sys.argv[1:]
if kind=='amp-sub':kind='amp'
p=pl.Path(label)/'proj'
p.mkdir(parents=True)
s=pl.Path(host+'-ok/proj')
file={'amp':'.amp/settings.json','codex':'.codex/config.toml','cursor':'.cursor/mcp.json'}.get(kind,'.mcp.json')
dest=p/file
dest.parent.mkdir(exist_ok=True)
shutil.copyfile(s/file,dest)
conf=tomllib.loads(dest.read_text())['mcp_servers'] if kind=='codex' else json.loads(dest.read_text())['amp.mcpServers' if kind=='amp' else 'mcpServers']
assert set(conf)==({'memory','browser',host} if kind=='codex' else {'memory','browser',host,'figma'})
(p/'scripts').mkdir()
for k,v in conf.items():
    path=f'scripts/{k}-mcp-launcher.cjs'
    arg='/work/proj/'+path if kind=='amp' and k!='figma' else path
    assert v=={'command':'node','args':[arg]}
    shutil.copyfile('stub.cjs',p/path)
```

`stub.cjs`

```javascript
const fs = require('node:fs')
const tool = 'parity_ping'
const mark = method => fs.appendFileSync('/work/seen', JSON.stringify([require('node:path').basename(__filename), process.cwd(),method])+'\n')
mark('start')
require('node:readline').createInterface({input:process.stdin}).on('line', line=>{
  const {method,id,params}=JSON.parse(line)
  mark(method)
  if (id===undefined) return
  const result=method==='initialize' ? {protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'local-probe',version:'1'}} :
    method==='tools/list' ? {tools:[{name:tool,description:'Local test only',inputSchema:{type:'object',properties:{}}}]} :
    method==='tools/call' ? {content:[{type:'text',text:'pong'}]} : {}
  console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
})
```

`suite`

```bash
set -eu
h=$1
k=$2
run() {
  rc=0
  timeout 10 "$@" || rc=$?
  echo "$* rc=$rc"
}
git init -q
case "$k" in
 root|cursor)
 run cursor-agent --trust mcp list
 run cursor-agent --trust mcp list-tools browser
 if [ "$k" = cursor ]; then
   for server in memory browser "$h"; do
     run cursor-agent --trust mcp enable "$server"
     run cursor-agent --trust mcp list-tools "$server"
   done
 fi ;;
 claude)
 run claude mcp list
 mkdir -p "$HOME/.claude"
 echo '{"enableAllProjectMcpServers":true}' >"$HOME/.claude/settings.json"
 run claude mcp list ;;
 amp|amp-sub)
 if [ "$k" = amp-sub ]; then mkdir sub; cd sub; fi
 run amp mcp list
 run amp mcp approve browser
 run amp mcp doctor ;;
 codex)
 run codex mcp list
 mkdir -p "$HOME/.codex"
 printf '[projects."/work/proj"]\ntrust_level="trusted"\n' > "$HOME/.codex/config.toml"
 run codex mcp list
 run python3 ../codex.py ;;
esac
```

`codex.py`

```python
import subprocess,json
p=subprocess.Popen(['codex','app-server'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
def send(method,params,i=None):
    obj=dict(method=method,params=params)
    if i is not None:obj['id']=i
    print(json.dumps(obj),file=p.stdin,flush=True)
    if i is None:return
    for line in p.stdout:
        x=json.loads(line)
        if x.get('id')==i:
            if 'error' in x: print(x['error'])
            return x.get('result',{})
send('initialize',{'clientInfo':{'name':'probe','version':'1.0.0'},'capabilities':{'experimentalApi':True}},1)
send('initialized',{})
t=send('thread/start',{'ephemeral':True,'cwd':'/work/proj'},2)
print(list(t.keys()))
data=send('mcpServerStatus/list',{'threadId':t['thread']['id']},3)
print(list(data.keys()))
print([(s['name'],list(s['tools'])) for s in data.get('data',[])])
p.terminate()
```

</details>

Після збереження файлів виконайте в цій самій теці один раз. Для нового запуску створіть нову теку. Код 124 означає тайм-аут. Перевіряйте також коди окремих команд у `result` і склад серверів у `seen`.

```bash
set -eu
chmod +x box
for h in github gitlab; do
  mkdir "$h-ok"
  cp setup "$h-ok/"
  ./box "$h-ok" bash ../setup "$h"
  for k in root cursor claude amp amp-sub codex; do
    label="$h-$k"
    python3 prep "$label" "$k" "$h"
    cp suite codex.py "$label/"
    ./box "$label" bash ../suite "$h" "$k" >"$label/result" 2>&1
    cat "$label/result"
    if test -f "$label/seen"; then sort -u "$label/seen"; fi
  done
done
python3 static.py
```
