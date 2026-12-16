import { accessSync, constants, readFileSync, realpathSync, statSync, lstatSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { adapterEnvironment } from './factory-agent-messages.mjs';
import { spawnTimed } from './factory-timeout.mjs';

const commands = {
  claude: ['claude', '--safe-mode', 'auth', 'status', '--json'],
  codex: ['codex', 'login', 'status'],
  cursor: ['cursor-agent', 'status', '--format', 'json'],
};

function identity(path) {
  const real = realpathSync(path);
  const stat = statSync(real);
  if (!stat.isFile()) throw Error('Not a file');
  return [real, stat.dev, stat.ino, stat.size, stat.ctimeMs];
}

function executable(provider, env) {
  const [name] = commands[provider === 'grok-cursor' ? 'cursor' : provider];
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    try {
      const path = join(dir, name);
      accessSync(path, constants.X_OK);
      return identity(path);
    } catch { /* Keep looking in the same absolute PATH entries used by preview. */ }
  }
}

export function providerExecutable(provider, env = process.env) {
  const binary = executable(provider, env);
  if (!binary) throw Object.assign(Error('Provider missing'), { code: 'ENOENT' });
  return binary[0];
}

export function installedProviders() {
  const found = {};
  for (const provider of Object.keys(commands)) {
    const binary = executable(provider, process.env);
    if (binary) found[provider] = binary;
  }
  return found;
}

const actions = {
  en: ['Check the CLI and sign in manually, then retry.', 'Use an adapter supporting', 'Use the CLI login without an API key override.'],
  uk: ['Перевірте CLI, увійдіть вручну й повторіть спробу.', 'Використайте адаптер із підтримкою', 'Увійдіть у CLI без перевизначення ключа API.'],
  pl: ['Sprawdź CLI, zaloguj się ręcznie i spróbuj ponownie.', 'Użyj adaptera obsługującego', 'Zaloguj się w CLI bez nadpisywania klucza API.'],
  es: ['Verifica la CLI, inicia sesión manualmente y vuelve a intentarlo.', 'Usa un adaptador compatible con', 'Inicia sesión en la CLI sin sustituir la clave de API.'],
  de: ['CLI prüfen, manuell anmelden und erneut versuchen.', 'Adapter verwenden mit Unterstützung für', 'Bei der CLI anmelden, ohne den API-Schlüssel zu überschreiben.'],
  fr: ['Vérifiez la CLI, connectez-vous manuellement et réessayez.', 'Utilisez un adaptateur compatible avec', 'Connectez-vous à la CLI sans remplacer la clé API.'],
  ja: ['CLI を確認し、手動でログインして再試行してください。', '次の機能に対応したアダプターを使用してください。', 'API キーを上書きせずに CLI にログインしてください。'],
  zh: ['请检查 CLI，手动登录后重试。', '请使用支持以下功能的适配器。', '请在不覆盖 API 密钥的情况下登录 CLI。'],
};

function authenticated(client, stdout, stderr) {
  if (client === 'codex') {
    if (stdout && stderr) return false;
    const status = stderr || stdout;
    return /^Logged in using (?:ChatGPT|access token|personal access token|Amazon Bedrock (?:API key|AWS access keys))$/.test(status)
      || /^(?:Logged in using API key|API key configured) - \S+(?:\r?\nAuthentication is checked when you send a request\.)?$/.test(status);
  }
  if (stderr) return false;
  if (client === 'adapter') return stdout === '{"authenticated":true}';
  const reply = JSON.parse(stdout);
  if (!reply || reply.error || reply.is_error || reply.message) return false;
  // JSON.parse keeps the last duplicate. Reject conflicting status fields.
  const keys = new Set();
  for (const [, key] of stdout.matchAll(/"(loggedIn|authMethod|status|isAuthenticated|hasAccessToken|hasRefreshToken)"\s*:/g)) {
    if (keys.has(key)) return false;
    keys.add(key);
  }
  if (client === 'claude') return reply.loggedIn === true && reply.authMethod !== 'none';
  // Cursor reports "authenticated" even if fetching the account failed.
  return reply.status === 'authenticated' && reply.isAuthenticated === true
    && reply.hasAccessToken === true && reply.hasRefreshToken === true;
}

function probe(group, cwd, env, language) {
  const { client, adapter, binary } = group;
  if (!binary) return 'ENOENT';
  let command = binary[0];
  let args;
  if (client === 'adapter') {
    if (!/^\/\/ factory-auth-status-v1\r?\n/.test(readFileSync(adapter, 'utf8'))) return 'UNSUPPORTED_ADAPTER';
    command = process.execPath;
    args = [adapter, '--factory-auth-status'];
    env = adapterEnvironment(env, language);
  } else {
    // These status commands inspect the stored login even when generation uses an environment key.
    if ((client === 'cursor' && env.CURSOR_API_KEY) || (client === 'codex' && env.CODEX_API_KEY)) return 'UNSUPPORTED_KEY';
    args = commands[client].slice(1);
  }
  const child = spawnTimed(command, args, {
    cwd, env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 5000, maxBuffer: 65536,
  });
  if (child.error) return ['ENOENT', 'EACCES', 'ETIMEDOUT', 'ENOBUFS'].includes(child.error.code) ? child.error.code : 'PROCESS_FAILED';
  if (child.signal || child.status !== 0) return 'AUTH';
  return authenticated(client, child.stdout.trim(), child.stderr.trim()) ? null : 'INVALID_STATUS';
}

