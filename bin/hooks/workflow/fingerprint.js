import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  accessSync, closeSync, constants, lstatSync, openSync, readFileSync, readSync,
  readdirSync, readlinkSync, realpathSync, statSync,
} from 'node:fs';
import { delimiter, dirname, join, parse, relative, resolve, sep } from 'node:path';
import { setImmediate } from 'node:timers/promises';

import { PROOF_MARKER } from './learning-proof.js';

const PROGRESS_NAMES = ['handoff.md', 'checkpoint.json', 'metrics.json', 'decisions.md'];
const PACKAGE_INPUTS = [
  'package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock',
  'bun.lock', 'bun.lockb', 'node_modules',
];
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
// Test runners and bundlers write these folders while the verifier runs (Vitest keeps results.json in
// node_modules/.vite), so they are caches, not inputs: counting them made every run look like a concurrent write.
const TOOL_CACHES = new Set(['.cache', '.vite', '.vitest']);
const toolCache = path => {
  const parts = path.split('/');
  const at = parts.lastIndexOf('node_modules');
  return at >= 0 && TOOL_CACHES.has(parts[at + 1]);
};
const utf8 = new TextDecoder('utf8', { fatal: true, ignoreBOM: true });

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function git(projectDir, args, allowMissing = false) {
  const result = spawnSync('git', ['-C', projectDir, ...args], {
    timeout: 5000,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.signal || result.stderr.length) throw new Error('Git read failed');
  if (allowMissing && result.status === 1 && !result.stdout.length) return null;
  if (result.status !== 0) throw new Error('Git read failed');
  return utf8.decode(result.stdout);
}

function readHead(projectDir) {
  const head = git(projectDir, ['rev-parse', '--quiet', '--verify', 'HEAD^{commit}'], true);
  if (head !== null && OID.test(head.trim())) return head.trim();
  // Only a symbolic HEAD pointing at an absent branch is a valid unborn repository.
  const ref = git(projectDir, ['symbolic-ref', 'HEAD']).trim();
  if (head !== null || !ref.startsWith('refs/heads/')
    || git(projectDir, ['show-ref', '--verify', '--quiet', ref], true) !== null) {
    throw new Error('Invalid HEAD');
  }
  return null;
}

function normalizeTasks(text) {
  return text.replace(/^(\s*)- \[[xX]\]/gm, '$1- [ ]');
}

function gitPaths(projectDir, args) {
  const rows = git(projectDir, ['ls-files', '-z', ...args]).split('\0');
  if (rows.pop() !== '' || rows.includes('')) throw new Error('Incomplete Git listing');
  return rows.sort();
}

function indexEntries(projectDir, tasks, excluded) {
  const entries = [];
  for (const row of gitPaths(projectDir, ['--stage'])) {
    const match = row.match(/^(100644|100755|120000) ([a-f0-9]+) 0\t(.+)$/s);
    if (!match || !OID.test(match[2])) throw new Error('Unsupported or unmerged index entry');
    const [, mode, oid, path] = match;
    if (excluded(path)) continue;
    const digest = path === tasks ? sha256(normalizeTasks(git(projectDir, ['cat-file', 'blob', oid]))) : oid;
    entries.push([path, mode, digest]);
  }
  return entries;
}

function optional(read) {
  try {
    return read();
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// The running Node binary can be over 100 MB. Never cache project files or packages.
let runtime;
function fileDigest(path, buffer) {
  if (path !== process.execPath) return hashFile(path, buffer);
  const { dev, ino, size, mtimeNs, ctimeNs } = statSync(path, { bigint: true });
  const key = [dev, ino, size, mtimeNs, ctimeNs].join('/');
  if (runtime?.key !== key) runtime = { key, digest: hashFile(path, buffer) };
  return runtime.digest;
}

function hashFile(path, buffer) {
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  try {
    let count;
    while ((count = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, count));
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}

async function walk(projectDir, roots, tasks, excluded) {
  const entries = new Map();
  const buffer = Buffer.allocUnsafe(256 * 1024);
  const pending = [...roots].sort().map(path => [path, false]);
  while (pending.length) {
    const [path, required] = pending.pop();
    if (entries.has(path)) continue;
    const rel = relative(projectDir, path).split(sep).join('/');
    if (excluded(rel)) continue;
    const stat = required ? lstatSync(path) : optional(() => lstatSync(path));
    if (!stat) {
      entries.set(path, null);
    } else if (stat.isSymbolicLink()) {
      const target = realpathSync.native(path);
      entries.set(path, ['link', stat.mode, utf8.decode(readlinkSync(path, 'buffer')), target]);
      pending.push([target, true]);
    } else if (stat.isDirectory()) {
      entries.set(path, ['directory', stat.mode]);
      for (const name of readdirSync(path, 'buffer').map(bytes => utf8.decode(bytes)).sort()) {
        pending.push([join(path, name), true]);
      }
    } else if (stat.isFile()) {
      const digest = rel === tasks
        ? sha256(normalizeTasks(utf8.decode(readFileSync(path))))
        : fileDigest(path, buffer);
      entries.set(path, ['file', stat.mode, digest]);
    } else {
      throw new Error('Unsupported verification input');
    }
    // Give lease renewal timers a turn during large dependency walks.
    if (entries.size % 128 === 0) await setImmediate();
  }
  return [...entries];
}

function executable(projectDir, name, env) {
  const dirs = name.includes('/') || name.includes('\\') ? [''] : (env.PATH ?? '/usr/bin:/bin').split(delimiter);
  const extensions = process.platform === 'win32' && !/\.[^/]+$/.test(name)
    ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';') : [''];
  for (const dir of dirs) {
    for (const extension of extensions) {
      const path = resolve(projectDir, dir, name + extension);
      try {
        accessSync(path, constants.X_OK);
        if (statSync(path).isFile()) return path;
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error;
      }
    }
  }
  return null;
}

function toolPaths(projectDir, names, env) {
  const shell = process.platform === 'win32' ? env.ComSpec || 'cmd.exe' : '/bin/sh';
  const interpreter = executable(projectDir, shell, env);
  if (!interpreter) throw new Error('Shell unavailable');
  const paths = [process.execPath, interpreter];
  for (const name of names) paths.push(executable(projectDir, name, env));
  return paths;
}

function toolNames(command) {
  const names = [];
  const words = command.match(/(?:[^\s"';&|]+|"[^"]*"|'[^']*')+|[;&|]+/g) ?? [];
  let start = true;
  for (const word of words) {
    if (/^[;&|]/.test(word)) {
      start = true;
    } else if (start && /^PATH=/i.test(word)) {
      throw new Error('Command-specific PATH');
    } else if (start && !/^[a-zA-Z_]\w*=/.test(word)) {
      const name = word.replace(/^(['"])(.*)\1$/, '$2');
      if (!name || /[$`]/.test(name)) throw new Error('Dynamic executable');
      if (['exec', 'command'].includes(name)) continue;
      if (name.startsWith('-')) throw new Error('Unknown wrapper option');
      names.push(name);
      start = name === 'env' || name.endsWith('/env');
    }
  }
  return names;
}

async function digestTools(names, env, projectDir) {
  try {
    const tools = toolPaths(projectDir, names, env);
    const entries = await walk(projectDir, tools.filter(Boolean), null, () => false);
    return sha256(JSON.stringify([tools, entries]));
  } catch {
    return null;
  }
}

// Narrow commands are private. Keep only hashes of executable names so a
// report can resolve them again from PATH without saving command arguments.
export async function narrowTools(command, env, projectDir) {
  try {
    const names = toolNames(command);
    const refs = names.map(name => {
      if (!name.includes('/') && !name.includes(sep)) return sha256(name);
      const path = resolve(projectDir, name);
      const local = path.startsWith(projectDir + sep);
      const root = local ? projectDir : parse(path).root;
      return { local, parts: relative(root, path).split(sep).map(sha256) };
    });
    return { refs, digest: await digestTools(names, env, projectDir) };
  } catch {
    return null;
  }
}

export async function currentNarrowTools(refs, projectDir, env = process.env) {
  if (!Array.isArray(refs)) return null;
  const wanted = new Set(refs.filter(ref => typeof ref === 'string'));
  const found = new Map();
  function remember(name) {
    const id = sha256(name);
    if (wanted.has(id)) found.set(id, name);
  }
  for (const name of ['exit', 'true', 'false', 'echo', 'printf', 'test', ':', process.execPath]) remember(name);
  for (const dir of (env.PATH ?? '/usr/bin:/bin').split(delimiter)) {
    if (found.size === wanted.size) break;
    try {
      for (const name of readdirSync(resolve(projectDir, dir))) {
        remember(name);
        if (process.platform === 'win32') remember(name.replace(/\.(exe|cmd|bat|com)$/i, ''));
      }
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) return null;
    }
  }
  if (found.size !== wanted.size) return null;
  try {
    const names = refs.map(ref => {
      if (typeof ref === 'string') return found.get(ref);
      let path = ref.local ? projectDir : parse(projectDir).root;
      for (const part of ref.parts) {
        const name = readdirSync(path).find(entry => sha256(entry) === part);
        if (!name) throw new Error('Missing executable');
        path = join(path, name);
      }
      return path;
    });
    return digestTools(names, env, projectDir);
  } catch {
    return null;
  }
}

// What counts as a project input, shared by the full verification snapshot and the content-only one.
function inputRules(changeId, options) {
  const progress = 'openspec/changes/' + changeId + '/';
  const tasks = progress + 'tasks.md';
  const ignored = new Set(PROGRESS_NAMES.map(name => progress + name));
  const outputs = options.generatedOutputs ?? [];
  const excluded = path => ignored.has(path) || path === '.git' || path.startsWith('.git/') || toolCache(path)
    || path === '.agents/.hook-state' || path.startsWith('.agents/.hook-state/')
    || outputs.some(output => path === output || path.startsWith(output + '/'));
  return { progress, tasks, excluded };
}

// The files to read: every listed path, plus the package manifests and node_modules next to them.
function inputRoots(projectDir, paths, roots) {
  const dirs = new Set(['.']);
  for (const path of paths) {
    for (let dir = dirname(path); !dirs.has(dir) && dir !== dirname(dir); dir = dirname(dir)) dirs.add(dir);
  }
  for (const path of paths) roots.add(resolve(projectDir, path));
  for (const dir of dirs) {
    if (dir.split('/').includes('node_modules')) continue;
    for (const name of PACKAGE_INPUTS) {
      const path = resolve(projectDir, dir, name);
      if (lstatSync(path, { throwIfNoEntry: false })) roots.add(path);
    }
  }
  return roots;
}

async function snapshot(projectDir, changeId, options, env, readTestCommand) {
  const { progress, tasks, excluded } = inputRules(changeId, options);
  const head = readHead(projectDir);
  const index = indexEntries(projectDir, tasks, excluded);
  const others = gitPaths(projectDir, ['--others', '--exclude-standard']).filter(path => !excluded(path));
  const config = resolve(projectDir, '.agents/orchestrator.yaml');
  const command = readTestCommand(optional(() => readFileSync(config, 'utf8')));
  const tools = toolPaths(projectDir, toolNames(command), env);
  const paths = new Set([...index.map(([path]) => path), ...others, ...(options.ignoredInputs ?? []), tasks]);
  const roots = inputRoots(projectDir, paths, new Set([config, ...tools.filter(Boolean)]));
  const environment = sha256(JSON.stringify(Object.keys(env).sort()
    .filter(name => name !== PROOF_MARKER && env[name] !== undefined)
    .map(name => [name, String(env[name])])));
  const settings = Object.keys(options).sort().map(key => [key, options[key]]);
  const entries = await walk(projectDir, roots, tasks, excluded);
  const digest = sha256(JSON.stringify({
    head, index, others, entries, settings, environment, tools,
    node: process.version, platform: process.platform, arch: process.arch,
  }));
  const raw = path => {
    const file = resolve(projectDir, path);
    if (!optional(() => lstatSync(file))) return null;
    if (!statSync(file).isFile()) throw new Error('Invalid progress file');
    return sha256(readFileSync(file));
  };
  // Short per-path digests only name what changed between two reads. They never replace the combined digest.
  const files = Object.fromEntries(entries.map(([path, value]) =>
    [relative(projectDir, path).split(sep).join('/'), sha256(JSON.stringify(value)).slice(0, 12)]));
  return { digest, head, environment, files, tasksDigest: raw(tasks), handoffDigest: raw(progress + 'handoff.md') };
}

// The paths whose content differs between two reads, for the operator. Bounded, project paths only.
export function changedPaths(before, after, limit = 20) {
  const found = ['head', 'environment'].filter(label => before?.[label] !== after?.[label]).map(label => '(' + label + ')');
  const left = before?.files ?? {};
  const right = after?.files ?? {};
  for (const path of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
    if (left[path] !== right[path]) found.push(path);
  }
  return found.slice(0, limit).map(path => path.slice(0, 200));
}

export async function fingerprint(projectDir, changeId, options = {}, env = process.env) {
  try {
    const { readTestCommand } = await import('./evidence.js');
    const first = await snapshot(projectDir, changeId, options, env, readTestCommand);
    const second = await snapshot(projectDir, changeId, options, env, readTestCommand);
    const unstable = JSON.stringify(first) !== JSON.stringify(second);
    return { ...second, unstable, ...(unstable && { changed: changedPaths(first, second) }) };
  } catch {
    return { unstable: true, digest: null, head: null, environment: null, tasksDigest: null, handoffDigest: null };
  }
}

// The content of the project and nothing else: no git state (HEAD, staged blobs), no environment variables, no tools
// found on PATH, no Node version. A Factory approval is bound to this digest. The same files must keep it when they
// are staged or committed, or when another shell, terminal or toolchain asks; only an edit of a file may change it.
async function treeSnapshot(projectDir, changeId, options) {
  const { progress, tasks, excluded } = inputRules(changeId, options);
  const listed = [...gitPaths(projectDir, []), ...gitPaths(projectDir, ['--others', '--exclude-standard'])];
  const paths = new Set([...listed.filter(path => !excluded(path)), ...(options.ignoredInputs ?? []), tasks]);
  const config = resolve(projectDir, '.agents/orchestrator.yaml');
  const roots = inputRoots(projectDir, paths, new Set([config]));
  // A path inside the project is named relative to it, so moving the folder does not change the digest.
  const name = path => {
    const rel = relative(projectDir, path).split(sep).join('/');
    return rel === '' || rel.startsWith('..') ? path : rel;
  };
  // A file that is not there adds nothing, whether or not git still lists it.
  const entries = (await walk(projectDir, roots, tasks, excluded)).filter(([, value]) => value !== null)
    .map(([path, value]) => [name(path), value]);
  const settings = Object.keys(options).sort().map(key => [key, options[key]]);
  const raw = path => {
    const file = resolve(projectDir, path);
    if (!optional(() => lstatSync(file))) return null;
    if (!statSync(file).isFile()) throw new Error('Invalid progress file');
    return sha256(readFileSync(file));
  };
  return {
    digest: sha256(JSON.stringify({ scope: 'tree', entries, settings })),
    files: Object.fromEntries(entries.map(([path, value]) => [path, sha256(JSON.stringify(value)).slice(0, 12)])),
    tasksDigest: raw(tasks),
    handoffDigest: raw(progress + 'handoff.md'),
  };
}

export async function treeFingerprint(projectDir, changeId, options = {}) {
  try {
    const first = await treeSnapshot(projectDir, changeId, options);
    const second = await treeSnapshot(projectDir, changeId, options);
    const unstable = JSON.stringify(first) !== JSON.stringify(second);
    return { ...second, unstable, ...(unstable && { changed: changedPaths(first, second) }) };
  } catch {
    return { unstable: true, digest: null, files: null, tasksDigest: null, handoffDigest: null };
  }
}
