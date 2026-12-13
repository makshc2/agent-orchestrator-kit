import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reviewVerdicts } from '../bin/review-verdict.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(path, 'utf8');

export function runKit(cwd, ...args) {
  return spawnSync(process.execPath, [join(root, 'bin/agent-orchestrator.js'), ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function reviewedPlan(dir, name, run) {
  for (const gate of ['--review', '--review-md']) {
    if (run('gate-check', gate, name).status !== 0) throw Error(`Failed gate-check ${gate}`);
  }
  return readPlan(dir);
}

function readPlan(dir) {
  const specs = readdirSync(join(dir, 'specs')).sort().map(id => join('specs', id, 'spec.md'));
  const hash = createHash('sha256');
  let task;
  for (const file of ['proposal.md', 'design.md', 'review.md', 'apply-notes.md', 'tasks.md', ...specs]) {
    let text = read(join(dir, file));
    if (file === 'review.md') {
      const lines = reviewVerdicts(text);
      if (lines.length !== 1 || lines[0].verdict !== 'APPROVE') throw Error('APPROVE required');
    }
    if (file === 'tasks.md') {
      task = text.match(/^- \[ \] (\d+\.\d+)[ \t]/m)?.[1];
      text = text.replace(/^- \[[xX]\] (?=\d+\.\d+[ \t])/gm, '- [ ] ');
    }
    hash.update(JSON.stringify([file, text]));
  }
  return { digest: hash.digest('hex'), task };
}

function save(file, state) {
  const tmp = file + '.' + randomUUID();
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(tmp, file);
}

function safeChecks(report) {
  if (report.status !== 0) return [];
  let checks;
  try {
    checks = JSON.parse(report.stdout).checks;
  } catch {
    return [];
  }
  if (!Array.isArray(checks)) return [];
  return checks.map(check => ({
    status: ['PASS', 'FAIL', 'TIMEOUT', 'SKIPPED', 'STALE'].includes(check?.status) ? check.status : 'UNAVAILABLE',
    scope: ['full', 'narrowed'].includes(check?.scope) ? check.scope : 'unknown',
  }));
}

export function factory([action, name, ...options], cwd = root, run = (...args) => runKit(cwd, ...args)) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name ?? '') || name === 'archive') throw Error('Invalid change');
  if (!['start', 'verify'].includes(action)) throw Error('Expected start or verify');
  let interventions = null;
  if (options.length) {
    if (action !== 'verify' || options.length !== 2 || options[0] !== '--interventions'
        || !/^\d+$/.test(options[1]) || !Number.isSafeInteger(Number(options[1]))) {
      throw Error('Expected --interventions N');
    }
    interventions = Number(options[1]);
  }
  const dir = join(cwd, 'openspec/changes', name);
  const { digest, task } = reviewedPlan(dir, name, run);
  const store = join(cwd, '.agents/factory');
  const file = join(store, name + '.json');
  const prior = existsSync(file) ? JSON.parse(read(file)) : null;
  if (action === 'verify') {
    if (prior?.digest !== digest) throw Error('Matching reviewed start required');
    if (!task) throw Error('No pending task');
    const session = randomUUID();
    const binding = ['--change', name, '--session', session];
    const bind = run('hooks', 'bind', ...binding, '--role', 'implementer', '--task', task);
    if (bind.status !== 0) throw Error('Session binding failed');
    const verification = run('hooks', 'verify', ...binding);
    const report = run('hooks', 'report', '--change', name, '--json');
    const checks = safeChecks(report);
    // The hooks can see a newer plan than the one approved at start.
    let planDrift;
    try {
      planDrift = readPlan(dir).digest !== digest;
    } catch {
      planDrift = true;
    }
    const passed = !planDrift && verification.status === 0 && checks.some(c => c.scope === 'full')
      && checks.every(c => c.status === 'PASS');
    const state = {
      digest, startedAt: prior.startedAt, elapsedMs: Date.now() - prior.startedAt,
      attempts: prior.attempts + 1, retries: prior.attempts, interventions, checks, planDrift, passed,
    };
    save(file, state);
    return state;
  }
  if (prior?.digest === digest) return prior;
  if (!task) throw Error('No pending task');
  mkdirSync(store, { recursive: true });
  const state = { digest, startedAt: Date.now(), attempts: 0 };
  save(file, state);
  return state;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = factory(process.argv.slice(2));
    console.log(JSON.stringify(result));
    if (process.argv[2] === 'verify' && !result.passed) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
