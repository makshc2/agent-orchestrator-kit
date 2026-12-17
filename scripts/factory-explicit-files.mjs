import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';

// A task can name files outside the project, for example a PDF from the downloads folder. Claude refuses
// reads outside its working directory when nobody can answer the prompt, so the named paths are
// pre-approved as read-only rules. Only paths written out in the task text qualify, and only if they exist.
const LIMIT = 12;
const SYSTEM_ROOTS = ['/etc', '/proc', '/sys', '/dev', '/boot', '/root', '/run'];
const SECRET_DIRS = ['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.password-store', '.pki', '.terraform.d'];
const SECRET_PAIRS = [['.config', 'gcloud'], ['.config', 'gh'], ['.config', 'op'], ['.local', 'share', 'keyrings']];
const SECRET_FILES = /^(?:id_[a-z0-9_]+|.*\.(?:pem|key|p12|pfx|kdbx|keystore|jks)|\.env(?:\..*)?|\.netrc|\.npmrc|\.pypirc|\.pgpass|\.git-credentials|credentials(?:\.json)?|secrets?(?:\.[a-z]+)?|known_hosts|authorized_keys)$/i;
// The rule list is passed as arguments, so a path must survive being split on spaces and commas.
const RULE_UNSAFE = /[\s,*?[\]{}()!#|<>"'`\\;]/u;
const PATH = /(?:^|[\s(\[{<=,;"'`])((?:~\/|\/)[^\s"'`<>()\[\]{},;|]{1,512})/gmu;
const TRAILING = /[.,:!?»]+$/u;

export function explicitPaths(text) {
  if (typeof text !== 'string') return [];
  const found = new Set();
  for (const match of text.matchAll(PATH)) found.add(match[1].replace(TRAILING, ''));
  return [...found];
}

function sensitive(real, home) {
  const parts = real.split('/').filter(Boolean);
  if (SYSTEM_ROOTS.some(root => real === root || real.startsWith(root + '/'))) return true;
  if (parts.some(part => SECRET_DIRS.includes(part))) return true;
  if (SECRET_PAIRS.some(pair => parts.some((_, i) => pair.every((segment, j) => parts[i + j] === segment)))) return true;
  if (SECRET_FILES.test(parts.at(-1) ?? '')) return true;
  // Reading the whole home directory or any parent of it is never "a named file".
  return real === '/' || real === home || home.startsWith(real + '/');
}

const inside = (path, root) => path === root || path.startsWith(root + sep);

function ruleFor(raw, cwd, home) {
  const expanded = raw.startsWith('~/') ? join(home, raw.slice(2)) : raw;
  let real;
  let info;
  try {
    real = realpathSync(expanded);
    info = statSync(real);
  } catch { return undefined; }
  if ((!info.isFile() && !info.isDirectory()) || RULE_UNSAFE.test(real) || sensitive(real, home)) return undefined;
  let project;
  try { project = realpathSync(cwd); } catch { project = cwd; }
  // The project is already readable, so no rule is needed for it.
  if (inside(real, project)) return undefined;
  return info.isDirectory() ? 'Read(/' + real + '/**)' : 'Read(/' + real + ')';
}

// Claude permission rules: `//path` is an absolute path. A file allows that file only; a directory allows
// everything below it, which is what lets Glob and Grep find files in a folder the task named.
export function explicitReadRules(text, { cwd = process.cwd(), home = process.env.HOME ?? homedir() } = {}) {
  const rules = [];
  for (const raw of explicitPaths(text)) {
    const rule = ruleFor(raw, cwd, home);
    if (rule && !rules.includes(rule)) rules.push(rule);
    if (rules.length === LIMIT) break;
  }
  return rules;
}
