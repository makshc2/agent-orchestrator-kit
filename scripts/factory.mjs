import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reviewVerdicts } from '../bin/review-verdict.js';
import { readVerifierConfig } from '../bin/hooks/workflow/evidence.js';
import { confirmedFailure, PROOF_MARKER } from '../bin/hooks/workflow/learning-proof.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(path, 'utf8');

export function runKit(cwd, ...args) {
  return kitProcess(cwd, args);
}

function kitProcess(cwd, args, session) {
  const options = { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
  if (session) {
    options.stdio.push('pipe');
    options.env = { ...process.env, [PROOF_MARKER]: createHash('sha256').update(session).digest('hex') };
  }
  return spawnSync(process.execPath, [join(root, 'bin/agent-orchestrator.js'), ...args], options);
}

function reviewedPlan(dir, name, run) {
  for (const gate of ['--review', '--review-md']) {
    if (run('gate-check', gate, name).status !== 0) throw Error(`Failed gate-check ${gate}`);
  }
  return readPlan(dir);
}

// Freeze the same local references for planning, implementation and verification.
// Preserve the previous digest for every task without a design brief.
export function designDigest(dir) {
  const brief = join(dir, 'design-brief.md');
  const info = path => lstatSync(path, { throwIfNoEntry: false });
  if (!info(brief)) return null;
  const hash = createHash('sha256');
  let remaining = 72 * 1024 * 1024;
  function add(file) {
    const path = join(dir, file);
    const entry = info(path);
    if (entry?.isDirectory() && file !== 'design-brief.md') {
      for (const child of readdirSync(path).sort()) add(join(file, child));
      return;
    }
    if (!entry?.isFile() || (remaining -= entry.size) < 0) throw Error('Check local design files');
    hash.update(JSON.stringify([file, entry.size])).update(readFileSync(path));
  }
  if (!info(dir)?.isDirectory()) throw Error('Check local design directory');
  add('design-brief.md');
  if (info(join(dir, 'assets'))) add('assets');
  return hash.digest('hex');
}

export const designChanged = Error('Restore the captured design-brief.md and assets/ before continuing. Use a new task for a different design.');

export function checkDesign(dir, design) {
  if (!design) return;
  try {
    if (design.digest && designDigest(dir) === design.digest) return;
  } catch { /* Treat missing, unreadable and linked references alike. */ }
  throw designChanged;
}

export function readPlan(dir) {
  const specs = readdirSync(join(dir, 'specs')).sort().map(id => join('specs', id, 'spec.md'));
  const hash = createHash('sha256');
  const design = designDigest(dir);
  if (design) hash.update(design);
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

function readReport(report) {
  if (report.status !== 0) return null;
  try { return JSON.parse(report.stdout); } catch { return null; }
}

function safeChecks(checks) {
  if (!Array.isArray(checks)) return [];
  return checks.map(check => ({
    status: ['PASS', 'FAIL', 'TIMEOUT', 'SKIPPED', 'STALE'].includes(check?.status) ? check.status : 'UNAVAILABLE',
    scope: ['full', 'narrowed'].includes(check?.scope) ? check.scope : 'unknown',
  }));
}

export function factory([action, name, ...options], cwd = root, runner, onFailure) {
  const run = runner ?? ((...args) => runKit(cwd, ...args));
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
    const verify = ['hooks', 'verify', ...binding];
    const verification = onFailure && !runner ? kitProcess(cwd, verify, session) : run(...verify);
    const report = readReport(run('hooks', 'report', '--change', name, '--json'));
    const checks = safeChecks(report?.checks);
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
    if (onFailure && !passed && !planDrift && verification.output?.[3]) {
      try {
        const proof = confirmedFailure(cwd, name, session, verification, report, readVerifierConfig(cwd));
        if (proof) onFailure(proof);
      } catch { /* No private evidence on an unreadable or inconsistent snapshot. */ }
    }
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
