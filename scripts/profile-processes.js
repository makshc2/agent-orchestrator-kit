// Loaded by --import only in diagnostic test workers. Never forward the
// preload to CLI children, whose internal Git operations overlap their caller.
import childProcess from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join, resolve } from 'node:path';

const commands = new Set(('init update sync status gate-check archive hooks-setup hooks verify report factory complete ' +
  'mcp-setup figma-setup figma-status figma-fetch memory-setup knowledge learning rules handoff checkpoint metrics').split(' '));
const actions = new Set(('enable disable status bind snapshot worker prompt ceiling intake triage start verify resume ' +
  'budget-check report watch run pause stop record-correction export scan list decide observe enforce check complete').split(' '));

function firstCommit(cwd) {
  // Inspect the fixture's unborn branch without starting another Git process.
  const git = join(cwd, '.git');
  try {
    const head = readFileSync(join(git, 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref: ')) return false;
    const ref = head.slice(5);
    if (existsSync(join(git, ref))) return false;
    const packed = join(git, 'packed-refs');
    return !existsSync(packed) || !readFileSync(packed, 'utf8').includes(' ' + ref + '\n');
  } catch {
    return true; // init && add && commit starts without a .git directory
  }
}

function classify([file, ...args], cwd) {
  if (!file) return;
  const name = basename(file).replace(/\.exe$/, '');
  if ((name === 'sh' || name === 'bash') && args[0] === '-c' && typeof args[1] === 'string') {
    return shellCategory(args[1], cwd);
  }
  if (name === 'git') {
    while (args[0] === '-C' || args[0] === '-c') {
      const [flag, value] = args.splice(0, 2);
      if (flag === '-C') cwd = resolve(cwd, value);
    }
    if (args[0] === 'commit') return firstCommit(cwd) ? 'git:first-commit' : 'git:commit';
    return ['init', 'add'].includes(args[0]) ? 'git:' + args[0] : 'git:other';
  }
  if (name === 'node' || name === 'nodejs') {
    // Several tests preload a clock or a mock before the CLI entry point.
    while (args.length) {
      if (['--import', '--require', '-r'].includes(args[0])) args.splice(0, 2);
      else if (/^--(?:import|require)=/.test(args[0])) args.shift();
      else break;
    }
    return classifyScript(args);
  }
  return classifyScript([file, ...args]);
}

function classifyScript([script, command, action]) {
  if (!script || !/^agent-orchestrator(?:\.js|-kit)?$/.test(basename(script))) return;
  if (!commands.has(command)) return 'cli:other';
  const nested = ['factory', 'hooks', 'rules', 'learning'].includes(command) && actions.has(action);
  return 'cli:' + command + (nested ? ' ' + action : '');
}

// Only parse the shell forms used by the suite. Quoted paths and messages
// remain single tokens. A compound invocation owns exactly one duration.
function shellCategory(command, cwd) {
  const parts = [[]];
  for (const [word] of command.matchAll(/"[^"]*"|'[^']*'|&&|\|\||[;|]|[^\s;&|]+/g)) {
    if (['&&', '||', ';', '|'].includes(word)) parts.push([]);
    else parts.at(-1).push(word.replace(/^['"]|['"]$/g, ''));
  }
  const categories = parts.map(part => classify(part, cwd));
  if (parts.length === 1) return categories[0];
  if (categories.some(Boolean)) return 'compound:' + categories.map(c => c || 'other').join('+');
}

export function instrument(cp, record) {
  function begin(category) {
    const start = performance.now();
    return failed => record({ category, ms: performance.now() - start, failed });
  }

  for (const method of ['execSync', 'spawnSync', 'execFileSync']) {
    const original = cp[method];
    cp[method] = function (file, args, options) {
      const cwd = (Array.isArray(args) ? options : args)?.cwd ?? process.cwd();
      const category = method === 'execSync' ? shellCategory(file, cwd)
        : classify([file, ...Array.isArray(args) ? args : []], cwd);
      if (!category) return original.apply(this, arguments);
      const finish = begin(category);
      let failed = true;
      try {
        const result = original.apply(this, arguments);
        failed = method === 'spawnSync' && (result.status !== 0 || Boolean(result.error));
        return result;
      } finally {
        finish(failed);
      }
    };
  }

  // spawn, execFile (including promisify's custom implementation) and exec
  // all go through this method. Leave callbacks and error listeners intact.
  const proto = cp.ChildProcess.prototype;
  const spawn = proto.spawn;
  proto.spawn = function (options) {
    const { file, args } = options;
    const cwd = options.cwd ?? process.cwd();
    const category = classify([file, ...args.slice(1)], cwd);
    if (!category) return spawn.apply(this, arguments);
    const finish = begin(category);
    try {
      const result = spawn.apply(this, arguments);
      this.once('close', code => finish(code !== 0));
      return result;
    } catch (error) {
      finish(true);
      throw error;
    }
  };
}

const directory = new URL(import.meta.url).searchParams.get('output');
if (directory && process.env.NODE_TEST_CONTEXT === 'child-v8') {
  const records = [];
  instrument(childProcess, record => records.push(record));
  syncBuiltinESMExports();
  process.once('exit', () => writeFileSync(join(directory, process.pid + '.json'), JSON.stringify(records)));
}