function blocked({ providers, roles }, reason, language) {
  const [login, support, key] = actions[language] ?? actions.en;
  const action = reason === 'UNSUPPORTED_ADAPTER' ? support + ' factory-auth-status-v1.'
    : reason === 'UNSUPPORTED_KEY' ? key : login;
  const message = [providers.join(', '), roles.join(', '), reason, action].join(' · ');
  return { phase: 'auth-blocked', provider: providers[0], providers, roles, reason, message, next: message };
}

function current({ client, adapter }, env) {
  return client === 'adapter' ? identity(adapter) : executable(client, env);
}

// A single preflight has one cwd and one environment. Only routes using the
// same CLI and status protocol can share a check. Never cache across retries.
export function preflight(routes, cwd, language = 'en') {
  const env = { ...process.env };
  const groups = new Map();
  for (const [role, { provider, adapter }] of Object.entries(routes)) {
    const client = provider === 'grok-cursor' ? 'cursor' : ['adapter', 'grok'].includes(provider) ? 'adapter' : provider;
    const key = client === 'adapter' ? adapter : client;
    if (!groups.has(key)) groups.set(key, { client, adapter, providers: [], roles: [] });
    const group = groups.get(key);
    if (!group.providers.includes(provider)) group.providers.push(provider);
    group.roles.push(role);
  }
  for (const group of groups.values()) {
    try { group.binary = current(group, env); } catch { return blocked(group, 'ENOENT', language); }
  }
  for (const group of groups.values()) {
    let reason;
    try { reason = probe(group, cwd, env, language); } catch { reason = 'INVALID_STATUS'; }
    if (reason) return blocked(group, reason, language);
  }
  for (const group of groups.values()) {
    try {
      if (isDeepStrictEqual(current(group, env), group.binary)) continue;
    } catch { /* The checked program disappeared. */ }
    return blocked(group, 'EXECUTABLE_CHANGED', language);
  }
  return null;
}

// An explicit list is both an allow-list and an order of preference.
// null restores session detection. Persist only provider names, never login data.
export function providerOrder(value) {
  const base = process.env.XDG_CONFIG_HOME;
  const dir = join(base && isAbsolute(base) ? base : join(homedir(), '.config'), 'agent-orchestrator-kit');
  const file = join(dir, 'factory-providers.json');
  const info = path => lstatSync(path, { throwIfNoEntry: false });
  if (info(dir)?.isDirectory() === false || info(file)?.isFile() === false) throw Error('Invalid Factory providers path');
  let order = value;
  if (value === undefined) {
    if (!info(file)) return null;
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (!saved || Object.keys(saved).length !== 1) throw Error('Invalid Factory providers file');
    order = saved.order;
  }
  if (order !== null && (!Array.isArray(order) || !order.length || new Set(order).size !== order.length
      || !order.every(name => typeof name === 'string' && Object.hasOwn(commands, name)))) {
    throw Error('Expected a unique ordered list of providers (codex, claude, cursor)');
  }
  if (value !== undefined) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const temp = file + '.' + randomUUID();
    writeFileSync(temp, JSON.stringify({ order }) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temp, file);
  }
  return order;
}

export function providerAvailability(cwd, language, roles = [], answers = {}, installed = installedProviders()) {
  const order = providerOrder();
  const checks = {};
  const rejected = new Map();
  const choices = [];
  for (const provider of order ?? Object.keys(commands)) {
    if (!installed[provider]) {
      checks[provider] = 'missing';
      continue;
    }
    const selected = roles.filter(role => answers[role] === provider);
    const routes = Object.fromEntries((selected.length ? selected : roles.length ? roles : ['CLI'])
      .map(role => [role, { provider }]));
    const issue = preflight(routes, cwd, language);
    if (issue) {
      rejected.set(provider, issue);
      checks[provider] = issue.reason;
    } else {
      checks[provider] = 'authenticated';
      choices.push(provider);
    }
  }
  for (const provider of Object.keys(commands)) checks[provider] ??= 'disabled';
  const explicit = roles.map(role => answers[role]).filter(provider => provider !== undefined);
  const unavailable = explicit.find(provider => !choices.includes(provider));
  const refusal = unavailable !== undefined ? rejected.get(unavailable)
    : !choices.length ? rejected.values().next().value : undefined;
  return { order, choices, checks, refusal, unavailable };
}
